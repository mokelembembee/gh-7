// bun test src/lib
import { expect, test } from "bun:test";
import {
  DEFAULT_PREFS,
  DIET_ALLOWS,
  W_PANTRY,
  W_SURPLUS,
  reject,
  searchRecipes,
  strictestDiet,
  urgencyWeights,
  type Diet,
  type Prefs,
  type SearchIngredient,
  type SearchRecipe,
  type SurplusRow,
} from "./search";

const ING: Array<[string, SearchIngredient["diet"]]> = [
  ["KUBIS", "nabati"],
  ["WORTEL", "nabati"],
  ["PAKCOY", "nabati"],
  ["GARAM", "nabati"],
  ["SANTAN", "nabati"],
  ["TAHU", "nabati"],
  ["TELUR_AYAM", "telur"],
  ["SUSU_SAPI", "susu"],
  ["UDANG", "ikan"],
  ["SAUS_TIRAM", "ikan"],
  ["DADA_AYAM", "daging"],
];
const ingredients = new Map(ING.map(([id, diet]) => [id, { id, diet }]));

const recipe = (over: Partial<SearchRecipe> & { id: string }): SearchRecipe => ({
  title: over.id,
  difficulty: 2,
  ingredients: [],
  tools: [],
  ...over,
});

const prefs = (over: Partial<Prefs> = {}): Prefs => ({ ...DEFAULT_PREFS, ...over });

// --- preference filters ----------------------------------------------------

test("a dish harder than the cook is rejected", () => {
  const hard = recipe({ id: "R", difficulty: 5, ingredients: ["KUBIS"] });
  expect(reject(hard, ingredients, prefs({ skillLevel: 2 }))).toBe("too_hard");
  expect(reject(hard, ingredients, prefs({ skillLevel: 5 }))).toBeNull();
});

test("unknown difficulty is not treated as too hard", () => {
  // Our data gap, not a claim about the dish.
  const unknown = recipe({ id: "R", difficulty: null, ingredients: ["KUBIS"] });
  expect(reject(unknown, ingredients, prefs({ skillLevel: 1 }))).toBeNull();
});

// --- strictestDiet, and the property that makes it well-defined -------------

test("diets are a nested chain", () => {
  // NOT a tautology, and not a test of `strictestDiet` — it is the load-bearing
  // property `strictestDiet` (and therefore every group cook's diet filter)
  // silently assumes: that ordering diets by how many classes they permit is
  // the same as intersecting those classes, and that the answer is always a
  // Diet we have a name for.
  //
  // If this fails you have added a diet that crosses the chain rather than
  // extending it — dairy-free (nabati + telur + ikan + daging) is the obvious
  // one. Do NOT relax this test. It means pooling can no longer return a Diet
  // at all (dairy-free ∩ vegetarian = {nabati, telur}, which is nameless), so
  // `pooledPrefs` must start returning a Set<DietClass> and `reject` must take
  // one. This is the alarm for that, not an inconvenience in front of it.
  const chain = ([...Object.keys(DIET_ALLOWS)] as Diet[]).sort(
    (a, b) => DIET_ALLOWS[a].size - DIET_ALLOWS[b].size,
  );
  for (let i = 1; i < chain.length; i++) {
    const narrower = DIET_ALLOWS[chain[i - 1]];
    const wider = DIET_ALLOWS[chain[i]];
    for (const cls of narrower) {
      expect(wider.has(cls)).toBe(true);
    }
  }
});

test("strictestDiet picks the one permitting least", () => {
  expect(strictestDiet(["bebas", "vegan", "pescatarian"])).toBe("vegan");
  expect(strictestDiet(["bebas", "pescatarian"])).toBe("pescatarian");
  expect(strictestDiet(["bebas", "bebas"])).toBe("bebas");
});

test("strictestDiet of nobody is permissive", () => {
  // Silence is not a constraint — same rule as DEFAULT_PREFS.
  expect(strictestDiet([])).toBe(DEFAULT_PREFS.diet);
});

test("diet filters on what an ingredient IS, not its category", () => {
  const vegan = prefs({ diet: "vegan" });
  // Santan lives under PRODUK_SUSU but is coconut — must pass.
  expect(
    reject(recipe({ id: "A", ingredients: ["SANTAN", "TAHU"] }), ingredients, vegan),
  ).toBeNull();
  // Saus tiram lives under BUMBU_REMPAH but is oyster — must not.
  expect(
    reject(recipe({ id: "B", ingredients: ["KUBIS", "SAUS_TIRAM"] }), ingredients, vegan),
  ).toBe("diet");
  expect(reject(recipe({ id: "C", ingredients: ["TELUR_AYAM"] }), ingredients, vegan)).toBe("diet");
});

