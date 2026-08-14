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
import { DEFAULT_PREFS, strictestDiet, type Diet, type DietClass, type Prefs } from "./search";
import type { Amount } from "./quantity";

/**
 * The five steps a room moves through.
 *
 *   idle                nobody is cooking
 *   waiting_inputs      members are logging what's already in their fridges
 *   waiting_ingredients the dish is picked; members are buying what's missing
 *   cooking             they're cooking it
 *   finished            they ate
 */
export type CookState = "idle" | "waiting_inputs" | "waiting_ingredients" | "cooking" | "finished";

/**
 * A room's step, as the group list says it — see src/components/chat/group-card.tsx.
 *
 * Deliberately not `STATE_LABEL` (src/server/cook.ts), and not worth merging
 * with it: that map is spliced into transition errors ("can't go from
 * collecting ingredients to shopping"), so it reads as a sentence fragment and
 * leans on the surrounding sentence to separate its two `waiting_` steps. On a
 * card there is no surrounding sentence, and "collecting ingredients" vs
 * "shopping" is then a coin toss — both parse as *getting ingredients*, when
 * the actual difference is logging the fridge you already own versus buying
 * what it turned out to lack. These say which is which. (It also can't be
 * imported into the browser: src/server/cook.ts pulls in the Stream server
 * client.)
 *
 * `idle` is left out rather than given a label. The card draws nothing for it —
 * a badge on every quiet group is noise, and "not cooking" on a list where most
 * rooms usually aren't is noise that says nothing — and omitting the key makes
 * that the type checker's problem instead of an `!== "idle"` a later caller can
 * forget.
 */
export const COOK_BADGE_LABEL: Record<Exclude<CookState, "idle">, string> = {
  waiting_inputs: "Logging fridges",
  waiting_ingredients: "Shopping",
  cooking: "Cooking",
  finished: "Finished",
};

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
  /**
   * English — the server hands over `name_en` as `name` (src/server/recipes.ts).
   * The id stays Indonesian-derived, so `KUBIS` is "Cabbage": the slug is a key,
   * not a translation of what you see.
   */
  name: string;
  /**
   * What people actually type — still Indonesian, and deliberately: "wortel"
   * has to find Carrot. Also carries the old spellings ("avokad", "apukat" for
   * Alpukat) and the Indonesian name itself, folded in by the build.
   */
  aliases: string[];
  category: string;
  categoryLabel: string;
  /** Photo under public/, or null where none resolved — render a fallback. */
  image: string | null;
  /**
   * What it's derived from — the diet filter's input, and deliberately NOT
   * derivable from `category` (santan is filed under PRODUK_SUSU but is
   * coconut; saus tiram is under BUMBU_REMPAH but is oyster — db/schema.surql
   * spells this out). Carried on the catalog rather than fetched per query
   * because both consumers already hold it: the server pools a room's diet
   * against it (src/server/recipes.ts) and the browser needs it to warn a vegan
   * that a listed ingredient isn't one.
   */
  diet: DietClass;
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
  /** The original — the whole recipe, and where `steps` was read from. */
  url?: string;
  /** Who wrote it. Shown wherever `steps` is; see the note there. */
  author?: { name: string; url?: string };
  image?: string;
  /** The author's own words: "4 porsi", "35 pcs". Display only. */
  servings?: string;
  /**
   * How many people it feeds as written — the divisor for scaling `amounts`.
   * Absent when the author's text was not a headcount ("35 pcs" is a batch),
   * and then nothing is scaled. See db/schema.surql.
   */
  baseServings?: number;
  /**
   * How much of each catalog ingredient, for scaling to the room.
   * `qty: null` means the line said no amount, or said "secukupnya".
   */
  amounts?: RecipeAmount[];
  /**
   * The method, in order, in the author's own words.
   *
   * Reaches a member only at the reveal, and not because a component withholds
   * it: `settleOnDish` (src/server/cook.ts) builds the room's `CookDish` field
   * by field and this is not one of them, so the answer never rides on the
   * channel the room can read.
   *
   * Not ours. It is shown with `author` and `url` or it is not shown at all —
   * see docs/data.md. Empty when the source page had no readable method, which
   * is ordinary: the dish still reveals, and the link still stands.
   */
  steps?: string[];
  /**
   * Ingredient ids the recipe calls for *that are in our catalog*. A recipe
   * usually lists more lines than this (see `ingredientCount`), so the reveal
   * still links out to `url` for the lines we couldn't resolve — `steps` is
   * the author's method, not their whole page.
   */
  ingredients: string[];
  /**
   * How many ingredient lines the original has, `ingredients` resolved or not.
   *
   * The honest denominator, and the reason it is worth carrying: `ingredients`
   * is a SUBSET, so a card that lists it alone reads as the full shopping list
   * and is short by however many lines we couldn't name. Anything drawing that
   * list needs to be able to say "5 of 8" and point at `url` for the rest.
   * Absent on a row read without it — then say nothing rather than guess.
   */
  ingredientCount?: number;
};

