// Reads of the reference data seeded by scripts/seed.ts — the ingredient
// catalog, and the "what can we cook from this?" match that drives a cooking
// session out of `waiting_inputs` (see ./cook.ts).
//
// Every query here runs as the requesting user through withDb, like the rest of
// the app: `ingredient` and `recipe` are `FOR select WHERE $auth.id != NONE`
// (db/schema.surql), so a signed-in token is enough and the server never needs
// standing credentials.
import { RecordId, type Surreal } from "surrealdb";
import type { CatalogIngredient, CookRecipe, UnlockedRecipe } from "@/lib/cook";
import { reject, type Prefs, type Rejection, type SearchIngredient } from "@/lib/search";
import { withDb } from "./db";

type IngredientRow = {
  id: RecordId;
  name: string;
  aliases: string[];
  category: string;
  category_label: string;
  diet: CatalogIngredient["diet"];
};

type ToolRow = {
  id: RecordId;
  name: string;
  description: string;
  why_required: string;
};

/** The tool table's user-facing shape — the vocabulary of `prefs.tools`. */
export type CatalogTool = {
  id: string;
  name: string;
  description: string;
  /** Why owning this is a real constraint (db/schema.surql). */
  whyRequired: string;
};

type AmountRow = {
  ingredient: RecordId;
  qty?: number;
  qty_max?: number;
  unit?: string;
  to_taste?: boolean;
};

type RecipeRow = {
  id: RecordId;
  title: string;
  url?: string;
  image?: string;
  servings?: string;
  base_servings?: number;
  amounts?: AmountRow[];
  ingredients: RecordId[];
  // Only `reject` reads these two, and they stay out of CookRecipe on purpose:
  // a CookRecipe ends up in `session.reveal` on the channel, and the room has
  // no use for the dish's difficulty rating.
  difficulty?: number;
  tools: RecordId[];
};

const rid = (record: RecordId): string => String(record.id);

// ---------------------------------------------------------------------------
// the ingredient catalog
// ---------------------------------------------------------------------------
// Held for the life of the process. Two things make that safe, and both are
// worth stating because neither is obvious:
//
//   • It cannot go stale under a user. `ingredient` is create/update/delete
//     NONE at runtime, so the only writer is scripts/seed.ts — a deploy-time
//     job. (Re-seeding against a running server won't be seen until it
//     restarts; that is the accepted trade, not an oversight.)
//   • One user's read is every user's read. The table's select permission is
//     `WHERE $auth.id != NONE` — a flat "any signed-in user", with no
//     row-level filter and no owner-scoped fields. So the 84 rows the first
//     caller's token fetches are byte-for-byte the rows any other caller would
//     have got. If that permission ever grows a `$auth`-dependent clause, this
//     cache has to go.
let catalog: Promise<CatalogIngredient[]> | null = null;

export function ingredientCatalog(token: string): Promise<CatalogIngredient[]> {
  // A failed load must not be cached, or one blip poisons the process.
  catalog ??= loadCatalog(token).catch((err) => {
    catalog = null;
    throw err;
  });
  return catalog;
}

async function loadCatalog(token: string): Promise<CatalogIngredient[]> {
  return withDb(async (db) => {
    const [rows] = await db.query<[IngredientRow[]]>(
      "SELECT id, name, aliases, category, category_label, diet FROM ingredient ORDER BY name",
    );
    return (rows ?? []).map((row) => ({
      id: rid(row.id),
      name: row.name,
      aliases: row.aliases ?? [],
      category: row.category,
      categoryLabel: row.category_label,
      diet: row.diet,
    }));
  }, token);
}

/** Drops anything that isn't a real ingredient id, and dedupes. */
export async function validIngredientIds(token: string, ids: string[]): Promise<string[]> {
  const known = new Set((await ingredientCatalog(token)).map((item) => item.id));
  return [...new Set(ids)].filter((id) => known.has(id));
}

