// ---------------------------------------------------------------------------
// The cooking session — transitions
// ---------------------------------------------------------------------------
// The shape and the pure rules live in src/lib/cook.ts (which also explains why
// a session rides on the Stream channel rather than SurrealDB). This module is
// the only thing in the app that *writes* one.
//
// Who drives what, since it is split two ways:
//
//   • Members supply facts — what's in my fridge, I bought the tomatoes. Those
//     never move the room by themselves; they update the session and then ask
//     whether the room's own gate has come true.
//   • The host drives the room — start, override a stalled gate, finish, cancel.
//     The overrides matter: both automatic gates wait on *people*, and a member
//     who wanders off would otherwise hold a room forever. `advance` is the
//     escape hatch, and it is the same endpoint as "start" because "move this
//     room forward" is one idea.
//
// A note on races: Stream's updatePartial is not a compare-and-set, so two
// members ticking the last two items at once can interleave and lose one
// update. The consequences are small by construction — every member-driven edit
// is idempotent (a set union, or a keyed assignment), so the loser re-ticks —
// and `assertTransition` rejects the double-advance that would otherwise
// announce the same dish twice. Worth revisiting if groups ever get big; at
// eight people sharing one kitchen it has never been the interesting problem.
import { Elysia, t } from "elysia";
import type { Channel } from "stream-chat";
import {
  canTransition,
  everyoneSubmitted,
  IDLE_SESSION,
  missingIngredients,
  pooledIngredients,
  readSession,
  shoppingDone,
  type CookRecipe,
  type CookSession,
  type CookState,
} from "@/lib/cook";
import type { CurrentUser } from "./current-user";
import { badRequest, conflict, forbidden } from "./errors";
import {
  currentUser,
  displayName,
  groupChannelFor,
  groupParams,
  isHost,
  joinedMemberIds,
  QUERY_OPTIONS,
} from "./group-channel";
import { sendSiMasBubble, sendSiMasMessage } from "./moderation";
import {
  findRecipe,
  ingredientCatalog,
  ingredientNames,
  matchRecipes,
  unlockedRecipes,
  unlockRecipe,
  validIngredientIds,
} from "./recipes";
import { GROUP_CHANNEL_TYPE, streamServer } from "./stream";

// One fridge's worth. Also the thing that keeps a session inside Stream's cap on
// custom channel data: eight members times this many ids is the dominant term,
// and everything else the session holds is derived (see src/lib/cook.ts).
const MAX_PANTRY_ITEMS = 15;

// How deep the match list goes. Only the best is ever used — the rest exist so
// `rerollDish` has somewhere to go when the host doesn't fancy the draw.
const RECIPE_CANDIDATES = 4;

const now = (): string => new Date().toISOString();

// Which cook this is. `startInputs` stamps it and nothing else leaves idle, so
// every non-idle session has one. It's what pins a rich bubble to its own run,
// so last week's checklist doesn't wake up when the group starts again
// (`isBubbleLive`, src/lib/cook.ts).
const runOf = (session: CookSession): string => session.startedAt ?? "";

async function writeSession(channel: Channel, session: CookSession): Promise<void> {
  await channel.updatePartial({ set: { cook: session } });
}

function assertTransition(from: CookState, to: CookState): void {
  if (!canTransition(from, to)) {
    throw conflict(`This group can't go from ${STATE_LABEL[from]} to ${STATE_LABEL[to]}.`);
  }
}

const STATE_LABEL: Record<CookState, string> = {
  idle: "not cooking",
  waiting_inputs: "collecting ingredients",
  waiting_ingredients: "shopping",
  cooking: "cooking",
  finished: "finished",
};

// The host runs the room — but `created_by` still names them after they leave,
// and Stream gives us no way to reassign it. A group whose host went home would
// otherwise freeze in whatever step it was on, with nobody able to advance it
// or even reset it to idle, which would end that group's cooking for good. So
// the rule is: the host drives while they're in the room; if they aren't,
// whoever is left can.
function requireDriver(channel: Channel, uid: string): void {
  const hostId = channel.data?.created_by?.id;
  const hostIsHere = Boolean(hostId) && joinedMemberIds(channel).includes(hostId!);
  if (hostIsHere && !isHost(channel, uid)) {
    throw forbidden("Only the group's host can move the cook along.");
  }
}