/** One ingredient's amount. Mirrors `recipe.amounts[*]` in db/schema.surql. */
export type RecipeAmount = Amount & { ingredient: string };

/**
 * One member of a set, as much of it as a shelf may know before it's earned.
 *
 * THE PHOTO IS HERE AND THE TITLE IS NOT, and the split is deliberate. A locked
 * slot shows the dish blurred — enough to want it, not enough to name it — so
 * the photo has to reach the browser and the name must not. Leaving the title
 * out of the payload is the only thing that actually withholds it: a set rides
 * to the client whole, so "the component doesn't draw it" is no protection, for
 * the same reason CookDish above carries no title.
 *
 * The blur itself is cosmetic — it is a CSS filter over the real photo, and
 * anyone who opens devtools can lift it. That is the accepted trade: what is
 * protected here is the *name*, and a blurred photo of a dish nobody has named
 * is a tease rather than an answer. If a slot ever needs to be genuinely
 * unknowable, this is the field to stop sending — not the filter to make
 * heavier.
 */
export type SetMember = {
  /** Record-id part, e.g. `cookpad_9558600`. */
  id: string;
  image?: string;
};

/**
 * A collectible series of dishes (db/schema.surql, scripts/scraper/sets.ts).
 *
 * A LABEL, NOT A RULE. Nothing in a cook reads this: Myster picks from every
 * seeded recipe and has never heard of a set. It is the shelf's structure —
 * what turns nine unrelated trophies into "two away from finishing Nusantara".
 *
 * Its members carry a photo and an id, and nothing else — see SetMember. The
 * shelf shows what you *earned*, so a dish you haven't cooked stays nameless:
 * naming it would both spoil the card and dangle something you cannot go and
 * get, since Myster picks from your fridge and there is no way to chase one
 * dish on purpose.
 */
export type RecipeSet = {
  /** Record-id part, e.g. `nusantara`. */
  id: string;
  label: string;
  blurb: string;
  /** 5-7 of them, in curated order — the slot order the shelf draws. */
  recipes: SetMember[];
};

/**
 * How far along a set is, for one cook's shelf.
 *
 * `unlocked` is every `unlocked` edge they hold, which can name the same recipe
 * more than once — two groups can cook their way to the same dish, and one
 * group can cook it twice. So membership is counted over a set of ids, not a
 * count of edges: a set is finished when you have made each of its dishes, not
 * when you have made one of them six times.
 */
