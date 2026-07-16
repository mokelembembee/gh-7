// ---------------------------------------------------------------------------
// The cooking session — a group's state machine
// ---------------------------------------------------------------------------
// Types and the pure rules that read them. Imported by both the server (which
// is the only thing allowed to *write* a session — see src/server/cook.ts) and
// the browser, so nothing here may reach for a database or a Stream client.
//
// Where a session lives: on the group's Stream channel, as `channel.data.cook`.
// Not in SurrealDB, for three reasons in descending order of importance:
//
//   • Every member is already watching the channel over a websocket, so a
//     transition arrives as a `channel.updated` event — no polling, no live
//     query. SurrealDB has neither wired up in this app (docs/chat.md).
//   • It matches where a group already lives: Stream owns groups, membership
//     and messages; SurrealDB owns identity plus read-only reference data. The
//     `recipe`/`ingredient` tables are `create/update/delete NONE` at runtime,
//     so a session could not be written there without a new table, new
//     permissions, and standing credentials this app deliberately never holds.
//   • A channel with no `cook` field reads as `idle`, so every group that
//     existed before this feature is already in a valid state. No migration.
//
// What that costs: Stream caps custom channel data at a few KB, which is why a
// session stores ingredient *ids* and derives everything it can (see `pantry`).

/**
 * The five steps a room moves through.
 *
 *   idle                nobody is cooking
 *   waiting_inputs      members are logging what's already in their fridges
 *   waiting_ingredients the dish is picked; members are buying what's missing
 *   cooking             they're cooking it
 *   finished            they ate
 */
export type CookState =
  | "idle"
  | "waiting_inputs"
  | "waiting_ingredients"
  | "cooking"
  | "finished";

/**
 * An ingredient as the picker and the checklist need it — the `ingredient`
 * table (db/schema.surql) minus the nutrition and storage panels, which are
 * most of the row and none of this feature's business.
 *
 * Lives here rather than next to the query that builds it (src/server/
 * recipes.ts) because the browser holds the catalog too: a session stores bare
 * ids to stay inside Stream's size cap, so the client needs the same id -> name
 * map the server has. Importing it from the server module would drag the
 * SurrealDB client into the browser bundle.
 */
export type CatalogIngredient = {
  /** Record-id part — the LLM-readable slug, e.g. `KUBIS`. */
  id: string;
  name: string;
  /** What people actually type: "avokad", "apukat" for Alpukat. */
  aliases: string[];
  category: string;
  categoryLabel: string;
};

/**
 * A readable name for an id when the catalog isn't loaded (or has fallen
 * behind a re-seed): `CABAI_KERITING` -> `Cabai keriting`. Always a real word —
 * the ids are Indonesian slugs, not opaque keys — so the UI can render a
 * session immediately and let the names sharpen when the catalog arrives.
 */