// ---------------------------------------------------------------------------
// host-driven: start / advance / finish / cancel
// ---------------------------------------------------------------------------

/** "Move this room forward", whatever forward means from where it is. */
export async function advanceCook(
  user: CurrentUser,
  token: string,
  channelId: string,
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  requireDriver(channel, user.uid);
  const session = readSession(channel.data);

  switch (session.state) {
    case "idle":
      return startInputs(channel, user, session);
    case "waiting_inputs":
      return pickDish(channel, token, session, { forced: true });
    case "waiting_ingredients":
      return startCooking(channel, session, { forced: true });
    case "cooking":
      return finishCooking(channel, token, session);
    case "finished":
      throw conflict("You've already eaten — start a new cook to go again.");
  }
}

async function startInputs(
  channel: Channel,
  user: CurrentUser,
  session: CookSession,
): Promise<void> {
  assertTransition(session.state, "waiting_inputs");
  // Built fresh rather than patched, so nothing from the last cook survives
  // into this one — including the previous reveal.
  const run = now();
  await writeSession(channel, {
    state: "waiting_inputs",
    pantry: {},
    got: [],
    startedAt: run,
  });
  await sendSiMasBubble(
    channel.id!,
    `${displayName(user)} wants to cook. Tell me what's already in your fridge and I'll set you a challenge.`,
    { kind: "pantry", run },
  );
}

/** Back to idle from anywhere — the host calling the whole thing off. */
export async function resetCook(user: CurrentUser, channelId: string): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  requireDriver(channel, user.uid);
  const session = readSession(channel.data);
  if (session.state === "idle") throw conflict("This group isn't cooking.");
  assertTransition(session.state, "idle");
  await writeSession(channel, IDLE_SESSION);
  await sendSiMasMessage(
    channel.id!,
    session.state === "finished"
      ? "Cleared the table. Say the word when you want to cook again."
      : "Called it off. Nothing's lost — start again whenever.",
  );
}

/**
 * The reveal — the only moment anyone finds out what they were making.
 *
 * The dish gets looked up here, from the id the session has been carrying all
 * along (see CookDish in src/lib/cook.ts). Nothing before this point put a
 * title on the wire, so this really is the first time the room could have
 * known: they cooked it out of their own heads and now they get to see how
 * close they got.
 */
async function finishCooking(
  channel: Channel,
  token: string,
  session: CookSession,
): Promise<void> {
  assertTransition(session.state, "finished");
  const reveal = session.dish ? await findRecipe(token, session.dish.id) : null;
  await writeSession(channel, {
    ...session,
    state: "finished",
    finishedAt: now(),
    ...(reveal ? { reveal } : {}),
  });

  // A dish re-seeded out of the catalog mid-cook is the only way to get here
  // without one. Not worth denying them the ending over.
  if (!reveal) {
    await sendSiMasMessage(channel.id!, "Done. Selamat makan!");
    return;
  }
  await sendSiMasBubble(channel.id!, `You were making “${reveal.title}”. Selamat makan!`, {
    kind: "reveal",
    run: runOf(session),
    dish: reveal,
  });
}

