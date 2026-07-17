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
  claimedItems,
  everyoneSubmitted,
  formatRupiah,
  IDLE_SESSION,
  missingIngredients,
  pooledIngredients,
  pooledPrefs,
  readSession,
  shoppingDone,
  type CookDish,
  type CookRecipe,
  type CookSession,
  type CookState,
  type MemberConstraints,
  type Patungan,
  type PatunganSplit,
} from "@/lib/cook";
import { DIET_ALLOWS, type Prefs, type Rejection } from "@/lib/search";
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
import { prefsFor } from "./prefs";
import {
  findRecipe,
  ingredientCatalog,
  ingredientNames,
  matchRecipes,
  recipeSets,
  unlockedRecipes,
  unlockRecipe,
  validIngredientIds,
} from "./recipes";
import { regionSurplus } from "./search";
import { GROUP_CHANNEL_TYPE, streamServer } from "./stream";

// One fridge's worth. Also the thing that keeps a session inside Stream's cap on
// custom channel data: eight members times this many ids is the dominant term,
// and everything else the session holds is derived (see src/lib/cook.ts).
const MAX_PANTRY_ITEMS = 15;

// How deep the match list goes. Only the best is ever used — the rest exist so
// `rerollDish` has somewhere to go when the host doesn't fancy the draw.
const RECIPE_CANDIDATES = 4;