export function setProgress(
  set: RecipeSet,
  unlocked: UnlockedRecipe[],
): { have: string[]; total: number; done: boolean } {
  const mine = new Set(unlocked.map((entry) => entry.recipe.id));
  const have = set.recipes.filter((member) => mine.has(member.id)).map((member) => member.id);
  return { have, total: set.recipes.length, done: have.length === set.recipes.length };
}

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
 * This is the game. Myster matches a real recipe against the pooled fridges
 * and then tells the room only its *shopping list* — they cook it out of their
 * own heads and find out at the end what they were aiming at.
 *
 * So the title, the photo and the method are deliberately not here. A session
 * rides on `channel.data` (see the note at the top of this file), which every
 * member's browser can read in full — anything in this object is published to
 * the room whether the UI draws it or not, which makes "hide it in the
 * component" no protection at all. The same reasoning is why
 * `describeRoom` (src/server/myster.ts) is handed this and not a recipe: a
 * model that can see the answer will eventually give it away, so Myster is
 * built not to know it.
 *
 * `amounts` is here on purpose and is the one line of that rule worth being
 * explicit about, because it *is* a widening: how much narrows a guess further
 * than what does — a list with 200ml of santan and a stalk of lemongrass on it
 * is a shorter way to Opor than the bare names were. It buys the thing the
 * shopping list is for. "Get chicken" is not a shopping list; somebody standing
 * in a market needs to know whether that is one bird or three, and a room that
 * has to guess the quantity buys the wrong amount and finds out at the reveal.
 * The dish's *name* is still the secret, and that is still not here.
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
  /**
   * How much of each, so the shopping list can say what to actually buy.
   *
   * Carries every line the recipe has, not just the missing ones: the shopping
   * list is `ingredients` minus a pantry that changes as people submit, so
   * filtering here would have to be redone on every pantry write to stay
   * correct. Optional because a session written before this field existed has
   * none — the list falls back to bare names rather than breaking, which is
   * exactly what a room mid-cook when this shipped should see.
   */
  amounts?: RecipeAmount[];
  /**
   * The divisor for scaling `amounts` to the room — `recipe.baseServings`.
   *
   * Absent when the author's serving text wasn't a headcount ("35 pcs" is a
   * batch, not five people), and then nothing scales and the author's own
   * wording stands. A headcount is not a hint: it says nothing about the dish
   * that the list of ingredients hasn't already said louder.
   */
  baseServings?: number;
  /**
   * The author's method, in order — present only once the room is `cooking`.
   *
   * Attached on the way into that state rather than at `settleOnDish`
   * (src/server/cook.ts), because everything on this type is published to every
   * member's browser: a method sitting here through `waiting_ingredients` would
   * put the answer in devtools for the whole shopping trip, which is the phase
   * that is explicitly a guessing game.
   *
   * The *name* is still not here, and that is where the line now sits. A method
   * walks a room through the cooking without naming what they're cooking, so the
   * title, the photo and the link are still dropped here and looked up fresh at
   * the reveal — "what were we making?" is still the thing you find out last.
   *
   * Absent when the source page had no readable method (db/schema.surql), which
   * is ordinary: the room works it out between them, the way every room did
   * before this field existed.
   */
  steps?: string[];
};

/**
 * What one member can eat tonight — their half of the room's hard filter.
 *
 * TONIGHT'S ANSWER, NOT THEIR PROFILE. `user.prefs` (db/schema.surql) is where
 * a cook's standing preferences live and it is what pre-fills this, but the
 * copy that governs a cook is this one, restated per session. That is the whole
 * point of asking again: diets lapse and resume, and the person eating with you
 * tonight may be a guest whose allergy is not in anyone's profile. A reconfirm
 * that wrote through to `user.prefs` would make "vegan just for tonight"
 * inexpressible and quietly rewrite your account every time you helped a friend
 * cook.
 *
 * Skill and tools are deliberately absent: they are facts about a cook and a
 * kitchen, not about a meal, and nothing about them changes between Tuesday and
 * Wednesday. They come from `user.prefs` — see `pooledPrefs`.
 *
 * VISIBLE TO THE ROOM. A session rides on `channel.data`, which every member's
 * browser reads in full (see the note on CookDish — anything here is published
 * whether the UI draws it or not). That is the intended behaviour rather than a
 * leak: a room about to cook and eat one dish together is exactly who should
 * know that someone can't have peanuts, and the shopping list would half-say it
 * anyway. It does mean the picker has to tell people it's shared, which it
 * does, and it means this is the wrong place to put anything more medical than
 * an ingredient someone avoids.
 */
export type MemberConstraints = {
  diet: Diet;
  /** Allergies and hard dislikes, as ingredient ids. Excluded, never ranked. */
  avoid: string[];
};

/**
 * How a patungan divides.
 *
 *   equal   the bill splits evenly between whoever's in
 *   free    everyone names their own number — seikhlasnya
 */
export type PatunganSplit = "equal" | "free";

/**
 * One member buying part of the shopping list, and everyone else chipping in.
 *
 * Keyed by the buyer's uid on the session, exactly like `pantry` and
 * `constraints`, and it buys the same three things for free: opening a second
 * one replaces the first, a member leaving takes their trip to the market with
 * them (`syncCookOnMemberLeft`), and nobody's tab outlives their presence in the
 * room. The rule that keying implies — **one open patungan per member** — is not
 * much of a cost: you make one trip.
 *
 * IT IS A NAPKIN, NOT A BANK. Nothing is paid here and nothing settles: this
 * records who said they'd put in what, the way the back of a receipt does when
 * it goes round a table. It dies with the session, so the host clearing the
 * table forgets it — the right lifetime for "who owes Budi for the chicken", and
 * the wrong one for a debt. Wire this to money and that lifetime is the first
 * thing that has to change.
 *
 * VISIBLE TO THE ROOM, like everything else on a session (see CookDish): it
 * rides on `channel.data`, which every member's browser reads in full. That's
 * the intent — a bill going round a table is public by nature — but it means
 * this is the wrong place for anything nobody would say out loud.
 */