/**
 * "I was there, and I saw what it was" — put the dish on the caller's shelf.
 *
 * Unlike every other member-driven call here, this moves nothing: it is a claim
 * on a room that has already finished, and it is the only endpoint that writes
 * to SurrealDB rather than to the channel.
 *
 * It exists as its own endpoint, rather than as part of the reveal, because of
 * a wall the reveal cannot get over. `finishCooking` is one request from one
 * person — the driver — and everything the server can do there, it does as
 * *them*. SurrealDB cannot be asked to check that the rest of the room cooked
 * too, because the room is a Stream channel and this database has never heard
 * of it; so `unlocked` only accepts `in = $auth.id` (db/schema.surql) and the
 * others' rows cannot be written from the driver's request at all. Hence: each
 * member's own browser claims under its own token, and this function is the
 * gate that makes that trustworthy.
 *
 * Three things are checked, and the first is the one doing the real work:
 *
 *   • `groupChannelFor` — you are a *joined* member of this group. It throws
 *     for a stranger and for an invitee who never accepted. Without it the
 *     endpoint would hand a trophy to anyone who could name a channel id.
 *   • the room actually finished, and
 *   • the dish is the one the room was told — read from the session here, never
 *     taken from the request. A claimed recipe id would let anyone mint any
 *     trophy they liked simply by asking for it.
 */
export async function claimUnlock(
  user: CurrentUser,
  token: string,
  channelId: string,
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  const session = readSession(channel.data);
  // A reset clears `reveal`, which is what closes the window: once the host has
  // cleared the table there is no longer anything here that says what this room
  // made, and a member who never looked has genuinely missed it. That is the
  // accepted cost of every member claiming for themselves.
  if (session.state !== "finished" || !session.reveal) {
    throw conflict("This group hasn't finished a cook.");
  }
  await unlockRecipe(token, session.reveal.id, {
    id: channelId,
    // Snapshotted onto the edge, so the shelf needn't come back to Stream to
    // name a group the claimant may later leave.
    name: channel.data?.name ?? "Unnamed group",
  });
}

// ---------------------------------------------------------------------------
// member-driven: what's in my fridge, what I bought
// ---------------------------------------------------------------------------

export async function submitPantry(
  user: CurrentUser,
  token: string,
  channelId: string,
  rawIds: string[],
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  const session = readSession(channel.data);
  if (session.state !== "waiting_inputs") {
    throw conflict("This group isn't collecting ingredients right now.");
  }

  const ids = await validIngredientIds(token, rawIds);
  if (ids.length === 0) throw badRequest("None of those are ingredients I know.");

  // Keyed by uid, so re-submitting replaces rather than appends: someone
  // correcting their list should not leave the first version in the pool.
  const next: CookSession = { ...session, pantry: { ...session.pantry, [user.uid]: ids } };
  await writeSession(channel, next);

  // The machine reads the aggregate, but the group should see who said what, in
  // the timeline, in their own name — that conversation is the product.
  const names = await ingredientNames(token);
  await streamServer()
    .channel(GROUP_CHANNEL_TYPE, channelId)
    .sendMessage({
      text: `I have: ${ids.map((id) => names.get(id) ?? id).join(", ")}.`,
      user_id: user.uid,
      cookPantry: ids,
    });

  await maybePickDish(channel, token, next);
}

export async function tickIngredient(
  user: CurrentUser,
  channelId: string,
  id: string,
  got: boolean,
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  const session = readSession(channel.data);
  if (session.state !== "waiting_ingredients") {
    throw conflict("This group isn't shopping for anything right now.");
  }
  if (!missingIngredients(session).includes(id)) {
    throw badRequest("That isn't on the shopping list.");
  }

  const next: CookSession = {
    ...session,
    got: got ? [...new Set([...session.got, id])] : session.got.filter((other) => other !== id),
  };
  await writeSession(channel, next);
  if (shoppingDone(next)) await startCooking(channel, next, { forced: false });
}

// ---------------------------------------------------------------------------
// picking the dish
// ---------------------------------------------------------------------------

/** The `waiting_inputs` gate: everyone still in the room has answered. */
async function maybePickDish(
  channel: Channel,
  token: string,
  session: CookSession,
): Promise<void> {
  if (!everyoneSubmitted(session, joinedMemberIds(channel))) return;
  await pickDish(channel, token, session, { forced: false });
}

/**
 * Match the pooled pantry against the recipe index and take the best one.
 *
 * `forced` is the host overriding the gate — go with what we have. The
 * difference is only in how a dead end is reported: the host pressed a button
 * and is owed an error, whereas the automatic path has nobody to answer to and
 * says so in the room instead.
 */