/** id -> display name, for naming ids the session stores bare. */
export async function ingredientNames(token: string): Promise<Map<string, string>> {
  return new Map((await ingredientCatalog(token)).map((item) => [item.id, item.name]));
}

/**
 * id -> what it's derived from, in the shape `reject` (src/lib/search.ts) wants.
 *
 * Built off the cached catalog rather than queried, so the diet filter costs a
 * group's cook nothing. Every ingredient is classified — `diet` is mandatory
 * with no default in db/schema.surql — which matters because `reject` fails
 * CLOSED on an ingredient it cannot find here: an unclassifiable ingredient is
 * rejected from a vegan's dish rather than waved through.
 */
export async function ingredientDiets(token: string): Promise<Map<string, SearchIngredient>> {
  const catalog = await ingredientCatalog(token);
  return new Map(catalog.map((item) => [item.id, { id: item.id, diet: item.diet }]));
}

// ---------------------------------------------------------------------------
// the tool catalog
// ---------------------------------------------------------------------------
// Five rows, cached for the same two reasons the ingredient catalog is (see
// above): read-only at runtime, and identical for every user.

let tools: Promise<CatalogTool[]> | null = null;

export function toolCatalog(token: string): Promise<CatalogTool[]> {
  tools ??= loadTools(token).catch((err) => {
    tools = null;
    throw err;
  });
  return tools;
}

async function loadTools(token: string): Promise<CatalogTool[]> {
  return withDb(async (db) => {
    const [rows] = await db.query<[ToolRow[]]>(
      "SELECT id, name, description, why_required FROM tool ORDER BY name",
    );
    return (rows ?? []).map((row) => ({
      id: rid(row.id),
      name: row.name,
      description: row.description,
      whyRequired: row.why_required,
    }));
  }, token);
}

/** Drops anything that isn't a real tool id, and dedupes. */
export async function validToolIds(token: string, ids: string[]): Promise<string[]> {
  const known = new Set((await toolCatalog(token)).map((item) => item.id));
  return [...new Set(ids)].filter((id) => known.has(id));
}

// ---------------------------------------------------------------------------
// matching
// ---------------------------------------------------------------------------

export type RecipeMatch = {
  recipe: CookRecipe;
  /** Of the dish's ingredients, the ones the group already has. */
  covered: string[];
  /** The ones they'd have to go buy. */
  missing: string[];
};

const RECIPE_FIELDS =
  "id, title, url, image, servings, base_servings, amounts, ingredients, difficulty, tools";

export type MatchResult = {
  matches: RecipeMatch[];
  /**
   * Why the rest were dropped — and the difference between "your fridge is too
   * empty" and "nothing here works for everyone", which are opposite advice.
   * Same shape and same reason as SearchResult.rejected (src/lib/search.ts).
   */
  rejected: Record<Rejection, number>;
};

/**
 * The dishes a pantry can most nearly make and the room is actually allowed to
 * eat, best first.
 *
 * `WHERE ingredients CONTAINSANY $have` is the query db/schema.surql builds the
 * `recipe_ingredients` index for, and it narrows the candidates. The *ranking*
 * happens here in JS rather than in SurrealQL: it is set arithmetic against the
 * pantry, so it would need array::intersect + an ORDER BY over a computed
 * alias, and the result set is already bounded to "recipes sharing at least one
 * ingredient with this fridge" — a few hundred small rows at this catalog's
 * size. Worth moving into the query if the recipe table ever grows by an order
 * of magnitude.
 *
 * `prefs` is the room, pooled (`pooledPrefs`, src/lib/cook.ts), and it FILTERS
 * rather than ranks — via `reject`, the same function the browse search uses.
 * This is the convergence the note at the top of ./search.ts asks for, and
 * until it existed this function had no idea who it was cooking for: a group
 * with a vegan in it could be handed rendang, and one with a peanut allergy
 * could be handed gado-gado. Defaulting to DEFAULT_PREFS keeps it honest for
 * callers with nothing to say — permissive, filtering nothing.
 *
 * The filter runs BEFORE the ranking, which is the whole point: a dish someone
 * cannot eat is not a low-scoring match, it is not a match.
 */