export type Patungan = {
  /**
   * When it was opened, ISO — and, with `by`, which patungan this *is*. A member
   * can call one off and open another within a single cook, and the first one's
   * bubble must not go on collecting for the second (`isBubbleLive`).
   */
  at: string;
  /**
   * The buyer, and the only person who can close it.
   *
   * ALWAYS A KEY OF `in`. `openPatungan` puts them there, `chipIn` refuses to
   * take them out, and `patunganShares` leans on it to place the rounding
   * remainder — see there.
   */
  by: string;
  /** What they're buying: a subset of `missingIngredients()`, never empty. */
  items: string[];
  split: PatunganSplit;
  /** What it costs, in whole rupiah. The buyer names it; nobody else can. */
  total: number;
  /**
   * Who's in — and the *keys* are the fact here, the way they are in `pantry`.
   *
   * The values are read only for `free`, where naming your own number is the
   * entire point. Someone in an `equal` split names nothing: what they owe is
   * the room's arithmetic, so their value is stored as 0 and never read. That
   * asymmetry is deliberate and it is why `patunganShares` exists — the split
   * type gets interpreted in exactly one function, and every caller asks that
   * function what a member owes rather than reading this map and guessing which
   * kind of number is in it.
   */
  in: Record<string, number>;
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
   * What each member can eat tonight: uid -> their constraints.
   *
   * Keyed by uid for the same reason `pantry` is, and it buys the same three
   * things for free: re-submitting replaces rather than appends, a member
   * leaving takes their allergy out of the pool with them
   * (`syncCookOnMemberLeft`), and nobody's constraint outlives their presence
   * in the room.
   *
   * Written by the same request that writes `pantry` — one member, one token,
   * their own two facts (`submitPantry`, src/server/cook.ts). Which is why this
   * is not read from everyone's `user.prefs` instead: the driver's token would
   * have to read four other people's profiles, and the answer still wouldn't be
   * tonight's.
   *
   * Optional because a session written before this field existed has none, and
   * a room mid-cook when it shipped should not break. Absent reads as "nobody
   * has said" — permissive, like DEFAULT_PREFS.
   */
  constraints?: Record<string, MemberConstraints>;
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
   * copy exists so Myster can talk about the dish once it's fair game.
   */
  reveal?: CookRecipe;
  /**
   * Ingredient ids from `missingIngredients()` someone has ticked off as
   * bought. The gate for leaving `waiting_ingredients`.
   */
  got: string[];
  /**
   * Open patungans: buyer's uid -> the bill they're carrying.
   *
   * The money half of the shopping list, and deliberately no part of the state
   * machine — nothing here is a gate, and a room with an unpaid bill cooks and
   * eats exactly like one without. `got` says who has the food; this says who
   * owes for it, and the two never consult each other.
   *
   * Optional for the same reason `constraints` is: a session written before this
   * field existed has none, and a room mid-cook when it shipped must not break.
   * Absent reads as "nobody's put a bill up".
   */
  patungan?: Record<string, Patungan>;
  /** When the room left `idle`. */
  startedAt?: string;
  /** When it reached `finished`. */
  finishedAt?: string;
};

export const IDLE_SESSION: CookSession = {
  state: "idle",
  pantry: {},
  got: [],
  constraints: {},
  patungan: {},
};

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
    // `avoid: []` is the COMMON case here, not an edge one — most people have
    // no allergies — so this nesting is where the null quirk above actually
    // bites in practice. Reaching one level further in is the whole fix.
    constraints: Object.fromEntries(
      Object.entries(raw.constraints ?? {}).map(([uid, member]) => [
        uid,
        { diet: member?.diet ?? DEFAULT_PREFS.diet, avoid: member?.avoid ?? [] },
      ]),
    ),
    got: raw.got ?? [],
    // `items` is the array that bites here. `in` is an object and survives, but
    // it is normalised alongside so that one read of a patungan is enough to
    // trust all of it.
    patungan: Object.fromEntries(
      Object.entries(raw.patungan ?? {}).map(([uid, bill]) => [
        uid,
        { ...bill, items: bill.items ?? [], in: bill.in ?? {} },
      ]),
    ),
    ...(raw.dish ? { dish: { ...raw.dish, ingredients: raw.dish.ingredients ?? [] } } : {}),
    ...(raw.reveal ? { reveal: { ...raw.reveal, ingredients: raw.reveal.ingredients ?? [] } } : {}),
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