async function pickDish(
  channel: Channel,
  token: string,
  session: CookSession,
  { forced, notId }: { forced: boolean; notId?: string },
): Promise<void> {
  const pooled = pooledIngredients(session);
  if (pooled.length === 0) {
    if (forced) throw conflict("Nobody has said what they have yet.");
    return;
  }

  const matches = (await matchRecipes(token, pooled, RECIPE_CANDIDATES)).filter(
    (match) => match.recipe.id !== notId,
  );
  if (matches.length === 0) {
    if (forced) {
      throw conflict(
        notId
          ? "That's the only thing I can make from this — you're stuck with it."
          : "I can't make anything from that yet — add a few more ingredients first.",
      );
    }
    await sendSiMasMessage(
      channel.id!,
      "I couldn't find anything to make from that. Add a few more ingredients and I'll look again.",
    );
    return; // stay in waiting_inputs
  }

  await settleOnDish(channel, session, matches[0].recipe, await ingredientNames(token));
}

/**
 * Commit to a dish, and go wherever that leaves the room.
 *
 * Only the ingredients survive onto the session — the title, the photo and the
 * link are dropped on the floor here and looked up again at the reveal. That
 * is the game (see CookDish in src/lib/cook.ts), and dropping them at the one
 * point where a dish becomes room state is what makes it true everywhere
 * downstream rather than a rule each caller has to remember.
 */
async function settleOnDish(
  channel: Channel,
  session: CookSession,
  recipe: CookRecipe,
  names: Map<string, string>,
): Promise<void> {
  // `got` resets: ticks belonged to the old shopping list.
  const next: CookSession = {
    ...session,
    dish: { id: recipe.id, ingredients: recipe.ingredients },
    got: [],
  };
  const missing = missingIngredients(next);
  // Nothing to buy means there is nothing for `waiting_ingredients` to wait
  // for, so the room skips it. Not a shortcut past the shopping trip — the
  // shopping trip is empty.
  const to: CookState = missing.length === 0 ? "cooking" : "waiting_ingredients";
  if (to !== session.state) assertTransition(session.state, to);

  await writeSession(channel, { ...next, state: to });

  const run = runOf(session);
  if (to === "cooking") {
    await sendSiMasBubble(
      channel.id!,
      "You've already got everything you need between you. Go — I'll tell you what it was after.",
      { kind: "cooking", run },
    );
    return;
  }
  await sendSiMasBubble(
    channel.id!,
    `Get these between you: ${missing.map((id) => names.get(id) ?? id).join(", ")}. I'm not telling you what it's for yet.`,
    { kind: "shopping", run },
  );
}

/**
 * "Give us a different one" — host-only, and only while the room is shopping.
 *
 * This is what's left of picking a dish by name once nobody is allowed to know
 * the names. The host can't choose, but they can refuse: a shopping list of
 * fourteen things nobody fancies is a fair reason to ask for another draw. The
 * current dish is excluded so a reroll always actually moves.
 */
export async function rerollDish(
  user: CurrentUser,
  token: string,
  channelId: string,
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  requireDriver(channel, user.uid);
  const session = readSession(channel.data);
  if (session.state !== "waiting_ingredients") {
    throw conflict("You can only swap the challenge while the group is still gathering.");
  }
  await pickDish(channel, token, session, { forced: true, notId: session.dish?.id });
}

async function startCooking(
  channel: Channel,
  session: CookSession,
  { forced }: { forced: boolean },
): Promise<void> {
  if (!session.dish) throw conflict("There's no dish picked yet.");
  assertTransition(session.state, "cooking");
  await writeSession(channel, { ...session, state: "cooking" });

  const outstanding = forced
    ? missingIngredients(session).filter((id) => !session.got.includes(id))
    : [];
  await sendSiMasBubble(
    channel.id!,
    outstanding.length > 0
      ? `Starting without ${outstanding.length} thing${outstanding.length === 1 ? "" : "s"} — improvise. I'll tell you what you were aiming at when you're done.`
      : "That's everything. Cook — I'll tell you what it was after.",
    { kind: "cooking", run: runOf(session) },
  );
}