// A fence around the number, not a product rule: nothing stops a hand-rolled
// client posting a total of 1e300, and every share in the room is derived from
// this one figure. No grocery run for one dish is a hundred million rupiah.
const MAX_PATUNGAN_TOTAL = 100_000_000;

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
      return startCooking(channel, token, session, { forced: true });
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
  // into this one — including the previous reveal, and including last week's
  // constraints. That last one is the point of asking again rather than a
  // side effect of it: the friend who was here on Tuesday and can't have
  // peanuts may not be here tonight, and a stale allergy is a filter nobody in
  // the room can see or explain.
  const run = now();
  await writeSession(channel, {
    state: "waiting_inputs",
    pantry: {},
    constraints: {},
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

/**
 * "Here's my fridge, and here's what I can eat" — one member, both facts.
 *
 * The two arrive together because they are answered together, in one dialog, by
 * the person they are about (src/components/chat/ingredient-picker.tsx). That
 * is not merely convenient. The room's diet filter has to be stated by its
 * members under their own tokens — the alternative was the driver's request
 * reading four other people's profiles out of SurrealDB, which would be both a
 * fan-out and the wrong answer, since a profile is not tonight (see
 * MemberConstraints in src/lib/cook.ts).
 *
 * `constraints` is deliberately NOT written back to `user.prefs`. Tonight's
 * answer is tonight's: someone who goes vegan for a week, or is cooking for a
 * guest with an allergy, must not have their account quietly rewritten by
 * helping a friend cook. Onboarding and a settings screen own the profile;
 * this owns the meal.
 */
export async function submitPantry(
  user: CurrentUser,
  token: string,
  channelId: string,
  rawIds: string[],
  rawConstraints: MemberConstraints,
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  const session = readSession(channel.data);
  if (session.state !== "waiting_inputs") {
    throw conflict("This group isn't collecting ingredients right now.");
  }

  const ids = await validIngredientIds(token, rawIds);
  if (ids.length === 0) throw badRequest("None of those are ingredients I know.");

  // An avoid list is checked against the catalog like the pantry is, but the
  // consequence of not doing so is the opposite way round and much worse: an
  // unknown id in a pantry simply drops out of the pool, whereas an unknown id
  // in an avoid list would silently protect nobody from anything. So a typo
  // here is refused rather than trimmed.
  const avoid = await validIngredientIds(token, rawConstraints.avoid);
  if (avoid.length !== new Set(rawConstraints.avoid).size) {
    throw badRequest("Some of those aren't ingredients I know — check the list you're avoiding.");
  }

  // Keyed by uid, so re-submitting replaces rather than appends: someone
  // correcting their list should not leave the first version in the pool. The
  // same holds for their constraints — a member who realises they picked the
  // wrong diet re-opens the picker, and the second answer is the only one.
  const next: CookSession = {
    ...session,
    pantry: { ...session.pantry, [user.uid]: ids },
    constraints: {
      ...session.constraints,
      [user.uid]: { diet: rawConstraints.diet, avoid },
    },
  };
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
  token: string,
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
  if (shoppingDone(next)) await startCooking(channel, token, next, { forced: false });
}

// ---------------------------------------------------------------------------
// member-driven: patungan
// ---------------------------------------------------------------------------
// The money half of the shopping list. Member-driven like the two above, and
// unlike them it never even asks whether a gate came true: nothing here moves
// the room. A bill is not a step of the cook — `got` says who has the food, a
// patungan says who owes for it, and the room cooks and eats the same either
// way. See the note on `CookSession.patungan` for why that's the design and not
// an omission.

/**
 * "I'll buy these — who's in?" — a member putting a bill up.
 *
 * Keyed by the buyer, so opening a second one replaces their first rather than
 * adding to it (see `Patungan`). The previous bubble goes quiet on its own the
 * moment this lands, because `at` moves and `isBubbleLive` reads it.
 */
export async function openPatungan(
  user: CurrentUser,
  token: string,
  channelId: string,
  { items, split, total }: { items: string[]; split: PatunganSplit; total: number },
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  const session = readSession(channel.data);
  // Opening one needs a list to open it against. Everything *after* — chipping
  // in, pulling out — deliberately outlives this step; see `chipIn`.
  if (session.state !== "waiting_ingredients") {
    throw conflict("This group isn't shopping for anything right now.");
  }

  const shopping = new Set(missingIngredients(session));
  const picked = [...new Set(items)];
  if (picked.length === 0) throw badRequest("Pick what you're buying from the shopping list.");

  const names = await ingredientNames(token);
  // Every item has to be on the list, not just one of them: a bill for two
  // things the room isn't buying and one it is would otherwise sail through and
  // then charge people for all three.
  const stray = picked.find((id) => !shopping.has(id));
  if (stray) throw badRequest(`${names.get(stray) ?? stray} isn't on the shopping list.`);

  // One item, one buyer — two people can't each be owed for the same chicken.
  // Their own items don't count: opening replaces their last bill, so the only
  // thing it could collide with there is itself.
  const claimed = claimedItems(session, user.uid);
  const taken = picked.find((id) => claimed.has(id));
  if (taken) throw conflict(`Someone's already covering ${names.get(taken) ?? taken}.`);

  const at = now();
  const bill: Patungan = {
    at,
    by: user.uid,
    items: picked,
    split,
    total,
    // The buyer is in from the start and can't leave — they're the one at the
    // till. `patunganShares` leans on it to place the rounding remainder, which
    // only comes out exact if they're in the split.
    in: { [user.uid]: 0 },
  };
  await writeSession(channel, {
    ...session,
    patungan: { ...session.patungan, [user.uid]: bill },
  });

  await sendSiMasBubble(
    channel.id!,
    // The text every reader outside our own MessageUI sees, so it has to say
    // what the bubble draws — see sendSiMasBubble.
    `${displayName(user)} is buying ${picked.map((id) => names.get(id) ?? id).join(", ")} — ${formatRupiah(total)}, ${
      split === "equal" ? "split equally" : "chip in what you want"
    }.`,
    // Snapshots the half of the bill that can never change, so the timeline
    // still reads once it's closed — see RichBubble.
    { kind: "patungan", by: user.uid, at, items: picked, split, total },
  );
}

/**
 * "I'm in" / "here's mine" / "count me out" — one member answering a bill.
 *
 * Deliberately not gated on the room's state, unlike every other member-driven
 * call in this file. The shopping stops, the cooking starts, dinner happens —
 * and the money is owed across all of it. People settle up *after* they've
 * eaten, which is exactly the moment a `waiting_ingredients` check would lock
 * them out of the one thing they'd come back for. The bill still being open is
 * the whole gate; a reset takes it, and everything else, with it.
 *
 * Posts nothing. The bubble is already on everyone's screen and updates over the
 * socket they're already holding (see `useCookSession`), so a message per tap
 * would be five lines of "Ana is in" between people talking — the same reason
 * `tickIngredient` is silent.
 */
export async function chipIn(
  user: CurrentUser,
  channelId: string,
  by: string,
  amount: number | null,
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  const session = readSession(channel.data);
  const bill = session.patungan?.[by];
  if (!bill) throw conflict("That patungan isn't open any more.");

  // Pulling out of your own is calling it off, which is its own endpoint — and
  // must be, because `patunganShares` puts the remainder on the buyer and has
  // nowhere to put it once they're gone.
  if (user.uid === by && amount === null) {
    throw badRequest("It's your patungan — call it off instead.");
  }

  const next = { ...bill.in };
  if (amount === null) delete next[user.uid];
  // An equal split doesn't take your number: what you owe is the room's
  // arithmetic, so what's stored is only *that* you're in (see `Patungan.in`).
  else next[user.uid] = bill.split === "equal" ? 0 : amount;

  await writeSession(channel, {
    ...session,
    patungan: { ...session.patungan, [by]: { ...bill, in: next } },
  });
}

/** "Forget it" — the buyer calling off their own. Nobody else's to call off. */
export async function closePatungan(user: CurrentUser, channelId: string): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  const session = readSession(channel.data);
  if (!session.patungan?.[user.uid]) throw conflict("You haven't got a patungan open.");

  const patungan = { ...session.patungan };
  delete patungan[user.uid];
  await writeSession(channel, { ...session, patungan });
  // Silent, like `chipIn`: the bubble greys itself out the moment this lands,
  // which says it in the place people are already looking.
}

/**
 * What the room's shopping list goes for, per kilo, where the room is.
 *
 * A QUOTE, NOT A PRICE, and the distinction is the whole design. `surplus` is
 * the regional MIN across active listings (db/schema.surql) — what someone
 * *could* pay a vendor near them today, not what this buyer was charged at
 * whatever warung they actually walked into. So this does not feed `total`:
 * `openPatungan` still takes the buyer's own typed number, because the total is
 * a fact about their trip and they are the only one who was there. All this buys
 * is that they type it next to the going rate instead of into a vacuum.
 *
 * Per kilo, and said so on screen, because that is the only unit this can be
 * honest in. The recipe's amounts are the author's own words — "2 buah",
 * "secukupnya" (src/lib/quantity.ts) — and nothing in the app converts those to
 * kilograms, so multiplying a quote out into a line total would invent exactly
 * the number this exists to stop inventing. Contrast `placeOrder`
 * (src/server/offers.ts), which CAN be exact for the same reason it is allowed
 * to be: the cook names the kilograms themselves.
 *
 * The region is the room's, resolved exactly as `pickDish` resolves it, because
 * it is the same question — a room that ranked its dish on Bandung's glut must
 * not price the shopping for it in Jakarta. A room with no agreed region (a tie,
 * or nobody said — see `pooledRegion`) gets nothing, and the form stays quiet
 * rather than quoting a city nobody is standing in.
 */
export async function shoppingQuotes(
  user: CurrentUser,
  token: string,
  channelId: string,
): Promise<{ region: string | null; quotes: Record<string, number> }> {
  const channel = await groupChannelFor(user.uid, channelId);
  const session = readSession(channel.data);

  const shopping = new Set(missingIngredients(session));
  if (shopping.size === 0) return { region: null, quotes: {} };

  const prefs = await roomPrefs(channel, token, session);
  if (!prefs.region) return { region: null, quotes: {} };

  // Only the shopping list. The region's surplus is every ingredient its
  // vendors are holding, and the rest of it is none of this form's business.
  const surplus = await regionSurplus(token, prefs.region);
  return {
    region: prefs.region,
    quotes: Object.fromEntries(
      surplus
        .filter((row) => shopping.has(row.ingredient))
        .map((row) => [row.ingredient, row.priceIdrPerKg]),
    ),
  };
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
 * The room, as one cook: what it has between it, and what it may be handed.
 *
 * Standing prefs are fetched per joined member because `pooledPrefs` needs one
 * entry each — a short map would read as a smaller, more-declared room and
 * re-enable the tool filter it should have turned off (see its contract). They
 * are read through the *driver's* token, which the `user` table permits (`FOR
 * select WHERE $auth.id != NONE`, and `prefs` carries no field permission).
 * That is fine for skill and equipment; it is emphatically not how the diet and
 * allergies get here, which each member states for themselves in `submitPantry`.
 */
async function roomPrefs(channel: Channel, token: string, session: CookSession): Promise<Prefs> {
  const joined = joinedMemberIds(channel);
  const profiles = await prefsFor(token, joined);
  return pooledPrefs(
    session,
    Object.fromEntries(
      [...profiles].map(([uid, prefs]) => [
        uid,
        { skillLevel: prefs.skillLevel, tools: prefs.tools, region: prefs.region },
      ]),
    ),
  );
}

/**
 * Match the pooled pantry against the recipe index and take the best one the
 * room is allowed to eat.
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

  const prefs = await roomPrefs(channel, token, session);
  // What the room's region is holding too much of, which outranks the pantry
  // once it is here (W_SURPLUS/W_PANTRY, src/lib/search.ts). Fetched here rather
  // than inside matchRecipes because ./search.ts reaches ./prefs.ts, which
  // reaches ./recipes.ts — a cycle if the matcher loaded its own surplus. A room
  // with no agreed region gets [], and ranks on the pantry exactly as before.
  const surplus = prefs.region ? await regionSurplus(token, prefs.region) : [];
  const { matches: found, rejected } = await matchRecipes(
    token,
    pooled,
    RECIPE_CANDIDATES,
    prefs,
    surplus,
  );
  const matches = found.filter((match) => match.recipe.id !== notId);

  if (matches.length === 0) {
    const why = deadEnd(rejected, notId);
    if (forced) throw conflict(why);
    await sendSiMasMessage(channel.id!, why);
    return; // stay in waiting_inputs
  }

  await settleOnDish(channel, token, session, matches[0].recipe, await ingredientNames(token));
}

/**
 * Why there's nothing to cook — and it matters which, because the advice is
 * opposite.
 *
 * "Add a few more ingredients" is right for an empty fridge and exactly wrong
 * for a room whose candidates were all refused on diet: buying more vegetables
 * will not make the rendang vegan, and a room told to shop harder would keep
 * shopping. Before the filter existed this could only ever be the first
 * message, because nothing was ever refused for any other reason.
 *
 * Reaching here means EVERY candidate was rejected, so the tally accounts for
 * all of them and the honest thing to report is whichever reason did most of
 * the work. Ties go to diet: it is the one the room can act on tonight, because
 * someone in it knows whose constraint it is and can say whether it still
 * stands.
 *
 * `no_overlap` never fires here — `matchRecipes` narrows in SQL with
 * CONTAINSANY, so every candidate already shares an ingredient with the pantry.
 * An all-zero tally therefore means nothing matched the fridge at all, which is
 * the last message.
 */
function deadEnd(rejected: Record<Rejection, number>, notId?: string): string {
  if (notId) return "That's the only thing I can make from this — you're stuck with it.";

  const excluded = rejected.diet + rejected.avoided;
  const unequipped = rejected.too_hard + rejected.missing_tool;

  if (excluded === 0 && unequipped === 0) {
    return "I couldn't find anything to make from that. Add a few more ingredients and I'll look again.";
  }
  if (excluded >= unequipped) {
    return "Everything I could make from that is off the table for someone here. Add a few more ingredients — or check what you each told me you can eat.";
  }
  return "The only things I can make from that need kit or technique nobody's claimed. Add a few more ingredients and I'll look again.";
}

/**
 * The method, fetched at the moment the room starts cooking and not before.
 *
 * `matchRecipes` never selects `steps` (RECIPE_FIELDS, src/server/recipes.ts),
 * so the recipe a dish is settled from has none to give — which lands the right
 * way round here: a session rides on `channel.data` and every member's browser
 * reads it in full, so a method attached while the room is still shopping would
 * sit in devtools through the one phase that is explicitly a guessing game. It
 * is looked up on the way into `cooking`, where the room has already committed
 * and the step-by-step is the whole point.
 *
 * Adds `steps` to the dish and nothing else. The title, the photo and the link
 * stay off the session until the reveal looks them up again — see CookDish.
 */
async function withMethod(token: string, dish: CookDish): Promise<CookDish> {
  const recipe = await findRecipe(token, dish.id);
  const steps = recipe?.steps ?? [];
  // A dish whose page had no readable method is ordinary, and leaves the room
  // exactly where it was before: cook it out between you.
  return steps.length > 0 ? { ...dish, steps } : dish;
}

/**
 * Commit to a dish, and go wherever that leaves the room.
 *
 * Only the shopping list survives onto the session — the title, the photo and
 * the link are dropped on the floor here and looked up again at the reveal.
 * That is the game (see CookDish in src/lib/cook.ts), and dropping them at the
 * one point where a dish becomes room state is what makes it true everywhere
 * downstream rather than a rule each caller has to remember.
 *
 * `amounts` and `baseServings` ride along because a shopping list without
 * quantities sends people to the market guessing — see CookDish for why that
 * trade is worth making and where the line still is.
 */
async function settleOnDish(
  channel: Channel,
  token: string,
  session: CookSession,
  recipe: CookRecipe,
  names: Map<string, string>,
): Promise<void> {
  // `got` resets: ticks belonged to the old shopping list. So do the bills —
  // a patungan for a chicken this room is no longer buying is owed to nobody,
  // and leaving it up would have people settling a tab for the wrong dinner.
  const dish: CookDish = {
    id: recipe.id,
    ingredients: recipe.ingredients,
    amounts: recipe.amounts,
    baseServings: recipe.baseServings,
  };
  const next: CookSession = { ...session, dish, got: [], patungan: {} };
  const missing = missingIngredients(next);
  // Nothing to buy means there is nothing for `waiting_ingredients` to wait
  // for, so the room skips it. Not a shortcut past the shopping trip — the
  // shopping trip is empty.
  const to: CookState = missing.length === 0 ? "cooking" : "waiting_ingredients";
  if (to !== session.state) assertTransition(session.state, to);

  // The method only ever goes onto a session that is already cooking, so the
  // branch that keeps shopping writes the dish exactly as it was built above.
  await writeSession(channel, {
    ...next,
    state: to,
    dish: to === "cooking" ? await withMethod(token, dish) : dish,
  });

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
  token: string,
  session: CookSession,
  { forced }: { forced: boolean },
): Promise<void> {
  if (!session.dish) throw conflict("There's no dish picked yet.");
  assertTransition(session.state, "cooking");
  await writeSession(channel, {
    ...session,
    state: "cooking",
    dish: await withMethod(token, session.dish),
  });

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
 * Someone left: their fridge left with them, and so did what they couldn't eat
 * and what they owed.
 *
 * All three for the same reason — a session holds facts about the people in the
 * room, keyed by who said them, so removing the person removes the fact. It
 * would be a strange kind of haunting for a room to go on cooking around the
 * allergy of someone who went home, and nobody left in it could work out why
 * the vegetarian food kept coming.
 *
 * The money is the same rule twice: their own bill goes, because they were the
 * one buying it, and their stake in everyone else's goes too. That does make an
 * equal split dearer for whoever's left, and that is the honest answer rather
 * than a side effect — the person who went home isn't paying, and four people
 * splitting a bill five ways would only be pretending otherwise.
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
  const constraints = { ...session.constraints };
  delete constraints[user.uid];
  const patungan = Object.fromEntries(
    Object.entries(session.patungan ?? {})
      .filter(([by]) => by !== user.uid)
      .map(([by, bill]) => {
        const rest = { ...bill.in };
        delete rest[user.uid];
        return [by, { ...bill, in: rest }];
      }),
  );
  const next: CookSession = { ...session, pantry, constraints, patungan };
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
    // Both halves in one trip: the sets are the shelf's structure and the edges
    // are what fills it, and the panel can draw neither on its own. Which of a
    // set's dishes are yours is worked out in the browser (`setProgress`) — the
    // sets themselves are the same three rows for everyone, and cached as such.
    const [unlocked, sets] = await Promise.all([unlockedRecipes(token), recipeSets(token)]);
    return { unlocked, sets };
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
  // One member's two facts, together — see submitPantry. `diet` and `avoid` are
  // required rather than optional: the picker pre-fills them from the caller's
  // stored prefs and always sends the result, so an absent one means a client
  // that forgot rather than a cook with nothing to declare — and defaulting
  // that to "eats anything" is precisely the failure this endpoint exists to
  // stop. Someone with no restrictions sends `bebas` and `[]`, explicitly.
  .post(
    "/groups/:id/cook/pantry",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await submitPantry(user, token, params.id, body.ingredients, {
        diet: body.diet,
        avoid: body.avoid,
      });
      return { ok: true };
    },
    {
      params: groupParams,
      body: t.Object({
        ingredients: t.Array(t.String({ maxLength: 64 }), {
          minItems: 1,
          maxItems: MAX_PANTRY_ITEMS,
        }),
        // Derived from DIET_ALLOWS so the wire format cannot drift from the
        // thing that decides what a diet permits; db/schema.surql holds the
        // same list once more as the backstop.
        diet: t.Union(Object.keys(DIET_ALLOWS).map((diet) => t.Literal(diet))),
        avoid: t.Array(t.String({ maxLength: 64 }), { maxItems: 40 }),
      }),
    },
  )
  .post(
    "/groups/:id/cook/checklist",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await tickIngredient(user, token, params.id, body.ingredient, body.got);
      return { ok: true };
    },
    {
      params: groupParams,
      body: t.Object({ ingredient: t.String({ maxLength: 64 }), got: t.Boolean() }),
    },
  )
  .post(
    "/groups/:id/cook/patungan",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await openPatungan(user, token, params.id, {
        items: body.items,
        split: body.split,
        total: body.total,
      });
      return { ok: true };
    },
    {
      params: groupParams,
      body: t.Object({
        // The real gate is `openPatungan`, which checks these against the room's
        // actual shopping list; this is only a fence around the body's size.
        items: t.Array(t.String({ maxLength: 64 }), { minItems: 1, maxItems: 40 }),
        split: t.Union([t.Literal("equal"), t.Literal("free")]),
        // Whole rupiah, and `t.Integer` is the actual rule rather than tidiness:
        // `patunganShares` divides this, and a total with a fraction in it would
        // put a fraction of a rupiah on someone's share and never quite add back
        // up to what was paid.
        total: t.Integer({ minimum: 1, maximum: MAX_PATUNGAN_TOTAL }),
      }),
    },
  )
  // `by` in the body rather than the path, like `checklist`'s `ingredient`:
  // which bill you're answering is one of its two facts, not a resource under
  // the group. A null `amount` is pulling out — see chipIn.
  .post(
    "/groups/:id/cook/patungan/in",
    async ({ params, body, cookie }) => {
      const { user } = await currentUser(cookie);
      await chipIn(user, params.id, body.by, body.amount);
      return { ok: true };
    },
    {
      params: groupParams,
      body: t.Object({
        by: t.String({ maxLength: 64 }),
        amount: t.Nullable(t.Integer({ minimum: 0, maximum: MAX_PATUNGAN_TOTAL })),
      }),
    },
  )
  // Read-only, and the one cook route that reads SurrealDB rather than the
  // channel: the going rate is a fact about the region's vendors right now, so
  // it cannot be snapshotted into the session without going stale the moment a
  // shop reprices. Fetched when the form opens, not held on the bubble.
  .get(
    "/groups/:id/cook/quotes",
    async ({ params, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return await shoppingQuotes(user, token, params.id);
    },
    { params: groupParams },
  )
  // No body — you can only ever call off your own, so there's nothing to name.
  .post(
    "/groups/:id/cook/patungan/close",
    async ({ params, cookie }) => {
      const { user } = await currentUser(cookie);
      await closePatungan(user, params.id);
      return { ok: true };
    },
    { params: groupParams },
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