test("each diet admits exactly its classes", () => {
  const dish = (id: string) => recipe({ id, ingredients: [id] });
  expect(reject(dish("TELUR_AYAM"), ingredients, prefs({ diet: "vegetarian" }))).toBeNull();
  expect(reject(dish("SUSU_SAPI"), ingredients, prefs({ diet: "vegetarian" }))).toBeNull();
  expect(reject(dish("UDANG"), ingredients, prefs({ diet: "vegetarian" }))).toBe("diet");
  expect(reject(dish("UDANG"), ingredients, prefs({ diet: "pescatarian" }))).toBeNull();
  expect(reject(dish("DADA_AYAM"), ingredients, prefs({ diet: "pescatarian" }))).toBe("diet");
  expect(reject(dish("DADA_AYAM"), ingredients, prefs({ diet: "bebas" }))).toBeNull();
});

test("an unclassifiable ingredient fails closed", () => {
  // Not in the catalog => we cannot prove it is plant. Vegan must not get it.
  const mystery = recipe({ id: "R", ingredients: ["KUBIS", "MYSTERY_MEAT"] });
  expect(reject(mystery, ingredients, prefs({ diet: "vegan" }))).toBe("diet");
  expect(reject(mystery, ingredients, prefs({ diet: "bebas" }))).toBe("diet");
});

test("avoided ingredients are a hard filter", () => {
  const r = recipe({ id: "R", ingredients: ["KUBIS", "UDANG"] });
  expect(reject(r, ingredients, prefs({ avoid: ["UDANG"] }))).toBe("avoided");
});

test("undeclared equipment does not filter; declared-empty does", () => {
  const needsOven = recipe({ id: "R2", ingredients: ["KUBIS"], tools: ["OVEN"] });
  // null = hasn't told us. Silence must not hide the dish.
  expect(reject(needsOven, ingredients, prefs({ tools: null }))).toBeNull();
  // [] = told us they own none.
  expect(reject(needsOven, ingredients, prefs({ tools: [] }))).toBe("missing_tool");
  expect(reject(needsOven, ingredients, prefs({ tools: ["OVEN"] }))).toBeNull();
  expect(reject(needsOven, ingredients, prefs({ tools: ["BLENDER"] }))).toBe("missing_tool");
  // A dish needing nothing is unaffected either way.
  const noTools = recipe({ id: "R3", ingredients: ["KUBIS"] });
  expect(reject(noTools, ingredients, prefs({ tools: [] }))).toBeNull();
});

// --- surplus urgency -------------------------------------------------------

test("urgency ranks most perishable first, then cheapest", () => {
  const surplus: SurplusRow[] = [
    { ingredient: "WORTEL", priceIdrPerKg: 7000, shelfLifeDays: 21 },
    { ingredient: "PAKCOY", priceIdrPerKg: 5000, shelfLifeDays: 3 },
    { ingredient: "KUBIS", priceIdrPerKg: 4000, shelfLifeDays: 14 },
  ];
  const w = urgencyWeights(surplus);
  expect(w.get("PAKCOY")).toBeGreaterThan(w.get("KUBIS")!);
  expect(w.get("KUBIS")).toBeGreaterThan(w.get("WORTEL")!);
  expect(w.get("PAKCOY")).toBe(1);
});

test("price breaks a shelf-life tie, cheaper first", () => {
  const w = urgencyWeights([
    { ingredient: "MAHAL", priceIdrPerKg: 28000, shelfLifeDays: 7 },
    { ingredient: "MURAH", priceIdrPerKg: 3000, shelfLifeDays: 7 },
  ]);
  expect(w.get("MURAH")).toBeGreaterThan(w.get("MAHAL")!);
});

test("unknown shelf life sorts last but still counts as surplus", () => {
  const w = urgencyWeights([
    { ingredient: "TOMAT", priceIdrPerKg: 8000, shelfLifeDays: null },
    { ingredient: "PAKCOY", priceIdrPerKg: 5000, shelfLifeDays: 3 },
  ]);
  expect(w.get("PAKCOY")).toBeGreaterThan(w.get("TOMAT")!);
  expect(w.has("TOMAT")).toBe(true);
});

// --- ranking ---------------------------------------------------------------

const SURPLUS: SurplusRow[] = [
  { ingredient: "PAKCOY", priceIdrPerKg: 5000, shelfLifeDays: 3 },
  { ingredient: "KUBIS", priceIdrPerKg: 4000, shelfLifeDays: 14 },
  { ingredient: "WORTEL", priceIdrPerKg: 7000, shelfLifeDays: 21 },
];

