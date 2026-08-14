// The cooking session on SurrealDB (port of src/server/cook.ts).
//
// Same split as before: MEMBERS supply facts (fridge, what I bought) which never
// move the room by themselves; the HOST drives (start / override a gate / finish
// / cancel). The pure rules and the session shape live in src/lib/cook.ts and
// are reused verbatim — only the plumbing changes: the session now rides on
// `group.cook` (written via Myster, so a browser can't forge a transition) and
// the narration is Myster's own messages (../voice). All the recipe/pref/surplus
// reads happen under the caller's own token exactly as before.
import { Elysia, t } from "elysia";
import { RecordId } from "surrealdb";
import type { Surreal } from "surrealdb";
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
} from "@gh7/core/cook";
import { DIET_ALLOWS, type Prefs, type Rejection } from "@gh7/core/search";
import type { CurrentUser } from "../current-user";
import { badRequest, conflict, forbidden, HttpError, serviceUnavailable } from "../errors";
import { prefsFor } from "../prefs";
import {
  findRecipe,
  ingredientNames,
  matchRecipes,
  unlockRecipe,
  validIngredientIds,
} from "../recipes";
import { regionSurplus } from "../search";
import { asMyster, asUser, currentUser, firstRow, groupRid, userRid } from "./context";
import { sayMyster, sayMysterBubble } from "./voice";

const MAX_PANTRY_ITEMS = 15;
const RECIPE_CANDIDATES = 4;
const MAX_PATUNGAN_TOTAL = 100_000_000;

const now = (): string => new Date().toISOString();
const runOf = (session: CookSession): string => session.startedAt ?? "";
const displayName = (u: CurrentUser): string => u.name ?? u.username ?? "Someone";
const rawUid = (r: unknown): string => {
  const s = String(r);
  return s.slice(s.indexOf(":") + 1);
};

const STATE_LABEL: Record<CookState, string> = {
  idle: "not cooking",
  waiting_inputs: "collecting ingredients",
  waiting_ingredients: "shopping",
  cooking: "cooking",
  finished: "finished",
};

function assertTransition(from: CookState, to: CookState): void {
  if (!canTransition(from, to))
    throw conflict(`This group can't go from ${STATE_LABEL[from]} to ${STATE_LABEL[to]}.`);
}

// A room, resolved from SurrealDB. `host` and `memberIds` are raw uids.
type Room = {
  id: RecordId;
  gid: string;
  name: string;
  host: string;
  memberIds: string[];
  session: CookSession;
};

async function loadRoom(user: CurrentUser, token: string, groupId: string): Promise<Room> {
  const g = groupRid(groupId);
  const [row, members] = await asUser(token, async (db) => {
    const grp = firstRow<{ name: string; host: unknown; cook?: CookSession }>(
      await db.query("SELECT name, host, cook FROM group WHERE id = $g", { g }),
    );
    const mem = (
      (await db.query("SELECT VALUE in FROM member WHERE out = $g AND status = 'joined'", {
        g,
      })) as unknown[][]
    )[0] as unknown[];
    return [grp, mem ?? []] as const;
  });
  // Not a member → the select permission hides the group, so we read nothing.
  if (!row) throw forbidden("You're not in this group.");
  return {
    id: g,
    gid: g.toString(),
    name: row.name,
    host: rawUid(row.host),
    memberIds: members.map(rawUid),
    session: readSession({ cook: row.cook }),
  };
}

// For syncCookOnMemberLeft: the leaver is no longer a member, so it reads via
// Myster instead of the caller's own token.
async function loadRoomAsMyster(groupId: string): Promise<Room | null> {
  const g = groupRid(groupId);
  return asMyster(async (db) => {
    const row = firstRow<{ name: string; host: unknown; cook?: CookSession }>(
      await db.query("SELECT name, host, cook FROM group WHERE id = $g", { g }),
    );
    if (!row) return null;
    const members = (
      (await db.query("SELECT VALUE in FROM member WHERE out = $g AND status = 'joined'", {
        g,
      })) as unknown[][]
    )[0] as unknown[];
    return {
      id: g,
      gid: g.toString(),
      name: row.name,
      host: rawUid(row.host),
      memberIds: (members ?? []).map(rawUid),
      session: readSession({ cook: row.cook }),
    };
  });
}

async function writeSession(db: Surreal, g: RecordId, session: CookSession): Promise<void> {
  await db.query("UPDATE group SET cook = $s WHERE id = $g", { g, s: session });
}