export async function matchRecipes(
  token: string,
  have: string[],
  limit = 3,
  prefs?: Prefs,
): Promise<MatchResult> {
  const rejected: Record<Rejection, number> = {
    too_hard: 0,
    diet: 0,
    avoided: 0,
    missing_tool: 0,
    no_overlap: 0,
  };
  if (have.length === 0) return { matches: [], rejected };

  const [rows, ingredients] = await Promise.all([
    withDb(async (db) => {
      const [found] = await db.query<[RecipeRow[]]>(
        `SELECT ${RECIPE_FIELDS} FROM recipe WHERE ingredients CONTAINSANY $have`,
        { have: have.map((id) => new RecordId("ingredient", id)) },
      );
      return found ?? [];
    }, token),
    ingredientDiets(token),
  ]);

  const pantry = new Set(have);
  const matches: RecipeMatch[] = [];
  for (const row of rows) {
    if (prefs) {
      const why = reject(
        {
          id: rid(row.id),
          title: row.title,
          // NONE -> null: unknown difficulty, which `reject` treats as "cannot
          // judge", never as "easy".
          difficulty: row.difficulty ?? null,
          ingredients: (row.ingredients ?? []).map(rid),
          tools: (row.tools ?? []).map(rid),
        },
        ingredients,
        prefs,
      );
      if (why) {
        rejected[why]++;
        continue;
      }
    }
    matches.push(score(toCookRecipe(row), pantry));
  }

  return {
    matches: matches
      // Coverage first — "how little would we have to go buy" is the question
      // the room is actually asking — then absolute overlap, so a 4-of-4 beats
      // a 2-of-2. Title only to keep the order stable across identical scores.
      .sort(
        (a, b) =>
          coverage(b) - coverage(a) ||
          b.covered.length - a.covered.length ||
          a.recipe.title.localeCompare(b.recipe.title),
      )
      .slice(0, limit),
    rejected,
  };
}

/** One dish by id — the host swapping to something else in the list. */
export async function findRecipe(token: string, id: string): Promise<CookRecipe | null> {
  const row = await withDb(async (db) => {
    const [rows] = await db.query<[RecipeRow[]]>(`SELECT ${RECIPE_FIELDS} FROM $id`, {
      id: new RecordId("recipe", id),
    });
    return rows?.[0];
  }, token);
  return row ? toCookRecipe(row) : null;
}

function toCookRecipe(row: RecipeRow): CookRecipe {
  return {
    id: rid(row.id),
    title: row.title,
    url: row.url,
    image: row.image,
    servings: row.servings,
    baseServings: row.base_servings,
    // snake_case in the database, camelCase across the wire — and NONE comes
    // back undefined, while the scaler wants an explicit null for "no amount
    // stated", which it must not confuse with a zero.
    amounts: (row.amounts ?? []).map((amount) => ({
      ingredient: rid(amount.ingredient),
      qty: amount.qty ?? null,
      qtyMax: amount.qty_max ?? null,
      unit: amount.unit ?? null,
      toTaste: amount.to_taste ?? false,
    })),
    ingredients: (row.ingredients ?? []).map(rid),
  };
}

// ---------------------------------------------------------------------------
// the shelf — `unlocked` edges
// ---------------------------------------------------------------------------
// The only writes in this file, and the only user-owned data it touches. Both
// run as the caller like everything else here, which is not merely consistent:
// the `unlocked` permissions are written in terms of `$auth.id` (see
// db/schema.surql), so the requesting user's own token is exactly what makes
// them evaluate to true — and what makes them impossible to get around.

type UnlockedRow = {
  at: Date;
  group_name: string;
  /** The recipe itself, not a link: the query FETCHes it. */
  out: RecipeRow;
};