export function humanizeIngredientId(id: string): string {
  const words = id.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The dish, fully named. Only ever reaches a member at the reveal — before
 * that the room gets `CookDish`, which is this with the answer taken out.
 */
export type CookRecipe = {
  /** Record-id part, e.g. `cookpad_9558600`. */
  id: string;
  title: string;
  /** Where the actual method lives. We index recipes; we don't store steps. */
  url?: string;
  image?: string;
  servings?: string;
  /**
   * Ingredient ids the recipe calls for *that are in our catalog*. A recipe
   * usually lists more lines than this (`ingredient_count` in db/schema.surql
   * counts the original); those we couldn't resolve aren't checkable here,
   * which is part of why the reveal always links out to `url`.
   */
  ingredients: string[];
};

/**
 * A dish on your shelf — one `unlocked` edge (db/schema.surql), named.
 *
 * The back half of the game. Everything above is built to keep a dish secret
 * while a room cooks it; this is what a room *earns* by finishing, and the one
 * place a recipe is yours to keep. The group is a snapshot taken when you
 * claimed it, not a link, so a rename or a group you've since left can't
 * rewrite the evening — see the field notes in the schema.
 */
export type UnlockedRecipe = {
  recipe: CookRecipe;
  /** ISO. The edge's `at`. */
  unlockedAt: string;
  /** Who you made it with, as the group was called that day. */
  groupName: string;
};

/**
 * The puzzle: what the room has to gather, and nothing about what it's for.
 *
 * This is the game. Si Mas matches a real recipe against the pooled fridges
 * and then tells the room only its *shopping list* — they cook it out of their
 * own heads and find out at the end what they were aiming at.
 *
 * So the title, the photo and the method are deliberately not here. A session
 * rides on `channel.data` (see the note at the top of this file), which every
 * member's browser can read in full — anything in this object is published to
 * the room whether the UI draws it or not, which makes "hide it in the
 * component" no protection at all. The same reasoning is why
 * `describeRoom` (src/server/si-mas.ts) is handed this and not a recipe: a
 * model that can see the answer will eventually give it away, so Si Mas is
 * built not to know it.
 *
 * One thing does leak, and it's worth naming rather than pretending otherwise:
 * `id` has to survive until the reveal (that's how the server looks the dish
 * back up), and `cookpad_9558600` is a decodable thing to find in devtools.
 * Fine for a game between friends, not fine if this ever gets a scoreboard —
 * at which point the id wants encrypting with the key in src/server/tokens.ts.
 */
export type CookDish = {
  id: string;
  /** What it calls for. The shopping list is this minus the pantry. */
  ingredients: string[];
};

export type CookSession = {
  state: CookState;
  /**
   * What each member says they already have: uid -> ingredient ids.
   *
   * The single source for both gates in `waiting_inputs`: its *keys* are who
   * has answered, its *values* unioned are the group's pantry. Storing it this
   * way (rather than a pooled list plus a submitted list) is what lets a member
   * leaving mid-session take their carrots with them — `pooledIngredients`
   * simply stops seeing them.
   */
  pantry: Record<string, string[]>;
  /**
   * What the room is gathering, minus what it's for. Set when the room reaches
   * `waiting_ingredients` and never names the dish — see `CookDish`.
   */
  dish?: CookDish;
  /**
   * The answer. Set only at `finished`, which is the whole point of the game:
   * before then nothing on the wire says what they were making.
   *
   * The reveal *bubble* carries its own copy rather than reading this, because
   * a reset clears the session and the timeline has to keep its history. This
   * copy exists so Si Mas can talk about the dish once it's fair game.
   */
  reveal?: CookRecipe;
  /**
   * Ingredient ids from `missingIngredients()` someone has ticked off as
   * bought. The gate for leaving `waiting_ingredients`.
   */
  got: string[];
  /** When the room left `idle`. */
  startedAt?: string;
  /** When it reached `finished`. */
  finishedAt?: string;
};

export const IDLE_SESSION: CookSession = { state: "idle", pantry: {}, got: [] };

// Stream stores an empty array as null. Verified against the live API, not
// inferred: `{got: [], nested: {list: []}}` reads back as `{got: null, nested:
// {list: null}}`, while an empty *object* survives as `{}` and a non-empty
// array survives intact. So a session read straight off the channel carries
// nulls exactly where this file's types promise arrays, and the first
// `[...session.got]` throws "not iterable".
//
// Two things follow, and they pull against each other:
//
//   • It has to be normalised on the way in, because `got: []` is an ordinary
//     state (a shopping list nobody has started) and every consumer would
//     otherwise need to know this quirk.
//   • The result has to be *reference-stable*, because useCookSession feeds
//     this to useSyncExternalStore, which spins forever if two reads of an
//     unchanged store aren't `===`.
//
// Hence the cache. Stream hands over a fresh `cook` object on every
// channel.updated (it reassigns `channel.data` rather than mutating it), so an
// entry turns over exactly when the session actually changes, and a WeakMap
// lets the old ones be collected with the channel data they came from.
const normalized = new WeakMap<object, CookSession>();

/** A channel predating this feature has no `cook` field, and is idle. */
export function readSession(data: { cook?: CookSession } | undefined): CookSession {
  const raw = data?.cook;
  if (!raw) return IDLE_SESSION;

  const cached = normalized.get(raw);
  if (cached) return cached;

  const session: CookSession = {
    ...raw,
    // Empty objects survive, but the lists inside them are arrays like any
    // other — a member whose entry somehow emptied would come back as null.
    pantry: Object.fromEntries(
      Object.entries(raw.pantry ?? {}).map(([uid, ids]) => [uid, ids ?? []]),
    ),
    got: raw.got ?? [],
    ...(raw.dish ? { dish: { ...raw.dish, ingredients: raw.dish.ingredients ?? [] } } : {}),
    ...(raw.reveal
      ? { reveal: { ...raw.reveal, ingredients: raw.reveal.ingredients ?? [] } }
      : {}),
  };
  normalized.set(raw, session);
  return session;
}

/**
 * Which steps each step may legally move to.
 *
 * `waiting_inputs -> cooking` is not a shortcut past the shopping trip — it's
 * the case where there's nothing to shop for, because the pantry already covers
 * the dish. Every active step can drop back to `idle`: that's the host
 * cancelling.
 */
export const COOK_TRANSITIONS: Record<CookState, readonly CookState[]> = {
  idle: ["waiting_inputs"],
  waiting_inputs: ["waiting_ingredients", "cooking", "idle"],
  waiting_ingredients: ["cooking", "idle"],
  cooking: ["finished", "idle"],
  finished: ["idle"],
};

export function canTransition(from: CookState, to: CookState): boolean {
  return COOK_TRANSITIONS[from].includes(to);
}

/** Everything anyone in the group says they have, deduped. */
export function pooledIngredients(session: CookSession): string[] {
  return [...new Set(Object.values(session.pantry).flat())];
}

export function hasSubmitted(session: CookSession, uid: string): boolean {
  return uid in session.pantry;
}

/**
 * The shopping list: what the dish needs that nobody has.
 *
 * Derived rather than stored, so it stays honest when the pantry changes
 * underneath it — a member leaving during `waiting_ingredients` puts whatever
 * only they had straight back on the list.
 */
export function missingIngredients(session: CookSession): string[] {
  if (!session.dish) return [];
  const pooled = new Set(pooledIngredients(session));
  return session.dish.ingredients.filter((id) => !pooled.has(id));
}

/** Of the dish's ingredients, the ones the group already has. */
export function coveredIngredients(session: CookSession): string[] {
  if (!session.dish) return [];
  const pooled = new Set(pooledIngredients(session));
  return session.dish.ingredients.filter((id) => pooled.has(id));
}

/** Nothing left to buy: every missing ingredient has been ticked off. */
export function shoppingDone(session: CookSession): boolean {
  const got = new Set(session.got);
  return missingIngredients(session).every((id) => got.has(id));
}

/** Everyone still in the group has logged their fridge. */
export function everyoneSubmitted(session: CookSession, joinedUids: string[]): boolean {
  return joinedUids.length > 0 && joinedUids.every((uid) => hasSubmitted(session, uid));
}

// ---------------------------------------------------------------------------
// rich bubbles
// ---------------------------------------------------------------------------
// The room's controls live in Si Mas's messages rather than in app chrome: the
// checklist, the progress, the buttons. A message tagged `rich` (see
// CustomMessageData in src/types/stream.d.ts) is rendered by
// src/components/chat/cook-bubble.tsx instead of as text.
//
// A bubble holds no state of its own — it names *which* of the room's moments
// it is, and reads the live session for the rest. That's deliberate: a snapshot
// would drift the moment anyone ticked anything, and there'd be two answers to
// "what's left to buy". The one exception is `reveal`, below.

export type RichBubble =
  /** "What's in your fridge?" — the picker, and who we're still waiting on. */
  | { kind: "pantry"; run: string }
  /** "Get these between you" — the checklist. Never says what they're for. */
  | { kind: "shopping"; run: string }
  /** "That's everything. Cook." */
  | { kind: "cooking"; run: string }
  /**
   * The answer, at last — and the one bubble that carries its own data.
   * `session.reveal` is cleared by the next reset, but the timeline is history:
   * a group should be able to scroll back a week and still see what they made.
   */
  | { kind: "reveal"; run: string; dish: CookRecipe };

const BUBBLE_MOMENT: Record<RichBubble["kind"], CookState> = {
  pantry: "waiting_inputs",
  shopping: "waiting_ingredients",
  cooking: "cooking",
  reveal: "finished",
};

/**
 * Whether a bubble is still the room's current business, or a fossil.
 *
 * Both halves matter. `run` (the session's `startedAt`) pins the bubble to one
 * cook, so last Tuesday's checklist doesn't come back to life when the group
 * starts a new one. The state check retires it *within* a cook, so the pantry
 * bubble stops soliciting fridges the moment the room moves on to shopping.
 *
 * A spent bubble isn't hidden — it's the record of what happened, and the
 * timeline is the whole UI here. It just stops being interactive.
 */
export function isBubbleLive(session: CookSession, bubble: RichBubble): boolean {
  return (
    session.startedAt !== undefined &&
    session.startedAt === bubble.run &&
    session.state === BUBBLE_MOMENT[bubble.kind]
  );
}