// The host drives while they're in the room; if they've gone home, whoever is
// left can — otherwise a group whose host left would freeze forever.
function requireDriver(room: Room, uid: string): void {
  const hostIsHere = room.memberIds.includes(room.host);
  if (hostIsHere && room.host !== uid)
    throw forbidden("Only the group's host can move the cook along.");
}

// ---------------------------------------------------------------------------
// host-driven: start / advance / finish / cancel
// ---------------------------------------------------------------------------

export async function advanceCook(
  user: CurrentUser,
  token: string,
  groupId: string,
): Promise<void> {
  const room = await loadRoom(user, token, groupId);
  requireDriver(room, user.uid);
  const session = room.session;
  switch (session.state) {
    case "idle":
      return asMyster((db) => startInputs(db, room, user));
    case "waiting_inputs":
      return pickDish(room, token, session, { forced: true });
    case "waiting_ingredients":
      return startCooking(room, token, session, { forced: true });
    case "cooking":
      return finishCooking(room, token, session);
    case "finished":
      throw conflict("You've already eaten — start a new cook to go again.");
  }
}

async function startInputs(db: Surreal, room: Room, user: CurrentUser): Promise<void> {
  assertTransition(room.session.state, "waiting_inputs");
  const run = now();
  await writeSession(db, room.id, {
    state: "waiting_inputs",
    pantry: {},
    constraints: {},
    got: [],
    startedAt: run,
  });
  await sayMysterBubble(
    db,
    room.id,
    `${displayName(user)} wants to cook. Tell me what's already in your fridge and I'll set you a challenge.`,
    { kind: "pantry", run },
  );
}

export async function resetCook(user: CurrentUser, token: string, groupId: string): Promise<void> {
  const room = await loadRoom(user, token, groupId);
  requireDriver(room, user.uid);
  const session = room.session;
  if (session.state === "idle") throw conflict("This group isn't cooking.");
  assertTransition(session.state, "idle");
  await asMyster(async (db) => {
    await writeSession(db, room.id, IDLE_SESSION);
    await sayMyster(
      db,
      room.id,
      session.state === "finished"
        ? "Cleared the table. Say the word when you want to cook again."
        : "Called it off. Nothing's lost — start again whenever.",
    );
  });
}

async function finishCooking(room: Room, token: string, session: CookSession): Promise<void> {
  assertTransition(session.state, "finished");
  const reveal = session.dish ? await findRecipe(token, session.dish.id) : null;
  await asMyster(async (db) => {
    await writeSession(db, room.id, {
      ...session,
      state: "finished",
      finishedAt: now(),
      ...(reveal ? { reveal } : {}),
    });
    if (!reveal) {
      await sayMyster(db, room.id, "Done. Selamat makan!");
      return;
    }
    await sayMysterBubble(db, room.id, `You were making “${reveal.title}”. Selamat makan!`, {
      kind: "reveal",
      run: runOf(session),
      dish: reveal,
    });
  });
}

/** "I was there" — put the finished dish on the caller's own shelf. Writes SurrealDB, not the session. */
export async function claimUnlock(
  user: CurrentUser,
  token: string,
  groupId: string,
): Promise<void> {
  const room = await loadRoom(user, token, groupId);
  const session = room.session;
  if (session.state !== "finished" || !session.reveal)
    throw conflict("This group hasn't finished a cook.");
  await unlockRecipe(token, session.reveal.id, { id: room.gid, name: room.name });
}

// ---------------------------------------------------------------------------
// member-driven: what's in my fridge, what I bought
// ---------------------------------------------------------------------------

export async function submitPantry(
  user: CurrentUser,
  token: string,
  groupId: string,
  rawIds: string[],
  rawConstraints: MemberConstraints,
): Promise<void> {
  const room = await loadRoom(user, token, groupId);
  const session = room.session;
  if (session.state !== "waiting_inputs")
    throw conflict("This group isn't collecting ingredients right now.");

  const ids = await validIngredientIds(token, rawIds);
  if (ids.length === 0) throw badRequest("None of those are ingredients I know.");
  const avoid = await validIngredientIds(token, rawConstraints.avoid);
  if (avoid.length !== new Set(rawConstraints.avoid).size)
    throw badRequest("Some of those aren't ingredients I know — check the list you're avoiding.");

  const next: CookSession = {
    ...session,
    pantry: { ...session.pantry, [user.uid]: ids },
    constraints: { ...session.constraints, [user.uid]: { diet: rawConstraints.diet, avoid } },
  };
  await asMyster((db) => writeSession(db, room.id, next));

  // Posted as the member's OWN message — that conversation is the product.
  const names = await ingredientNames(token);
  await asUser(token, (db) =>
    db.query("CREATE message SET group = $g, sender = $s, kind = 'regular', text = $t", {
      g: room.id,
      s: userRid(user.uid),
      t: `I have: ${ids.map((id) => names.get(id) ?? id).join(", ")}.`,
    }),
  );

  await maybePickDish({ ...room, session: next }, token);
}

