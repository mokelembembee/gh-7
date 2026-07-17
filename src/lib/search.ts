// Recipe search: ranking, with no database in sight so it can be tested
// directly. src/server/search.ts loads the rows and calls in here.
//
// The brief orders the inputs, most to least important:
//
//   1. the cook's preferences (skill, diet, allergies, equipment)
//   2. what the region currently has a surplus of — most perishable, then
//      cheapest
//   3. what the cook already has in the kitchen
//
// (1) is not a heavier weight than the others — it is a different kind of
// thing. A dish someone cannot cook, will not eat, or has no oven for is not a
// worse match, it is a wrong one, so preferences FILTER. Surplus and pantry
// are both "better or worse", so they RANK. Sliding a hard constraint into a
// weighted sum is how a vegan gets shown rendang because it scored well on
// everything else.

export type DietClass = "nabati" | "telur" | "susu" | "ikan" | "daging";
export type Diet = "bebas" | "vegetarian" | "vegan" | "pescatarian";

/** Diet -> the ingredient classes it permits. */
export const DIET_ALLOWS: Record<Diet, ReadonlySet<DietClass>> = {
  vegan: new Set(["nabati"]),
  vegetarian: new Set(["nabati", "telur", "susu"]),
  pescatarian: new Set(["nabati", "telur", "susu", "ikan"]),
  bebas: new Set(["nabati", "telur", "susu", "ikan", "daging"]),
};

export type Prefs = {
  /** Hardest technique this cook is up for, 1 (Pemula) .. 5 (Ahli). */
  skillLevel: number;
  diet: Diet;
  /** Region whose surplus to weigh. Undefined -> rank on pantry alone. */
  region?: string;
  /** Allergies and hard dislikes. Excluded, not down-ranked. */
  avoid: string[];
  /**
   * Gating equipment the cook owns.
   *
   * null and [] are different on purpose. null = "has not told us", so the
   * tool filter does not run; [] = "owns none of them", so anything needing
   * equipment is out. Collapsing the two would make silence mean "owns
   * nothing" and quietly delete every steamed and oven dish from a new
   * account's results.
   */
  tools: string[] | null;
};

/**
 * What we assume about someone who has told us nothing.
 *
 * Uniformly the permissive end. A new user has expressed no preference, and
 * reading that silence as a constraint — "beginner", "owns no equipment" —
 * hides most of the catalog behind a filter they never asked for and cannot
 * see. Show everything; let them narrow it.
 */
export const DEFAULT_PREFS: Prefs = {
  skillLevel: 5,
  diet: "bebas",
  avoid: [],
  tools: null,
};

/**
 * The strictest of several diets — the one permitting the fewest classes.
 *
 * One cook never needs this; a *room* does. Everyone at the table shares the
 * one dish Si Mas picks, so the room's diet is the intersection of what its
 * members permit — there is no dish that satisfies a vegan and a
 * rendang-eater both.
 *
 * Choosing by set size, rather than by a hand-written order, is only valid
 * because DIET_ALLOWS is a nested chain (vegan ⊂ vegetarian ⊂ pescatarian ⊂
 * bebas). The nesting is doing two jobs at once: it makes "fewest classes" and
 * "intersection of classes" the same answer, and it guarantees that answer is
 * itself a named Diet. A diet that crossed the chain — dairy-free, say
 * (nabati + telur + ikan + daging) — would break both halves together: its
 * intersection with `vegetarian` is {nabati, telur}, which no Diet names, so
 * there would be nothing for this function to return. `diets are a nested
 * chain` in search.test.ts fails the moment that stops holding, because at
 * that point this is not fixable in place: pooling would have to yield a
 * Set<DietClass> and `reject` would have to accept one.
 *
 * Empty — a room where nobody has answered — is `bebas`, like DEFAULT_PREFS.
 * Silence is not a constraint.
 */
export function strictestDiet(diets: Diet[]): Diet {
  return diets.reduce(
    (strictest, diet) => (DIET_ALLOWS[diet].size < DIET_ALLOWS[strictest].size ? diet : strictest),
    DEFAULT_PREFS.diet,
  );
}

export type SearchIngredient = { id: string; diet: DietClass };

export type SearchRecipe = {
  id: string;
  title: string;
  /** Null = no skill could be derived from the title; unknown, not easy. */
  difficulty: number | null;
  ingredients: string[];
  /** Gating tools. Usually empty. */
  tools: string[];
};

export type SurplusRow = {
  ingredient: string;
  priceIdrPerKg: number;
  /** Null where FoodKeeper gives no numeric shelf life (e.g. "When Ripe"). */
  shelfLifeDays: number | null;
};

export type Rejection =
  | "too_hard"
  | "diet"
  | "avoided"
  | "missing_tool"
  | "no_overlap";

export type Ranked = {
  recipe: SearchRecipe;
  score: number;
  /** 0..1 — share of the region's urgency-weighted surplus this uses. */
  surplusScore: number;
  /** 0..1 — share of this recipe already in the kitchen. */
  pantryScore: number;
  /** Surplus ingredient ids this dish consumes, most urgent first. */
  usesSurplus: string[];
  /** Recipe ingredients already to hand. */
  covered: string[];
  /** Recipe ingredients still to buy. */
  missing: string[];
  /** True when difficulty is unknown, so the skill filter could not judge. */
  difficultyUnknown: boolean;
};

// Surplus outranks pantry: shifting a glut before it rots is the point of the
// app, while pantry coverage is a convenience. Both are 0..1 so the weights
// are directly comparable. Tunable — they are the whole editorial policy.
export const W_SURPLUS = 0.7;
export const W_PANTRY = 0.3;