/**
 * Put a dish on the caller's shelf. Idempotent.
 *
 * Idempotence is a requirement rather than a nicety. Every member of the room
 * claims for themselves the moment their browser sees the reveal (that's the
 * design — the note in db/schema.surql says why it can't be one write for
 * everyone), React fires that effect twice on its own, and a reconnecting
 * socket can bring the reveal round again. So the ordinary case here is a
 * re-claim, and it has to be free and silent.
 */
export async function unlockRecipe(
  token: string,
  recipeId: string,
  group: { id: string; name: string },
): Promise<void> {
  const recipe = new RecordId("recipe", recipeId);

  await withDb(async (db) => {
    if (await onShelf(db, recipe)) return;

    try {
      // `LET` rather than RELATE-ing straight from `$auth.id`: RELATE wants a
      // record on each side and will not parse a field path there
      // ("Unexpected token `.`, expected a relation arrow"). Binding it first
      // keeps the query saying what it means — you may only unlock yourself —
      // which the table's `in = $auth.id` then enforces regardless.
      const [, created] = await db.query<[unknown, unknown[]]>(
        `LET $me = $auth.id;
         RELATE $me->unlocked->$recipe SET group_id = $groupId, group_name = $groupName;`,
        { recipe, groupId: group.id, groupName: group.name },
      );
      // A permission denial is a SILENT NO-OP in SurrealDB — an empty result
      // with status OK, not a raise (db/schema.surql says so, and says why it
      // matters). Nothing should be able to trip it here, since the caller has
      // already proved membership and the RELATE names `$auth.id` — but a write
      // that quietly evaporated must never be reported to the room as a trophy.
      if (!created?.length) {
        throw new Error(`RELATE unlocked wrote nothing for recipe:${recipeId}`);
      }
    } catch (error) {
      // We lost a race with our own second claim: the two effects both saw an
      // empty shelf above, and `unlocked_user_recipe` (UNIQUE) let exactly one
      // of them through. The index doing its job is the success case, so if the
      // row is there now, this claim got what it came for.
      if (await onShelf(db, recipe)) return;
      throw error;
    }
  }, token);
}

async function onShelf(db: Surreal, recipe: RecordId): Promise<boolean> {
  const [rows] = await db.query<[{ id: RecordId }[]]>(
    "SELECT id FROM unlocked WHERE in = $auth.id AND out = $recipe LIMIT 1",
    { recipe },
  );
  return (rows?.length ?? 0) > 0;
}

/** Everything the caller has cooked their way to, newest first. */
export async function unlockedRecipes(token: string): Promise<UnlockedRecipe[]> {
  return withDb(async (db) => {
    // `in = $auth.id` is the permission's job, not this WHERE clause's — but
    // stating it keeps the query honest about what it means to return, and lets
    // the index do the work instead of a filtered scan.
    const [rows] = await db.query<[UnlockedRow[]]>(
      "SELECT at, group_name, out FROM unlocked WHERE in = $auth.id ORDER BY at DESC FETCH out",
    );
    return (rows ?? []).map((row) => ({
      recipe: toCookRecipe(row.out),
      unlockedAt: row.at.toISOString(),
      groupName: row.group_name,
    }));
  }, token);
}

export function score(recipe: CookRecipe, pantry: Set<string>): RecipeMatch {
  return {
    recipe,
    covered: recipe.ingredients.filter((id) => pantry.has(id)),
    missing: recipe.ingredients.filter((id) => !pantry.has(id)),
  };
}

// Over the ingredients we actually resolved, not the source's line count.
//
// `recipe.ingredient_count` looks like the natural denominator and is not one:
// it counts *lines* in the original, while `ingredients` holds catalog
// ingredients, and one line ("bawang merah dan bawang putih") can yield two. In
// the seeded data matched_count/ingredient_count runs as high as 2.33, so it is
// not a fraction and cannot rank anything. What it does mean is that a dish may
// call for things outside our catalog entirely — which is why the checklist is
// never the last word and the card always links out to `url`.
function coverage(match: RecipeMatch): number {
  const total = match.recipe.ingredients.length;
  return total === 0 ? 0 : match.covered.length / total;
}