/**
 * The room, as a single cook — what Myster is allowed to pick for.
 *
 * The pooled pantry answers "what could this room make"; this answers "what may
 * it be handed", and the two are not the same question. A room eats one dish,
 * so a constraint held by any one member is a constraint on the room, and the
 * result is a `Prefs` precisely so it can go straight to `reject`
 * (src/lib/search.ts) — the room is filtered by the same code as a person,
 * which is the convergence the note at the top of src/server/search.ts asks
 * for. Without this the cook flow filtered on nothing at all, and a vegan could
 * be handed rendang.
 *
 * Each field pools the way its own meaning demands, and the four differ:
 *
 *   • `avoid` — UNION. Somebody's allergy is the room's allergy. There is no
 *     argument on this one and it is the reason the function exists.
 *   • `diet`  — STRICTEST (`strictestDiet`). One vegan means a vegan dish,
 *     because there is one dish. A member who would rather not impose says so
 *     by answering `bebas` for tonight — that's what a per-cook reconfirm is
 *     for, and why it doesn't touch their profile.
 *   • `skillLevel` — MAX, the room's *best* cook, not its worst. They are stood
 *     in one kitchen doing this together, so the ceiling is whoever can lead;
 *     MIN would tell four friends with a chef among them to make telur dadar.
 *     It is also the permissive direction, which is what DEFAULT_PREFS argues
 *     for everywhere else. (If a room ever means "everyone cooks their own at
 *     home", this is the line that changes.)
 *   • `tools` — UNION, but only once EVERY member has declared; one silence and
 *     the whole thing reverts to null. Union is right for a shared kitchen —
 *     between us, is there an oven — and the null rule is `Prefs.tools`'s own
 *     distinction lifted to a room: [] is "we own none", null is "we haven't
 *     said", and one undeclared member means the room genuinely hasn't said.
 *     Getting that backwards would delete every steamed dish from a room
 *     containing one new account.
 *
 *   • `region` — PLURALITY, and a tie is nowhere (`pooledRegion`). This is what
 *     tells the cook which glut is "nearby", so it has to be one place or none.
 *
 *
 * Standing prefs arrive through `profiles` rather than off the session because
 * skill and tools aren't things a member restates per meal (see
 * MemberConstraints). CALLERS MUST PASS ONE ENTRY PER JOINED MEMBER — that is
 * the contract, and the tools rule above is what depends on it: this cannot
 * tell "nobody in the room declared tools" from "you only gave me the members
 * who happened to have submitted a fridge", so a short map reads as a smaller,
 * more-declared room and re-enables a filter that should have been off.
 * `userPrefs` (src/server/prefs.ts) returns defaults rather than undefined
 * precisely so mapping over the joined ids always satisfies this.
 *
 * An empty map is the honest exception: a room nobody has profiles for gets
 * DEFAULT_PREFS and filters on nothing, which is exactly today's behaviour.
 */
/**
 * Where the room is, for the purpose of "what is going to waste near you".
 *
 * Region has neither a strictest nor a union to borrow from the rules above. It
 * is a fact about where people are standing, and the only two honest answers
 * are "there" and "nowhere in particular": a room split evenly is not in either
 * region, and picking one half's glut for everyone would invent a nearby that
 * nobody has. So a tie returns undefined, the surplus term drops out, and the
 * cook ranks on the pooled pantry alone — which is what every cook did before
 * the surplus reached this path at all. A silence degrades to the same place.
 *
 * Members who haven't set a region abstain rather than block: one fresh account
 * should not cost four Jakartans their kubis.
 */
function pooledRegion(regions: (string | undefined)[]): string | undefined {
  const votes = new Map<string, number>();
  for (const region of regions) {
    if (region) votes.set(region, (votes.get(region) ?? 0) + 1);
  }

  let winner: string | undefined;
  let top = 0;
  let tied = false;
  for (const [region, count] of votes) {
    if (count > top) {
      winner = region;
      top = count;
      tied = false;
    } else if (count === top) {
      tied = true;
    }
  }
  return tied ? undefined : winner;
}