/**
 * Urgency weight per surplus row, 1.0 (most urgent) down to ~1/n.
 *
 * Ranked rather than computed from the raw numbers, because days and rupiah
 * have no common unit and any formula mixing them directly would be inventing
 * an exchange rate. Ordering is exactly the brief's: shelf life first, then
 * price — most perishable is closest to becoming waste, and cheap is what a
 * glut looks like. A row with no numeric shelf life sorts last rather than
 * being dropped; unknown is not urgent, but it is still surplus.
 */
export function urgencyWeights(surplus: SurplusRow[]): Map<string, number> {
  const ordered = [...surplus].sort(
    (a, b) =>
      (a.shelfLifeDays ?? Infinity) - (b.shelfLifeDays ?? Infinity) ||
      a.priceIdrPerKg - b.priceIdrPerKg ||
      a.ingredient.localeCompare(b.ingredient),
  );
  const n = ordered.length;
  return new Map(ordered.map((row, i) => [row.ingredient, (n - i) / n]));
}

/** Why a recipe is out, or null if it stays. Preferences only. */
export function reject(
  recipe: SearchRecipe,
  ingredients: Map<string, SearchIngredient>,
  prefs: Prefs,
): Rejection | null {
  // Unknown difficulty is NOT treated as too hard. We could not derive a skill
  // from the title, which is a gap in our data, not a claim about the dish —
  // and silently hiding a third of the catalog from beginners would be a worse
  // error than showing them something they might find fiddly. Surfaced via
  // `difficultyUnknown` so the UI can say so.
  if (recipe.difficulty !== null && recipe.difficulty > prefs.skillLevel) return "too_hard";

  const allowed = DIET_ALLOWS[prefs.diet];
  const avoid = new Set(prefs.avoid);
  for (const id of recipe.ingredients) {
    if (avoid.has(id)) return "avoided";
    const ingredient = ingredients.get(id);
    // An ingredient we cannot classify is not waved through: on a vegan
    // filter, "unknown" must fail closed.
    if (!ingredient || !allowed.has(ingredient.diet)) return "diet";
  }

  // Skipped entirely when equipment is undeclared — see Prefs.tools.
  if (prefs.tools !== null) {
    const owned = new Set(prefs.tools);
    if (recipe.tools.some((id) => !owned.has(id))) return "missing_tool";
  }

  return null;
}

export type SearchInput = {
  recipes: SearchRecipe[];
  ingredients: Map<string, SearchIngredient>;
  prefs: Prefs;
  /** Region's surplus. Empty is fine — ranking falls back to pantry. */
  surplus: SurplusRow[];
  /** Ingredient ids already in the kitchen. */
  pantry: string[];
  limit?: number;
};

export type SearchResult = {
  ranked: Ranked[];
  /** Why the rest were dropped — the answer to "where did my recipes go?". */
  rejected: Record<Rejection, number>;
};

export function searchRecipes({
  recipes,
  ingredients,
  prefs,
  surplus,
  pantry,
  limit = 10,
}: SearchInput): SearchResult {
  const weights = urgencyWeights(surplus);
  const totalUrgency = [...weights.values()].reduce((sum, w) => sum + w, 0);
  const have = new Set(pantry);

  const rejected: Record<Rejection, number> = {
    too_hard: 0,
    diet: 0,
    avoided: 0,
    missing_tool: 0,
    no_overlap: 0,
  };

  const ranked: Ranked[] = [];
  for (const recipe of recipes) {
    const why = reject(recipe, ingredients, prefs);
    if (why) {
      rejected[why]++;
      continue;
    }

    const usesSurplus = recipe.ingredients
      .filter((id) => weights.has(id))
      .sort((a, b) => weights.get(b)! - weights.get(a)!);
    const covered = recipe.ingredients.filter((id) => have.has(id));
    const missing = recipe.ingredients.filter((id) => !have.has(id));

    // A dish connected to neither the glut nor the kitchen is a cookbook
    // entry, not a search result.
    if (usesSurplus.length === 0 && covered.length === 0) {
      rejected.no_overlap++;
      continue;
    }

    const surplusScore =
      totalUrgency > 0
        ? usesSurplus.reduce((sum, id) => sum + (weights.get(id) ?? 0), 0) / totalUrgency
        : 0;
    // Over the ingredients we actually resolved, not the source's line count.
    //
    // A recipe row's `ingredient_count` looks like the natural denominator and
    // is not one: it counts *lines* in the original, while `ingredients` holds
    // catalog ingredients, and one line ("bawang merah dan bawang putih") can
    // yield two. In the seeded data matched_count/ingredient_count runs as high
    // as 2.33 — not a fraction, and it cannot rank anything. What it does mean
    // is that a dish may call for things outside our catalog entirely, which is
    // why a covered/missing checklist is never the last word and the card
    // always links out to the original.
    const pantryScore = recipe.ingredients.length
      ? covered.length / recipe.ingredients.length
      : 0;

    ranked.push({
      recipe,
      score: W_SURPLUS * surplusScore + W_PANTRY * pantryScore,
      surplusScore,
      pantryScore,
      usesSurplus,
      covered,
      missing,
      difficultyUnknown: recipe.difficulty === null,
    });
  }

  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      // Same score: prefer the one needing a shorter shopping trip, then a
      // known difficulty over a guess, then title so the order is stable.
      a.missing.length - b.missing.length ||
      Number(a.difficultyUnknown) - Number(b.difficultyUnknown) ||
      a.recipe.title.localeCompare(b.recipe.title),
  );

  return { ranked: ranked.slice(0, limit), rejected };
}
