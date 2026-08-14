// Recipe search — loads the rows, hands them to the pure ranker in
// src/lib/search.ts.
//
// Distinct from ./recipes.ts `matchRecipes`, which answers a narrower question
// for the cooking session ("what can this pooled pantry make right now?").
// This one is the browse/discovery search: it weighs regional surplus, and it
// filters on who the cook is. The two overlap on pantry coverage and should
// probably converge once both have settled — see docs/data.md.
//
// Every query runs as the requesting user through withDb, like the rest of the
// app: `ingredient`, `recipe`, `skill`, `tool` and `surplus` are all
// `FOR select WHERE $auth.id != NONE` (db/schema.surql), so a signed-in token
// is enough and the server holds no standing credentials.
import { Elysia, t } from "elysia";
import { RecordId } from "surrealdb";
import {
  searchRecipes,
  type Prefs,
  type Ranked,
  type SearchIngredient,
  type SearchRecipe,
  type SurplusRow,
} from "@gh7/core/search";
import { withDb } from "./db";
import { currentUser } from "./group-channel";
import { userPrefs } from "./prefs";
import { validIngredientIds } from "./recipes";

type IngredientRow = { id: RecordId; diet: SearchIngredient["diet"] };

type RecipeRow = {
  id: RecordId;
  title: string;
  difficulty?: number;
  ingredients: RecordId[];
  tools: RecordId[];
};

type SurplusDbRow = {
  ingredient: RecordId;
  price_idr_per_kg: number;
  shelf_life_days?: number;
};

const rid = (record: RecordId): string => String(record.id);

/**
 * A region's surplus. Empty (not an error) for an unknown region.
 *
 * `surplus` is a view over `listing` (db/schema.surql), so this reads whatever
 * the region's vendors are holding right now rather than a seeded snapshot.
 * Shelf life is traversed from the ingredient rather than selected off the row:
 * it is a fact about cabbage, not about this region's cabbage, and keeping it
 * off the view is what keeps the view to one row per (region, ingredient).
 */
export async function regionSurplus(token: string, region: string): Promise<SurplusRow[]> {
  const rows = await withDb(async (db) => {
    const [found] = await db.query<[SurplusDbRow[]]>(
      `SELECT ingredient, price_idr_per_kg, ingredient.shelf_life_days AS shelf_life_days
       FROM surplus WHERE region = $region`,
      { region },
    );
    return found ?? [];
  }, token);

  return rows.map((row) => ({
    ingredient: rid(row.ingredient),
    priceIdrPerKg: row.price_idr_per_kg,
    // NONE comes back undefined; the ranker wants an explicit null.
    shelfLifeDays: row.shelf_life_days ?? null,
  }));
}

export type SearchOptions = {
  /** Ingredient ids already in the kitchen. */
  pantry?: string[];
  /** Overrides the user's stored preferences — for "what if" UI controls. */
  prefs?: Partial<Prefs>;
  limit?: number;
};

/**
 * Dishes worth cooking for this user, best first.
 *
 * Candidates are narrowed in the query to recipes touching the surplus or the
 * pantry (the `recipe_ingredients` index), then filtered and ranked in JS.
 * The ranking is set arithmetic over a handful of small rows, so pushing it
 * into SurrealQL would buy nothing today — revisit if `recipe` grows by an
 * order of magnitude.
 */
export async function search(token: string, options: SearchOptions = {}) {
  const stored = await userPrefs(token);
  const prefs: Prefs = { ...stored, ...options.prefs };
  const pantry = options.pantry ?? [];

  const surplus = prefs.region ? await regionSurplus(token, prefs.region) : [];

  // A recipe touching neither the glut nor the kitchen cannot rank, so there
  // is no point loading it.
  const relevant = [...new Set([...surplus.map((s) => s.ingredient), ...pantry])];
  if (relevant.length === 0) {
    return { ranked: [] as Ranked[], rejected: null, prefs, surplus };
  }

  const { recipes, ingredients } = await withDb(async (db) => {
    const [recipeRows] = await db.query<[RecipeRow[]]>(
      "SELECT id, title, difficulty, ingredients, tools FROM recipe WHERE ingredients CONTAINSANY $have",
      { have: relevant.map((id) => new RecordId("ingredient", id)) },
    );
    // Diet is a hard filter, so every ingredient of every candidate must be
    // classifiable — including ones outside the surplus and the pantry.
    // Loading the whole catalog (84 rows) beats a second round trip per dish.
    const [ingredientRows] = await db.query<[IngredientRow[]]>("SELECT id, diet FROM ingredient");
    return { recipes: recipeRows ?? [], ingredients: ingredientRows ?? [] };
  }, token);

  const result = searchRecipes({
    recipes: recipes.map(
      (row): SearchRecipe => ({
        id: rid(row.id),
        title: row.title,
        // NONE -> null: unknown difficulty, which the ranker treats as
        // "cannot judge", not "easy".
        difficulty: row.difficulty ?? null,
        ingredients: (row.ingredients ?? []).map(rid),
        tools: (row.tools ?? []).map(rid),
      }),
    ),
    ingredients: new Map(
      ingredients.map((row) => [rid(row.id), { id: rid(row.id), diet: row.diet }]),
    ),
    prefs,
    surplus,
    pantry,
    limit: options.limit,
  });

  return { ...result, prefs, surplus };
}

// ---------------------------------------------------------------------------
// the route
// ---------------------------------------------------------------------------

const MAX_LIMIT = 50;

const searchQuery = t.Object({
  /** Ingredient ids already in the kitchen, comma-separated. */
  pantry: t.Optional(t.String({ maxLength: 1024 })),
  limit: t.Optional(t.Number({ minimum: 1, maximum: MAX_LIMIT })),
});

/**
 * Browse/discovery search — the one ranking that weighs the region's glut.
 *
 * `prefs` deliberately stays off the wire. `SearchOptions` takes overrides for
 * the "what if" controls a browse screen would want, but no screen asks yet,
 * and a query-string shape guessed ahead of the UI would be a contract nobody
 * checked. The stored preferences govern until something needs to argue.
 */
export const searchRoutes = new Elysia().get(
  "/search",
  async ({ cookie, query }) => {
    const { token } = await currentUser(cookie);
    // Ids the catalog doesn't know are dropped rather than refused: this is a
    // browse screen, and a stale link should still come back with dishes.
    const pantry = await validIngredientIds(
      token,
      (query.pantry ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    );
    return search(token, { pantry, limit: query.limit });
  },
  { query: searchQuery },
);