test("surplus outranks pantry", () => {
  const { ranked } = searchRecipes({
    recipes: [
      recipe({
        id: "SURPLUS",
        title: "Uses the surplus",
        ingredients: ["PAKCOY", "KUBIS", "WORTEL"],
      }),
      recipe({ id: "PANTRY", title: "Uses the pantry", ingredients: ["TAHU", "GARAM"] }),
    ],
    ingredients,
    prefs: prefs(),
    surplus: SURPLUS,
    pantry: ["TAHU", "GARAM"],
  });
  // PANTRY is 100% covered; SURPLUS needs shopping — but shifting the glut wins.
  expect(ranked[0].recipe.id).toBe("SURPLUS");
  expect(ranked[0].surplusScore).toBe(1);
  expect(ranked[1].pantryScore).toBe(1);
});

test("among surplus users, the more urgent glut wins", () => {
  const { ranked } = searchRecipes({
    recipes: [
      recipe({ id: "URGENT", ingredients: ["PAKCOY"] }),
      recipe({ id: "LESS", ingredients: ["WORTEL"] }),
    ],
    ingredients,
    prefs: prefs(),
    surplus: SURPLUS,
    pantry: [],
  });
  expect(ranked.map((r) => r.recipe.id)).toEqual(["URGENT", "LESS"]);
});

test("score is the documented weighted sum", () => {
  const { ranked } = searchRecipes({
    recipes: [recipe({ id: "R", ingredients: ["PAKCOY", "GARAM"] })],
    ingredients,
    prefs: prefs(),
    surplus: SURPLUS,
    pantry: ["GARAM"],
  });
  const r = ranked[0];
  expect(r.score).toBeCloseTo(W_SURPLUS * r.surplusScore + W_PANTRY * r.pantryScore, 10);
  expect(r.covered).toEqual(["GARAM"]);
  expect(r.missing).toEqual(["PAKCOY"]);
  expect(r.usesSurplus).toEqual(["PAKCOY"]);
});

test("filters are hard: a vegan never sees meat, however well it scores", () => {
  const { ranked, rejected } = searchRecipes({
    recipes: [
      // Uses every surplus item — would top the ranking on score alone.
      recipe({ id: "AYAM", ingredients: ["PAKCOY", "KUBIS", "WORTEL", "DADA_AYAM"] }),
      recipe({ id: "SAYUR", ingredients: ["KUBIS"] }),
    ],
    ingredients,
    prefs: prefs({ diet: "vegan" }),
    surplus: SURPLUS,
    pantry: [],
  });
  expect(ranked.map((r) => r.recipe.id)).toEqual(["SAYUR"]);
  expect(rejected.diet).toBe(1);
});

test("a dish touching neither the glut nor the kitchen is dropped", () => {
  const { ranked, rejected } = searchRecipes({
    recipes: [recipe({ id: "R", ingredients: ["TAHU", "GARAM"] })],
    ingredients,
    prefs: prefs(),
    surplus: SURPLUS,
    pantry: [],
  });
  expect(ranked).toEqual([]);
  expect(rejected.no_overlap).toBe(1);
});

test("no surplus for the region falls back to pantry ranking", () => {
  const { ranked } = searchRecipes({
    recipes: [
      recipe({ id: "MOST", ingredients: ["TAHU", "GARAM"] }),
      recipe({ id: "LESS", ingredients: ["TAHU", "KUBIS", "WORTEL"] }),
    ],
    ingredients,
    prefs: prefs(),
    surplus: [],
    pantry: ["TAHU", "GARAM"],
  });
  expect(ranked.map((r) => r.recipe.id)).toEqual(["MOST", "LESS"]);
  expect(ranked[0].surplusScore).toBe(0);
});

test("rejections are reported so results can be explained", () => {
  const { rejected } = searchRecipes({
    recipes: [
      recipe({ id: "HARD", difficulty: 5, ingredients: ["KUBIS"] }),
      recipe({ id: "MEAT", ingredients: ["KUBIS", "DADA_AYAM"] }),
      recipe({ id: "TOOL", ingredients: ["KUBIS"], tools: ["OVEN"] }),
      recipe({ id: "HATE", ingredients: ["KUBIS", "TELUR_AYAM"] }),
    ],
    ingredients,
    prefs: prefs({ skillLevel: 2, diet: "vegetarian", avoid: ["TELUR_AYAM"], tools: [] }),
    surplus: SURPLUS,
    pantry: [],
  });
  expect(rejected).toEqual({ too_hard: 1, diet: 1, avoided: 1, missing_tool: 1, no_overlap: 0 });
});

test("defaults hide nothing from a user who has said nothing", () => {
  expect(DEFAULT_PREFS.skillLevel).toBe(5);
  expect(DEFAULT_PREFS.diet).toBe("bebas");
  const { ranked } = searchRecipes({
    recipes: [recipe({ id: "AHLI", difficulty: 5, ingredients: ["KUBIS", "DADA_AYAM"] })],
    ingredients,
    prefs: DEFAULT_PREFS,
    surplus: SURPLUS,
    pantry: [],
  });
  expect(ranked).toHaveLength(1);
});