export function pooledPrefs(
  session: CookSession,
  profiles: Record<string, Pick<Prefs, "skillLevel" | "tools" | "region">> = {},
): Prefs {
  const members = Object.values(session.constraints ?? {});
  const skills = Object.values(profiles).map((profile) => profile.skillLevel);
  const declared = Object.values(profiles).map((profile) => profile.tools);

  return {
    diet: strictestDiet(members.map((member) => member.diet)),
    avoid: [...new Set(members.flatMap((member) => member.avoid))],
    skillLevel: skills.length > 0 ? Math.max(...skills) : DEFAULT_PREFS.skillLevel,
    tools:
      declared.length > 0 && declared.every((tools) => tools !== null)
        ? [...new Set(declared.flat() as string[])]
        : DEFAULT_PREFS.tools,
    region: pooledRegion(Object.values(profiles).map((profile) => profile.region)),
  };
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
// patungan — the money half of the shopping list
// ---------------------------------------------------------------------------
// The checklist tracks the food; this tracks what it cost. They are independent
// on purpose: opening a patungan for the chicken doesn't tick the chicken off,
// and ticking it off doesn't close the patungan. You can pay for something
// before anyone fetches it, and you usually fetch it before anyone pays.

/** Every open bill in the room, oldest first — a stable order to draw in. */
export function openPatungans(session: CookSession): Patungan[] {
  return Object.values(session.patungan ?? {}).sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Items already spoken for, and by whom: ingredient id -> the buyer's uid.
 *
 * **One item, one buyer.** Two people cannot each be owed for the same chicken,
 * so `openPatungan` refuses an item somebody else has taken and the dialog greys
 * it out — both read this, so they cannot disagree about what's free.
 *
 * `exceptBy` is the buyer whose own claims don't count as a conflict, because
 * opening a patungan replaces theirs rather than adding to it.
 */
export function claimedItems(session: CookSession, exceptBy?: string): Map<string, string> {
  const claims = new Map<string, string>();
  for (const bill of openPatungans(session)) {
    if (bill.by === exceptBy) continue;
    for (const id of bill.items) claims.set(id, bill.by);
  }
  return claims;
}

/**
 * What each member in a patungan owes — the one place `split` means anything.
 *
 * `free` is already the answer: they each named their own number, and the sum is
 * whatever it is.
 *
 * `equal` has to divide, and rupiah has no sub-unit worth typing, so the
 * division is integer and there is a remainder to put somewhere. It goes on the
 * buyer. They're the one holding the receipt, and every other rule for placing
 * it — lowest uid, first to join — picks a friend to overpay by three rupiah for
 * a reason nobody at the table could explain.
 *
 * Written as "everyone else pays the floor, the buyer pays the rest" rather than
 * as floor-plus-scattered-remainder because that makes the shares sum to `total`
 * *by construction* instead of by an argument about rounding — which is the
 * property that actually matters, since these numbers are what the room reads
 * back to each other. It is also why `by` must be a key of `in`: take the buyer
 * out and the remainder lands on nobody and the column stops adding up.
 */
export function patunganShares(bill: Patungan): Record<string, number> {
  if (bill.split === "free") return { ...bill.in };

  const uids = Object.keys(bill.in);
  if (uids.length === 0) return {};
  const each = Math.floor(bill.total / uids.length);
  return Object.fromEntries(
    uids.map((uid) => [uid, uid === bill.by ? bill.total - each * (uids.length - 1) : each]),
  );
}

/**
 * How much of `total` the people in it have accounted for.
 *
 * Only ever interesting for `free`, where it can fall short of the total (or
 * overshoot it — friends round up). An `equal` split always returns `total`
 * exactly, by the construction above, which is the honest asymmetry between the
 * two: equal always balances, so only free has a gap to show.
 */
export function patunganCovered(bill: Patungan): number {
  return Object.values(patunganShares(bill)).reduce((sum, amount) => sum + amount, 0);
}

/**
 * Rupiah, as Indonesia writes it: `Rp 60.000`. Dots for thousands and no
 * decimals — sen has not been worth typing since the 1960s, which is the same
 * reason every amount in a patungan is a whole number.
 *
 * Grouped by hand rather than through `Intl`, which sounds like the tidier
 * answer and isn't: a runtime built with trimmed ICU silently falls back to
 * en-US and prints `Rp 60,000` — the same string, quietly wrong, on the server
 * only. This says the same thing everywhere.
 *
 * Here rather than in a component because both halves need it: the browser draws
 * the bubble, and the server writes the `text` fallback that every other reader
 * sees (see CustomMessageData in src/types/stream.d.ts).
 */
export function formatRupiah(amount: number): string {
  return `Rp ${amount.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

/**
 * The other direction: what someone typed into a rupiah field, as digits.
 *
 * Leading zeros go, and that isn't fussiness — a field pre-filled with `0` is the
 * common case here (a buyer who hasn't named their own number yet), so typing
 * `25000` into one lands as `025000`: the right amount, written the way nobody
 * writes it. Nine digits max, so a leaned-on key can't build a total the server
 * would only reject afterwards.
 */
export function rupiahDigits(typed: string): string {
  return typed
    .replace(/\D/g, "")
    .replace(/^0+(?=\d)/, "")
    .slice(0, 9);
}

// ---------------------------------------------------------------------------
// rich bubbles
// ---------------------------------------------------------------------------
// The room's controls live in Myster's messages rather than in app chrome: the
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
  | { kind: "reveal"; run: string; dish: CookRecipe }
  /**
   * "Budi's buying the chicken — who's in?"
   *
   * Two things make this the odd one out, and both are the point.
   *
   * It has no `run` and no moment: a bill is not a step of the cook, and it has
   * to keep working after the room has moved on (`isBubbleLive`).
   *
   * And it carries data, like `reveal` and for the same reason — a closed bill
   * is gone from the session, but the timeline is history and "Budi got the
   * chicken, sixty thousand, split four ways" is a fact about that evening. What
   * it snapshots is exactly the half of a patungan that CANNOT CHANGE: `items`,
   * `split` and `total` are written once and never updated in place, because
   * changing any of them means opening a new bill with a new `at` — and a new
   * bubble. Only `in` moves, and that is read live off the session, so the two
   * copies have no way to drift apart.
   */
  | {
      kind: "patungan";
      by: string;
      at: string;
      items: string[];
      split: PatunganSplit;
      total: number;
    };

// Every bubble but one names a moment in the room and retires when the room
// leaves it. `patungan` has none — see `isBubbleLive` — and leaving it out of
// the map rather than giving it a filler state makes that the type checker's
// problem instead of a `!==` some later caller can forget, the same way
// COOK_BADGE_LABEL omits `idle`.
const BUBBLE_MOMENT: Record<Exclude<RichBubble["kind"], "patungan">, CookState> = {
  pantry: "waiting_inputs",
  shopping: "waiting_ingredients",
  cooking: "cooking",
  reveal: "finished",
};

/**
 * Whether a bubble is still the room's current business, or a fossil.
 *
 * A spent bubble isn't hidden — it's the record of what happened, and the
 * timeline is the whole UI here. It just stops being interactive.
 *
 * For the four bubbles that are steps, both halves matter. `run` (the session's
 * `startedAt`) pins the bubble to one cook, so last Tuesday's checklist doesn't
 * come back to life when the group starts a new one. The state check retires it
 * *within* a cook, so the pantry bubble stops soliciting fridges the moment the
 * room moves on to shopping.
 *
 * A patungan is neither, and that is the whole reason it gets its own line. It
 * has to outlive the step it was opened in: the room stops shopping, cooks,
 * eats — and the money is owed across all of it, so a state check would retire
 * the bill at exactly the moment people actually settle up. So it is live while
 * it is still *open*, which is a fact about the bill and not about the room, and
 * `run` never comes into it — nothing is lost by that, because a new cook
 * rebuilds `patungan` empty (`startInputs`) and no bill can survive one. `at`
 * and not `by` alone: a member may call one off and open another within a cook,
 * and the first one's bubble must not go on collecting for the second.
 */
export function isBubbleLive(session: CookSession, bubble: RichBubble): boolean {
  if (bubble.kind === "patungan") return session.patungan?.[bubble.by]?.at === bubble.at;

  return (
    session.startedAt !== undefined &&
    session.startedAt === bubble.run &&
    session.state === BUBBLE_MOMENT[bubble.kind]
  );
}