export async function tickIngredient(
  user: CurrentUser,
  token: string,
  groupId: string,
  id: string,
  got: boolean,
): Promise<void> {
  const room = await loadRoom(user, token, groupId);
  const session = room.session;
  if (session.state !== "waiting_ingredients")
    throw conflict("This group isn't shopping for anything right now.");
  if (!missingIngredients(session).includes(id))
    throw badRequest("That isn't on the shopping list.");

  const next: CookSession = {
    ...session,
    got: got ? [...new Set([...session.got, id])] : session.got.filter((o) => o !== id),
  };
  await asMyster((db) => writeSession(db, room.id, next));
  if (shoppingDone(next))
    await startCooking({ ...room, session: next }, token, next, { forced: false });
}

// ---------------------------------------------------------------------------
// member-driven: patungan
// ---------------------------------------------------------------------------

export async function openPatungan(
  user: CurrentUser,
  token: string,
  groupId: string,
  { items, split, total }: { items: string[]; split: PatunganSplit; total: number },
): Promise<void> {
  const room = await loadRoom(user, token, groupId);
  const session = room.session;
  if (session.state !== "waiting_ingredients")
    throw conflict("This group isn't shopping for anything right now.");

  const shopping = new Set(missingIngredients(session));
  const picked = [...new Set(items)];
  if (picked.length === 0) throw badRequest("Pick what you're buying from the shopping list.");
  const names = await ingredientNames(token);
  const stray = picked.find((id) => !shopping.has(id));
  if (stray) throw badRequest(`${names.get(stray) ?? stray} isn't on the shopping list.`);
  const claimed = claimedItems(session, user.uid);
  const taken = picked.find((id) => claimed.has(id));
  if (taken) throw conflict(`Someone's already covering ${names.get(taken) ?? taken}.`);

  const at = now();
  const bill: Patungan = { at, by: user.uid, items: picked, split, total, in: { [user.uid]: 0 } };
  await asMyster(async (db) => {
    await writeSession(db, room.id, {
      ...session,
      patungan: { ...session.patungan, [user.uid]: bill },
    });
    await sayMysterBubble(
      db,
      room.id,
      `${displayName(user)} is buying ${picked.map((id) => names.get(id) ?? id).join(", ")} — ${formatRupiah(total)}, ${
        split === "equal" ? "split equally" : "chip in what you want"
      }.`,
      { kind: "patungan", by: user.uid, at, items: picked, split, total },
    );
  });
}

export async function chipIn(
  user: CurrentUser,
  token: string,
  groupId: string,
  by: string,
  amount: number | null,
): Promise<void> {
  const room = await loadRoom(user, token, groupId);
  const session = room.session;
  const bill = session.patungan?.[by];
  if (!bill) throw conflict("That patungan isn't open any more.");
  if (user.uid === by && amount === null)
    throw badRequest("It's your patungan — call it off instead.");

  const next = { ...bill.in };
  if (amount === null) delete next[user.uid];
  else next[user.uid] = bill.split === "equal" ? 0 : amount;
  await asMyster((db) =>
    writeSession(db, room.id, {
      ...session,
      patungan: { ...session.patungan, [by]: { ...bill, in: next } },
    }),
  );
}

export async function closePatungan(
  user: CurrentUser,
  token: string,
  groupId: string,
): Promise<void> {
  const room = await loadRoom(user, token, groupId);
  const session = room.session;
  if (!session.patungan?.[user.uid]) throw conflict("You haven't got a patungan open.");
  const patungan = { ...session.patungan };
  delete patungan[user.uid];
  await asMyster((db) => writeSession(db, room.id, { ...session, patungan }));
}

