// Seeds reference data into SurrealDB from db/data/*.json.
//
//   bun run db:seed [--recipes N]     (default 10)
//
// Like scripts/migrate.ts this is deploy/dev tooling and one of the only two
// places root credentials are used — the tables it writes are create/update/
// delete NONE at runtime, so they can only be populated from here.
//
// Re-running makes the tables *match* the source data: records are written by
// explicit id (so a second run overwrites rather than duplicates) and anything
// no longer in the source is pruned at the end. The prune matters more than it
// looks — the recipe selection is ranked, so changing the catalog or the skill
// rules changes which 10 win, and without it the losers linger forever with
// whatever stale shape they had when they were written.
import { readFileSync } from "node:fs";
import { GeometryPoint, Surreal, RecordId } from "surrealdb";
import { shippableCouriers } from "@gh7/core/expedition";
import { fridgeDays } from "./scraper/shelf-life";
import {
  DIFFICULTY_LABELS,
  SKILLS,
  TOOLS,
  deriveSkills,
  deriveTools,
  difficultyForSkills,
} from "./scraper/techniques";
import { toIngredientId } from "./scraper/slug";
import { SETS, setRecipeIds } from "./scraper/sets";

function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing environment variable ${name} (see .env.example)`);
    process.exit(1);
  }
  return value;
}

const url = need("SURREAL_URL");
const namespace = need("SURREAL_NAMESPACE");
const database = need("SURREAL_DATABASE");
const rootUser = need("SURREAL_ROOT_USER");
const rootPass = need("SURREAL_ROOT_PASS");

const limitArg = process.argv.indexOf("--recipes");
const RECIPE_LIMIT = limitArg !== -1 ? Number(process.argv[limitArg + 1]) : 10;
if (!Number.isInteger(RECIPE_LIMIT) || RECIPE_LIMIT < 1) {
  console.error("--recipes must be a positive integer");
  process.exit(1);
}

type IngredientJson = {
  id: string;
  name: string;
  name_en: string;
  aliases: string[];
  category: string;
  category_label: string;
  category_label_en: string;
  image: string | null;
  image_credit: {
    artist: string;
    license: string;
    license_url: string | null;
    source: string;
  } | null;
  diet: string;
  note?: string;
  nutrition: {
    basis: string;
    values: Record<string, number>;
    source: { dataset: string; fdc_id: number; description_en: string };
  } | null;
  storage: {
    slots: Record<string, Record<string, unknown>>;
    source: { dataset: string; product_id: number; name_en: string; category_en: string };
  } | null;
};

type RecipeJson = {
  id: string;
  url: string;
  title: string;
  author: { name: string; url: string | null } | null;
  image: string | null;
  published: string | null;
  servings: string | null;
  base_servings: number | null;
  ingredient_ids: string[];
  amounts: {
    ingredient: string;
    qty: number | null;
    qtyMax: number | null;
    unit: string | null;
    toTaste: boolean;
  }[];
  /** Absent in a recipes.json written before schema_version 2. */
  steps?: string[];
  ingredient_count: number;
  matched_count: number;
};

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as T;
}

type SurplusJson = {
  id: string;
  region: string;
  ingredient: string;
  price_idr_per_kg: number;
  quantity_kg: number;
  shelf_life_days: number | null;
};

const ingredientsFile = readJson<{ ingredients: IngredientJson[] }>("../db/data/ingredients.json");
const recipesFile = readJson<{ recipes: RecipeJson[] }>("../db/data/recipes.json");
const surplusFile = readJson<{ regions: string[]; surplus: SurplusJson[] }>(
  "../db/data/surplus.json",
);

// ---------------------------------------------------------------------------
// demo vendors
// ---------------------------------------------------------------------------
// `surplus` is a VIEW over `listing` now (db/schema.surql), so there is nothing
// to seed into it — a region's glut is whatever its shops are holding. The demo
// data in db/data/surplus.json therefore arrives as demo SHOPS, which is the
// honest shape anyway: somebody owns that cabbage.
//
// The numbers are chosen so the view reproduces the old seeded surplus EXACTLY,
// and the ranking with it. The two market vendors list their region's rows at
// the file's own prices, so `math::min(price)` per (region, ingredient) is that
// price. Bu Tini prices ABOVE them, which cannot move a min — she exists to make
// vendor_count real, and to give the region a second seller of the same
// ingredient, without touching what any cook sees. (The ranker reads price and
// shelf life only, not quantity — see SurplusRow in src/lib/search.ts — so her
// stock is free of consequence there.)
//
// THESE ARE DEV ACCOUNTS WITH A KNOWN PASSWORD. They exist so `bun dev` has a
// vendor you can log into. Do not seed them into anything public — see the
// prune note at the bottom of this file and docs/vendor.md.
const DEMO_PASSWORD = process.env.DEMO_VENDOR_PASSWORD ?? "demo-vendor-1234";

type DemoVendor = {
  /** Doubles as the user record id, the vendor record id, and the prune key. */
  key: string;
  username: string;
  name: string;
  region: string;
  address: string;
  /** [longitude, latitude] — GeoJSON order, not the order a map app shows. */
  location: [number, number];
  couriers: string[];
  /** Multiplier on the file's price. 1 = the market rate. */
  markup: number;
  /** Which ingredients this shop carries. null = every row in its region. */
  only: string[] | null;
  /** Share of the region's quantity this shop holds. */
  quantityShare: number;
};

const DEMO_VENDORS: DemoVendor[] = [
  {
    key: "demo_tani_jakarta",
    username: "tani_jakarta",
    name: "Pasar Induk Kramat Jati",
    region: "JAKARTA",
    address: "Jl. Raya Bogor KM 17, Kramat Jati, Jakarta Timur",
    location: [106.8664, -6.2807],
    // A wholesale market ships everything. Note JNE Reguler is declared and yet
    // will not appear on its pakcoy: 3 days in transit against 3 days of shelf
    // life, so shippableCouriers drops it per-listing. That is the guard doing
    // its job on real data rather than in a test.
    couriers: ["AMBIL_SENDIRI", "INSTAN", "SAMEDAY", "JNE_REG"],
    markup: 1,
    only: null,
    quantityShare: 1,
  },
  {
    key: "demo_tani_bandung",
    username: "tani_bandung",
    name: "Pasar Induk Caringin",
    region: "BANDUNG",
    address: "Jl. Soekarno-Hatta No. 220, Babakan Ciparay, Bandung",
    location: [107.5731, -6.9384],
    couriers: ["AMBIL_SENDIRI", "INSTAN", "SAMEDAY", "JNE_REG", "KARGO"],
    markup: 1,
    only: null,
    quantityShare: 1,
  },
  {
    key: "demo_bu_tini",
    username: "bu_tini",
    name: "Sayur Segar Bu Tini",
    region: "JAKARTA",
    address: "Jl. Tebet Barat Dalam Raya No. 12, Jakarta Selatan",
    location: [106.856, -6.2297],
    // A warung, not a market: no courier contract, so pickup and ojek only.
    // Which is exactly why she can still sell pakcoy — the fast couriers are
    // the only ones that beat its shelf life anyway.
    couriers: ["AMBIL_SENDIRI", "INSTAN"],
    markup: 1.2,
    only: ["KUBIS", "PAKCOY", "TOMAT"],
    quantityShare: 0.1,
  },
];

const db = new Surreal();

/**
 * Recursively drop null/undefined so they land as NONE rather than NULL.
 *
 * SurrealDB treats those as different values: `option<number>` means
 * `number | NONE` and rejects NULL outright. Our JSON uses null for "the
 * source has no value here" — a storage slot with a non-numeric metric
 * ("When Ripe") carries min/max: null — which is NONE's meaning, not NULL's.
 */
function stripNulls<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripNulls) as T;
  // RecordId/Date/GeometryPoint are objects but must survive intact — rebuilding
  // one through Object.entries turns it into a plain bag of fields, and the
  // SDK then cannot encode it ("Expected `geometry<point>` but found
  // { coordinates: ..., type: 'Point' }").
  if (value instanceof RecordId || value instanceof Date || value instanceof GeometryPoint) {
    return value;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== null && v !== undefined)
        .map(([k, v]) => [k, stripNulls(v)]),
    ) as T;
  }
  return value;
}

/**
 * Write one record by id.
 *
 * `upsert(what)` takes ONE argument and returns a builder — the data goes
 * through `.content()`. The two-argument form from older SDKs still
 * type-checks loosely but silently discards the payload, so the record is
 * written empty and SCHEMAFULL rejects it with a confusing "Expected `string`
 * but found `NONE`" for a field that was right there in the object.
 */
async function put(table: string, id: string, data: Record<string, unknown>): Promise<void> {
  await db.upsert(new RecordId(table, id)).content(stripNulls(data));
}

try {
  await db.connect(url, {
    authentication: { username: rootUser, password: rootPass },
  });
  await db.use({ namespace, database });

  // ---- technique (skills + tools) ---------------------------------------
  // Tools first: skills reference them via implies_tools, and a record link to
  // a missing row is not what we want to hand the app.
  // Ids written this run; anything else in these tables is pruned below.
  const seeded = {
    tool: [] as RecordId[],
    skill: [] as RecordId[],
    ingredient: [] as RecordId[],
    recipe: [] as RecordId[],
    recipeSet: [] as RecordId[],
    // No `surplus` key: it is a view now, with nothing to write or prune.
    vendorUser: [] as RecordId[],
    vendor: [] as RecordId[],
    listing: [] as RecordId[],
  };

  // Tools first: skills link to them.
  for (const tool of TOOLS) {
    seeded.tool.push(new RecordId("tool", toIngredientId(tool.name)));
    await put("tool", toIngredientId(tool.name), {
      name: tool.name,
      description: tool.description,
      aliases: tool.aliases,
      why_required: tool.whyRequired,
    });
  }
  console.log(`tool: ${TOOLS.length} (gating equipment only)`);

  for (const skill of SKILLS) {
    seeded.skill.push(new RecordId("skill", toIngredientId(skill.name)));
    await put("skill", toIngredientId(skill.name), {
      name: skill.name,
      description: skill.description,
      aliases: skill.aliases,
      difficulty: skill.difficulty,
      difficulty_label: DIFFICULTY_LABELS[skill.difficulty],
      required_tools: skill.requiredTools.map((tool) => new RecordId("tool", toIngredientId(tool))),
    });
  }
  console.log(
    `skill: ${SKILLS.length} (difficulty ${Math.min(...SKILLS.map((s) => s.difficulty))}-${Math.max(...SKILLS.map((s) => s.difficulty))})`,
  );

  // ---- ingredient --------------------------------------------------------
  for (const item of ingredientsFile.ingredients) {
    seeded.ingredient.push(new RecordId("ingredient", item.id));
    await put("ingredient", item.id, {
      name: item.name,
      name_en: item.name_en,
      aliases: item.aliases,
      category: item.category,
      category_label: item.category_label,
      category_label_en: item.category_label_en,
      // NONE, not null: the schema types these option<>, and a photo the
      // scraper couldn't resolve is an absent field rather than an empty one.
      image: item.image ?? undefined,
      image_credit: item.image_credit ?? undefined,
      diet: item.diet,
      note: item.note ?? undefined,
      // Flattened out of the storage slots so both consumers can read it as a
      // scalar: the surplus ranking (most perishable first) and the expedition
      // guard. Computed from the JSON's keyed slots, before they are turned
      // into the array form below. NONE where FoodKeeper has no numeric answer.
      shelf_life_days: fridgeDays(item.storage) ?? undefined,
      // Flatten nutrition.values up into `nutrition` so each nutrient is a
      // typed, queryable field. `labels` is dropped: it is a static Indonesian
      // display map (NUTRIENT_LABELS_ID in scraper/nutrition.ts), identical on
      // every row, and belongs in the UI rather than 84x in the database.
      nutrition: item.nutrition
        ? {
            basis: item.nutrition.basis,
            ...item.nutrition.values,
            source: item.nutrition.source,
          }
        : undefined,
      // slots: keyed object -> array, so it stays typeable under SCHEMAFULL.
      storage: item.storage
        ? {
            slots: Object.entries(item.storage.slots).map(([key, slot]) => ({ key, ...slot })),
            source: item.storage.source,
          }
        : undefined,
    });
  }
  console.log(`ingredient: ${ingredientsFile.ingredients.length}`);

  // ---- recipe ------------------------------------------------------------
  const knownIngredients = new Set(ingredientsFile.ingredients.map((i) => i.id));

  // Pick a spread across difficulty, not simply the "best" N.
  //
  // Straight top-N by coverage sorts multi-technique dishes to the front, and
  // every one of them lands at difficulty 2-3 — so a small seed contained no
  // Pemula recipe at all and `skillLevel: 1` returned nothing, which reads as
  // a broken filter rather than a thin sample. Round-robin over the difficulty
  // buckets (including unknown, which the ranker treats specially) so even ten
  // rows can exercise the whole search.
  const byDifficulty = new Map<string, { recipe: RecipeJson; skills: string[] }[]>();
  for (const recipe of recipesFile.recipes) {
    const skills = deriveSkills(recipe.title);
    const level = difficultyForSkills(skills);
    const key = level === null ? "unknown" : String(level);
    const bucket = byDifficulty.get(key) ?? [];
    bucket.push({ recipe, skills });
    byDifficulty.set(key, bucket);
  }
  // Within a bucket, the dish that resolves the most catalog ingredients is
  // the most useful specimen.
  for (const bucket of byDifficulty.values()) {
    bucket.sort(
      (a, b) =>
        b.recipe.matched_count - a.recipe.matched_count ||
        Number(a.recipe.id) - Number(b.recipe.id),
    );
  }

  const buckets = ["1", "2", "3", "4", "5", "unknown"];
  const ranked: { recipe: RecipeJson; skills: string[] }[] = [];
  for (let depth = 0; ranked.length < RECIPE_LIMIT; depth++) {
    const before = ranked.length;
    for (const key of buckets) {
      const pick = byDifficulty.get(key)?.[depth];
      if (!pick) continue;
      ranked.push(pick);
      if (ranked.length >= RECIPE_LIMIT) break;
    }
    // Every bucket exhausted — the source simply has fewer than RECIPE_LIMIT.
    if (ranked.length === before) break;
  }

  // Set members are pinned in on top of RECIPE_LIMIT.
  //
  // A set is a fixed series (scripts/scraper/sets.ts) and the shelf counts
  // "4 of 6" against it, so a seed that dropped two members would not produce a
  // smaller collection — it would produce one that cannot be finished, with no
  // sign of why. Pinning is what lets `--recipes 10` and the sets coexist.
  const byRecordId = new Map(
    [...byDifficulty.values()].flat().map((entry) => [`cookpad_${entry.recipe.id}`, entry]),
  );
  const chosen = new Set(ranked.map((entry) => `cookpad_${entry.recipe.id}`));
  for (const id of setRecipeIds()) {
    const entry = byRecordId.get(id);
    // A typo in sets.ts stops the seed rather than rendering a set one slot
    // short — the same rule catalog.ts holds its fdcIds to.
    if (!entry) throw new Error(`sets.ts names ${id}, which is not in db/data/recipes.json`);
    if (chosen.has(id)) continue;
    ranked.push(entry);
    chosen.add(id);
  }

  for (const { recipe, skills } of ranked) {
    // Gating equipment only, so this is empty for most recipes.
    const tools = deriveTools(recipe.title, skills);
    // null when the title yielded no skill: unknown difficulty, not easy.
    const difficulty = difficultyForSkills(skills);
    // A recipe referencing an ingredient we never seeded would dangle.
    const missing = recipe.ingredient_ids.filter((id) => !knownIngredients.has(id));
    if (missing.length) throw new Error(`recipe ${recipe.id} references unknown: ${missing}`);

    seeded.recipe.push(new RecordId("recipe", `cookpad_${recipe.id}`));
    await put("recipe", `cookpad_${recipe.id}`, {
      title: recipe.title,
      origin: "cookpad_index",
      url: recipe.url,
      author: recipe.author ?? undefined,
      image: recipe.image ?? undefined,
      servings: recipe.servings ?? undefined,
      base_servings: recipe.base_servings ?? undefined,
      published: recipe.published ? new Date(`${recipe.published}T00:00:00Z`) : undefined,
      steps: recipe.steps ?? [],
      ingredients: recipe.ingredient_ids.map((id) => new RecordId("ingredient", id)),
      // camelCase in the JSON (it is the src/lib/quantity.ts shape), snake_case
      // in the database, like every other column here.
      amounts: (recipe.amounts ?? []).map((amount) => ({
        ingredient: new RecordId("ingredient", amount.ingredient),
        qty: amount.qty ?? undefined,
        qty_max: amount.qtyMax ?? undefined,
        unit: amount.unit ?? undefined,
        to_taste: amount.toTaste,
      })),
      skills: skills.map((id) => new RecordId("skill", id)),
      tools: tools.map((id) => new RecordId("tool", id)),
      difficulty: difficulty ?? undefined,
      difficulty_label: difficulty ? DIFFICULTY_LABELS[difficulty] : undefined,
      ingredient_count: recipe.ingredient_count,
      matched_count: recipe.matched_count,
    });
  }
  console.log(`recipe: ${ranked.length} (of ${recipesFile.recipes.length} indexed)`);

  // ---- recipe_set --------------------------------------------------------
  // After recipes: every member is a record link, and the pinning above is what
  // guarantees each one exists by now.
  for (const [i, set] of SETS.entries()) {
    seeded.recipeSet.push(new RecordId("recipe_set", set.id));
    await put("recipe_set", set.id, {
      label: set.label,
      blurb: set.blurb,
      recipes: set.recipes.map((id) => new RecordId("recipe", id)),
      sort: i,
    });
  }
  console.log(
    `recipe_set: ${SETS.map((s) => `${s.id} ${s.recipes.length}`).join(", ")} ` +
      `(labels only — nothing in a cook reads these)`,
  );

  // ---- demo vendors + listings -------------------------------------------
  // `surplus` is a view over these, so this is the only thing that makes a
  // region have a glut at all. Nothing is written to `surplus` — it cannot be.
  const shelfLife = new Map(
    ingredientsFile.ingredients.map((item) => [item.id, fridgeDays(item.storage)]),
  );

  for (const row of surplusFile.surplus) {
    if (!knownIngredients.has(row.ingredient)) {
      throw new Error(`surplus ${row.id} references unknown ingredient: ${row.ingredient}`);
    }
  }

  const loadedAt = new Date();
  for (const vendor of DEMO_VENDORS) {
    // MERGE, not CONTENT: `user.created_at` is READONLY, and while a CONTENT
    // replace that omits a readonly field preserves it, merging only the fields
    // we actually own is the narrower claim. Root bypasses the table's
    // `FOR create NONE` and the `role` field's `FOR update NONE` — which is the
    // whole reason a tenant can exist before anyone has signed up as one.
    await db.query(
      `UPSERT $id MERGE {
         username: $username,
         password: crypto::argon2::generate($password),
         role: 'tenant'
       }`,
      {
        id: new RecordId("user", vendor.key),
        username: vendor.username,
        password: DEMO_PASSWORD,
      },
    );
    seeded.vendorUser.push(new RecordId("user", vendor.key));

    // The vendor record id is derived from its owner's id, matching vendorId()
    // in src/server/vendor.ts — get this wrong and the demo account logs in to
    // find no shop.
    seeded.vendor.push(new RecordId("vendor", vendor.key));
    await put("vendor", vendor.key, {
      owner: new RecordId("user", vendor.key),
      name: vendor.name,
      region: vendor.region,
      address: vendor.address,
      location: new GeometryPoint(vendor.location),
      couriers: vendor.couriers,
      // created_at omitted on purpose: READONLY, so a CONTENT replace preserves
      // the original and *setting* it is what raises "field is readonly".
    });

    const rows = surplusFile.surplus.filter(
      (row) =>
        row.region === vendor.region && (!vendor.only || vendor.only.includes(row.ingredient)),
    );
    for (const row of rows) {
      const couriers = shippableCouriers(vendor.couriers, shelfLife.get(row.ingredient) ?? null);
      // The same guard the API enforces, applied to the seed rather than
      // exempted from it. A demo shop that cannot deliver its own stock would
      // be rejected by the schema anyway — better to say why here than to read
      // an ASSERT failure.
      if (couriers.length === 0) {
        throw new Error(
          `demo vendor ${vendor.key} has no courier that can carry ${row.ingredient} ` +
            `(${shelfLife.get(row.ingredient)} days) — widen its couriers or drop the row`,
        );
      }
      const id = `${vendor.key}_${row.ingredient}`;
      seeded.listing.push(new RecordId("listing", id));
      await put("listing", id, {
        vendor: new RecordId("vendor", vendor.key),
        ingredient: new RecordId("ingredient", row.ingredient),
        region: vendor.region,
        price_idr_per_kg: Math.round(row.price_idr_per_kg * vendor.markup),
        quantity_kg: Math.round(row.quantity_kg * vendor.quantityShare),
        couriers,
        status: "active",
        // Plain DEFAULT, so unlike created_at it MUST be restated: a DEFAULT
        // does not re-fire on a CONTENT replace, and the field is not readonly
        // to be preserved either. This is the trap docs/data.md describes.
        updated_at: loadedAt,
      });
    }
    console.log(
      `vendor: ${vendor.name} (@${vendor.username}, ${vendor.region}) — ${rows.length} listings`,
    );
  }

  // What the view makes of them — the number that actually drives the ranking.
  const [surplusRows] = await db.query<[{ region: string; count: number }[]]>(
    "SELECT region, count() AS count FROM surplus GROUP BY region",
  );
  console.log(
    `surplus: ${(surplusRows ?? []).map((r) => `${r.region} ${r.count}`).join(", ")} ` +
      `(DERIVED from the listings above — see docs/vendor.md)`,
  );

  // ---- prune ------------------------------------------------------------
  // Sets first: they link to recipes, so they go before the recipes they name.
  const [prunedSets] = await db.query<[unknown[]]>(
    "DELETE recipe_set WHERE id NOT IN $keep RETURN BEFORE",
    { keep: seeded.recipeSet },
  );
  // Recipes next: they hold the links, so removing them before their targets
  // means no surviving row can point at something we just deleted.
  //
  // Only `cookpad_index` recipes are pruned — an app-authored recipe has no
  // row in db/data and must survive a re-seed.
  const [prunedRecipes] = await db.query<[unknown[]]>(
    "DELETE recipe WHERE origin = 'cookpad_index' AND id NOT IN $keep RETURN BEFORE",
    { keep: seeded.recipe },
  );
  // Listings and vendors are pruned ONLY within the demo shops — scoped by
  // owner, not by a `NOT IN $keep` over the whole table. This is the same rule
  // as `origin = 'cookpad_index'` on recipes and it matters more here: these
  // tables hold real users' inventory, and a prune that reached a live vendor's
  // stock would delete their shop because it was not in a JSON file. Removing a
  // row from DEMO_VENDORS still cleans up after itself; a real vendor is never
  // in range. Listings first — they link to vendors.
  const [prunedListings] = await db.query<[unknown[]]>(
    "DELETE listing WHERE vendor IN $demo AND id NOT IN $keep RETURN BEFORE",
    { demo: seeded.vendor, keep: seeded.listing },
  );
  const [prunedVendors] = await db.query<[unknown[]]>(
    "DELETE vendor WHERE owner IN $demoOwners AND id NOT IN $keep RETURN BEFORE",
    { demoOwners: seeded.vendorUser, keep: seeded.vendor },
  );
  const [prunedIngredients] = await db.query<[unknown[]]>(
    "DELETE ingredient WHERE id NOT IN $keep RETURN BEFORE",
    { keep: seeded.ingredient },
  );
  const [prunedSkills] = await db.query<[unknown[]]>(
    "DELETE skill WHERE id NOT IN $keep RETURN BEFORE",
    { keep: seeded.skill },
  );
  const [prunedTools] = await db.query<[unknown[]]>(
    "DELETE tool WHERE id NOT IN $keep RETURN BEFORE",
    { keep: seeded.tool },
  );
  const pruned =
    prunedSets.length +
    prunedRecipes.length +
    prunedListings.length +
    prunedVendors.length +
    prunedIngredients.length +
    prunedSkills.length +
    prunedTools.length;
  if (pruned) {
    console.log(
      `pruned: ${prunedSets.length} set, ${prunedRecipes.length} recipe, ` +
        `${prunedListings.length} listing, ${prunedVendors.length} vendor, ` +
        `${prunedIngredients.length} ingredient, ${prunedSkills.length} skill, ` +
        `${prunedTools.length} tool no longer in db/data`,
    );
  }

  console.log(`\nSeeded ${namespace}/${database} at ${url}`);
  console.log(
    `\nDEMO VENDOR LOGINS (dev only — password "${DEMO_PASSWORD}"):\n` +
      DEMO_VENDORS.map((v) => `  @${v.username.padEnd(14)} ${v.name} — ${v.region}`).join("\n") +
      `\nThese are real tenant accounts with a known password. Do not seed them` +
      `\nsomewhere public; see docs/vendor.md.`,
  );
} finally {
  await db.close().catch(() => {});
}