// ---------------------------------------------------------------------------
// membership changes
// ---------------------------------------------------------------------------

/**
 * Someone left: their fridge left with them.
 *
 * Called by leaveGroup (./groups.ts) *after* the membership is gone, so it
 * can't load the channel through `groupChannelFor` — the leaver would fail its
 * own membership check. Their session token still reads reference data fine;
 * they're a signed-in user who is simply no longer in this group.
 */
export async function syncCookOnMemberLeft(
  user: CurrentUser,
  token: string,
  channelId: string,
): Promise<void> {
  const channels = await streamServer().queryChannels(
    { type: GROUP_CHANNEL_TYPE, id: { $eq: channelId } },
    {},
    { ...QUERY_OPTIONS, limit: 1 },
  );
  const channel = channels[0];
  if (!channel) return;

  const session = readSession(channel.data);
  if (session.state === "idle") return;

  const pantry = { ...session.pantry };
  delete pantry[user.uid];
  const next: CookSession = { ...session, pantry };
  await writeSession(channel, next);

  // They may have been the last person the room was waiting on — in which case
  // their leaving is what completes the gate.
  if (next.state === "waiting_inputs") await maybePickDish(channel, token, next);
}

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------
// Failures throw HttpError, mapped to JSON by the onError hook in ./app.ts.

export const cookRoutes = new Elysia()
  // The catalog behind the "what's in your fridge" picker. Not under /groups:
  // it's reference data, identical for every group and every user.
  .get("/cook/ingredients", async ({ cookie }) => {
    const { token } = await currentUser(cookie);
    return { ingredients: await ingredientCatalog(token) };
  })
  // The shelf. Not under /groups either, and for a stronger reason than the
  // catalog above: an unlock outlives the group it was won in, so scoping this
  // to a channel would lose exactly the trophies the design is protecting.
  .get("/cook/unlocked", async ({ cookie }) => {
    const { token } = await currentUser(cookie);
    return { unlocked: await unlockedRecipes(token) };
  })
  // No body — the dish is read from the room's session, never accepted from the
  // caller. See claimUnlock.
  .post(
    "/groups/:id/cook/unlock",
    async ({ params, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await claimUnlock(user, token, params.id);
      return { ok: true };
    },
    { params: groupParams },
  )
  .post(
    "/groups/:id/cook/advance",
    async ({ params, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await advanceCook(user, token, params.id);
      return { ok: true };
    },
    { params: groupParams },
  )
  .post(
    "/groups/:id/cook/reset",
    async ({ params, cookie }) => {
      const { user } = await currentUser(cookie);
      await resetCook(user, params.id);
      return { ok: true };
    },
    { params: groupParams },
  )
  .post(
    "/groups/:id/cook/pantry",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await submitPantry(user, token, params.id, body.ingredients);
      return { ok: true };
    },
    {
      params: groupParams,
      body: t.Object({
        ingredients: t.Array(t.String({ maxLength: 64 }), {
          minItems: 1,
          maxItems: MAX_PANTRY_ITEMS,
        }),
      }),
    },
  )
  .post(
    "/groups/:id/cook/checklist",
    async ({ params, body, cookie }) => {
      const { user } = await currentUser(cookie);
      await tickIngredient(user, params.id, body.ingredient, body.got);
      return { ok: true };
    },
    {
      params: groupParams,
      body: t.Object({ ingredient: t.String({ maxLength: 64 }), got: t.Boolean() }),
    },
  )
  // No body: the host can ask for a different draw, but never name one — that
  // would mean showing them the names. See rerollDish.
  .post(
    "/groups/:id/cook/reroll",
    async ({ params, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await rerollDish(user, token, params.id);
      return { ok: true };
    },
    { params: groupParams },
  );