export async function shoppingQuotes(
  user: CurrentUser,
  token: string,
  groupId: string,
): Promise<{ region: string | null; quotes: Record<string, number> }> {
  const room = await loadRoom(user, token, groupId);
  const session = room.session;
  const shopping = new Set(missingIngredients(session));
  if (shopping.size === 0) return { region: null, quotes: {} };
  const prefs = await roomPrefs(room, token, session);
  if (!prefs.region) return { region: null, quotes: {} };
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

async function maybePickDish(room: Room, token: string): Promise<void> {
  if (!everyoneSubmitted(room.session, room.memberIds)) return;
  await pickDish(room, token, room.session, { forced: false });
}

async function roomPrefs(room: Room, token: string, session: CookSession): Promise<Prefs> {
  const profiles = await prefsFor(token, room.memberIds);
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

async function pickDish(
  room: Room,
  token: string,
  session: CookSession,
  { forced, notId }: { forced: boolean; notId?: string },
): Promise<void> {
  const pooled = pooledIngredients(session);
  if (pooled.length === 0) {
    if (forced) throw conflict("Nobody has said what they have yet.");
    return;
  }
  const prefs = await roomPrefs(room, token, session);
  const surplus = prefs.region ? await regionSurplus(token, prefs.region) : [];
  const { matches: found, rejected } = await matchRecipes(
    token,
    pooled,
    RECIPE_CANDIDATES,
    prefs,
    surplus,
  );
  const matches = found.filter((m) => m.recipe.id !== notId);

  if (matches.length === 0) {
    const why = deadEnd(rejected, notId);
    if (forced) throw conflict(why);
    await asMyster((db) => sayMyster(db, room.id, why));
    return;
  }
  await settleOnDish(room, token, session, matches[0].recipe, await ingredientNames(token));
}

function deadEnd(rejected: Record<Rejection, number>, notId?: string): string {
  if (notId) return "That's the only thing I can make from this — you're stuck with it.";
  const excluded = rejected.diet + rejected.avoided;
  const unequipped = rejected.too_hard + rejected.missing_tool;
  if (excluded === 0 && unequipped === 0)
    return "I couldn't find anything to make from that. Add a few more ingredients and I'll look again.";
  if (excluded >= unequipped)
    return "Everything I could make from that is off the table for someone here. Add a few more ingredients — or check what you each told me you can eat.";
  return "The only things I can make from that need kit or technique nobody's claimed. Add a few more ingredients and I'll look again.";
}

async function withMethod(token: string, dish: CookDish): Promise<CookDish> {
  const recipe = await findRecipe(token, dish.id);
  const steps = recipe?.steps ?? [];
  return steps.length > 0 ? { ...dish, steps } : dish;
}

async function settleOnDish(
  room: Room,
  token: string,
  session: CookSession,
  recipe: CookRecipe,
  names: Map<string, string>,
): Promise<void> {
  const dish: CookDish = {
    id: recipe.id,
    ingredients: recipe.ingredients,
    amounts: recipe.amounts,
    baseServings: recipe.baseServings,
  };
  const next: CookSession = { ...session, dish, got: [], patungan: {} };
  const missing = missingIngredients(next);
  const to: CookState = missing.length === 0 ? "cooking" : "waiting_ingredients";
  if (to !== session.state) assertTransition(session.state, to);

  await asMyster(async (db) => {
    await writeSession(db, room.id, {
      ...next,
      state: to,
      dish: to === "cooking" ? await withMethod(token, dish) : dish,
    });
    const run = runOf(session);
    if (to === "cooking") {
      await sayMysterBubble(
        db,
        room.id,
        "You've already got everything you need between you. Go — I'll tell you what it was after.",
        { kind: "cooking", run },
      );
    } else {
      await sayMysterBubble(
        db,
        room.id,
        `Get these between you: ${missing.map((id) => names.get(id) ?? id).join(", ")}. I'm not telling you what it's for yet.`,
        { kind: "shopping", run },
      );
    }
  });
}

export async function rerollDish(user: CurrentUser, token: string, groupId: string): Promise<void> {
  const room = await loadRoom(user, token, groupId);
  requireDriver(room, user.uid);
  const session = room.session;
  if (session.state !== "waiting_ingredients")
    throw conflict("You can only swap the challenge while the group is still gathering.");
  await pickDish(room, token, session, { forced: true, notId: session.dish?.id });
}

async function startCooking(
  room: Room,
  token: string,
  session: CookSession,
  { forced }: { forced: boolean },
): Promise<void> {
  if (!session.dish) throw conflict("There's no dish picked yet.");
  assertTransition(session.state, "cooking");
  const outstanding = forced
    ? missingIngredients(session).filter((id) => !session.got.includes(id))
    : [];
  await asMyster(async (db) => {
    await writeSession(db, room.id, {
      ...session,
      state: "cooking",
      dish: await withMethod(token, session.dish!),
    });
    await sayMysterBubble(
      db,
      room.id,
      outstanding.length > 0
        ? `Starting without ${outstanding.length} thing${outstanding.length === 1 ? "" : "s"} — improvise. I'll tell you what you were aiming at when you're done.`
        : "That's everything. Cook — I'll tell you what it was after.",
      { kind: "cooking", run: runOf(session) },
    );
  });
}

// ---------------------------------------------------------------------------
// membership changes
// ---------------------------------------------------------------------------

/** Someone left: their fridge, their diet and their bills leave with them. Called after the edge is gone. */
export async function syncCookOnMemberLeft(
  uid: string,
  token: string,
  groupId: string,
): Promise<void> {
  const room = await loadRoomAsMyster(groupId);
  if (!room) return;
  const session = room.session;
  if (session.state === "idle") return;

  const pantry = { ...session.pantry };
  delete pantry[uid];
  const constraints = { ...session.constraints };
  delete constraints[uid];
  const patungan = Object.fromEntries(
    Object.entries(session.patungan ?? {})
      .filter(([by]) => by !== uid)
      .map(([by, bill]) => {
        const rest = { ...bill.in };
        delete rest[uid];
        return [by, { ...bill, in: rest }];
      }),
  );
  const next: CookSession = { ...session, pantry, constraints, patungan };
  await asMyster((db) => writeSession(db, room.id, next));
  if (next.state === "waiting_inputs") await maybePickDish({ ...room, session: next }, token);
}

// ---------------------------------------------------------------------------
// routes  (/api/chat/groups/:id/cook/*)
// ---------------------------------------------------------------------------

const guard = <T>(fn: () => Promise<T>): Promise<T> =>
  fn().catch((e) => {
    if (e instanceof HttpError) throw e;
    console.error("chat/cook:", e);
    throw serviceUnavailable("Database is unreachable — is SurrealDB running?");
  });

export const chatCookRoutes = new Elysia({ prefix: "/chat" })
  .post("/groups/:id/cook/advance", async ({ params, cookie }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => advanceCook(user, token, params.id).then(() => ({ ok: true })));
  })
  .post("/groups/:id/cook/reset", async ({ params, cookie }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => resetCook(user, token, params.id).then(() => ({ ok: true })));
  })
  .post("/groups/:id/cook/unlock", async ({ params, cookie }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => claimUnlock(user, token, params.id).then(() => ({ ok: true })));
  })
  .post(
    "/groups/:id/cook/pantry",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() =>
        submitPantry(user, token, params.id, body.ingredients, {
          diet: body.diet,
          avoid: body.avoid,
        }).then(() => ({ ok: true })),
      );
    },
    {
      body: t.Object({
        ingredients: t.Array(t.String({ maxLength: 64 }), {
          minItems: 1,
          maxItems: MAX_PANTRY_ITEMS,
        }),
        diet: t.Union(Object.keys(DIET_ALLOWS).map((diet) => t.Literal(diet))),
        avoid: t.Array(t.String({ maxLength: 64 }), { maxItems: 40 }),
      }),
    },
  )
  .post(
    "/groups/:id/cook/checklist",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() =>
        tickIngredient(user, token, params.id, body.ingredient, body.got).then(() => ({
          ok: true,
        })),
      );
    },
    { body: t.Object({ ingredient: t.String({ maxLength: 64 }), got: t.Boolean() }) },
  )
  .post(
    "/groups/:id/cook/patungan",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() =>
        openPatungan(user, token, params.id, {
          items: body.items,
          split: body.split,
          total: body.total,
        }).then(() => ({ ok: true })),
      );
    },
    {
      body: t.Object({
        items: t.Array(t.String({ maxLength: 64 }), { minItems: 1, maxItems: 40 }),
        split: t.Union([t.Literal("equal"), t.Literal("free")]),
        total: t.Integer({ minimum: 1, maximum: MAX_PATUNGAN_TOTAL }),
      }),
    },
  )
  .post(
    "/groups/:id/cook/patungan/in",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() =>
        chipIn(user, token, params.id, body.by, body.amount).then(() => ({ ok: true })),
      );
    },
    {
      body: t.Object({
        by: t.String({ maxLength: 64 }),
        amount: t.Nullable(t.Integer({ minimum: 0, maximum: MAX_PATUNGAN_TOTAL })),
      }),
    },
  )
  .post("/groups/:id/cook/patungan/close", async ({ params, cookie }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => closePatungan(user, token, params.id).then(() => ({ ok: true })));
  })
  .post("/groups/:id/cook/reroll", async ({ params, cookie }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => rerollDish(user, token, params.id).then(() => ({ ok: true })));
  })
  .get("/groups/:id/cook/quotes", async ({ params, cookie }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => shoppingQuotes(user, token, params.id));
  });
