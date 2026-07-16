// Merges USDA SR Legacy nutrition + FSIS FoodKeeper storage life into one
// Indonesian-named, LLM-addressable ingredient file.
//
//   bun run data:build   ->  db/data/ingredients.json
//
// Every catalog reference is resolved against the real source rows; a bad
// fdcId or foodkeeperId fails the build instead of emitting a null panel.
import { join } from "node:path";
import { CATALOG, CATEGORY_LABELS, DIET_CLASS, type CatalogEntry } from "./catalog";
import { loadFoodkeeper, type StorageSlot } from "./foodkeeper";
import { loadNutrition, NUTRIENT_LABELS_ID } from "./nutrition";
import { isValidIngredientId, toIngredientId } from "./slug";
import { DATA_DIR, ensureDir, writeJson } from "./lib";

type Ingredient = {
  id: string;
  name: string;
  aliases: string[];
  category: string;
  category_label: string;
  /** What it is derived from, for diet filtering. Never inferred from category. */
  diet: string;
  note?: string;
  nutrition: {
    basis: string;
    values: Record<string, number>;
    labels: Record<string, string>;
    source: { dataset: string; fdc_id: number; description_en: string };
  } | null;
  storage: {
    slots: Record<string, StorageSlot>;
    source: { dataset: string; product_id: number; name_en: string; category_en: string };
  } | null;
};

function validateCatalog(entries: CatalogEntry[]): Map<string, CatalogEntry> {
  const byId = new Map<string, CatalogEntry>();
  const errors: string[] = [];
  const seenAlias = new Map<string, string>();

  for (const entry of entries) {
    const id = toIngredientId(entry.name);
    if (!isValidIngredientId(id)) {
      errors.push(`"${entry.name}" -> invalid id ${id}`);
      continue;
    }
    const clash = byId.get(id);
    if (clash) {
      errors.push(`id ${id} claimed by both "${clash.name}" and "${entry.name}"`);
      continue;
    }
    byId.set(id, entry);

    // A null source is a claim that upstream has no equivalent. Requiring a
    // note keeps that distinguishable from an entry nobody got around to
    // mapping, which is what `null` silently looked like before.
    if ((entry.fdcId === null || entry.foodkeeperId === null) && !entry.note) {
      errors.push(
        `${id} has a null source but no note explaining why (fdcId=${entry.fdcId}, foodkeeperId=${entry.foodkeeperId})`,
      );
    }

    // Diet drives a hard filter in search. There is no safe default here — an
    // unclassified ingredient falling back to "nabati" would quietly serve
    // beef to a vegan — so an omission has to fail the build.
    if (!DIET_CLASS[id]) {
      errors.push(`${id} has no DIET_CLASS entry (see catalog.ts; there is no default)`);
    }

    // Aliases drive recipe matching; a duplicate would make matches depend on
    // catalog order, which is a silent correctness bug. `name` is included
    // because the matcher keys off it too — one entry's name colliding with
    // another's alias is the same ambiguity.
    for (const alias of [entry.name, ...entry.aliases]) {
      const key = alias.toLowerCase().trim();
      const owner = seenAlias.get(key);
      if (owner && owner !== id) {
        errors.push(`alias "${alias}" claimed by both ${owner} and ${id}`);
        continue;
      }
      seenAlias.set(key, id);
    }
  }

  if (errors.length) {
    throw new Error(`Catalog is invalid:\n  - ${errors.join("\n  - ")}`);
  }
  return byId;
}

const catalogById = validateCatalog(CATALOG);
console.log(`Catalog: ${catalogById.size} ingredients`);

const foodkeeper = await loadFoodkeeper();
console.log(`FoodKeeper: ${foodkeeper.products.size} products (data version ${foodkeeper.version})`);

const fdcIds = new Set(
  [...catalogById.values()].map((e) => e.fdcId).filter((id): id is number => id !== null),
);
const { panels, missing } = await loadNutrition(fdcIds);
console.log(`SR Legacy: ${panels.size}/${fdcIds.size} referenced foods resolved`);

// A referenced id that isn't in the source means the catalog is wrong — that
// would otherwise show up as an ingredient with no nutrition, which looks like
// upstream simply lacking the food.
if (missing.length) {
  throw new Error(`Catalog references fdc_ids absent from SR Legacy: ${missing.join(", ")}`);
}

const badFoodkeeper = [...catalogById.entries()].filter(
  ([, e]) => e.foodkeeperId !== null && !foodkeeper.products.has(e.foodkeeperId),
);
if (badFoodkeeper.length) {
  throw new Error(
    `Catalog references unknown FoodKeeper products: ${badFoodkeeper
      .map(([id, e]) => `${id} -> ${e.foodkeeperId}`)
      .join(", ")}`,
  );
}

const ingredients: Ingredient[] = [];
for (const [id, entry] of catalogById) {
  const panel = entry.fdcId !== null ? panels.get(entry.fdcId) : undefined;
  const product = entry.foodkeeperId !== null ? foodkeeper.products.get(entry.foodkeeperId) : undefined;

  // Report panels that resolved to a food carrying none of our nutrients.
  if (panel && Object.keys(panel.values).length === 0) {
    console.warn(`  ! ${id}: fdc_id ${panel.fdc_id} has no nutrients from the panel`);
  }

  ingredients.push({
    id,
    name: entry.name,
    aliases: entry.aliases,
    category: entry.category,
    category_label: CATEGORY_LABELS[entry.category],
    diet: DIET_CLASS[id],
    ...(entry.note ? { note: entry.note } : {}),
    nutrition: panel
      ? {
          basis: "per 100 g",
          values: panel.values,
          labels: Object.fromEntries(
            Object.keys(panel.values).map((k) => [k, NUTRIENT_LABELS_ID[k] ?? k]),
          ),
          source: {
            dataset: "USDA FoodData Central — SR Legacy (2018-04)",
            fdc_id: panel.fdc_id,
            description_en: panel.description_en,
          },
        }
      : null,
    storage: product
      ? {
          slots: product.slots,
          source: {
            dataset: `USDA FSIS FoodKeeper (data version ${foodkeeper.version})`,
            product_id: product.product_id,
            name_en: product.name_en,
            category_en: product.category_en,
          },
        }
      : null,
  });
}

ingredients.sort((a, b) => a.id.localeCompare(b.id));

ensureDir(DATA_DIR);
const out = join(DATA_DIR, "ingredients.json");
await writeJson(out, {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  sources: [
    {
      dataset: "USDA FoodData Central — SR Legacy",
      release: "2018-04",
      url: "https://fdc.nal.usda.gov/download-datasets.html",
      license: "Public domain (U.S. federal government work)",
      provides: "nutrition",
    },
    {
      dataset: "USDA FSIS FoodKeeper",
      release: `data version ${foodkeeper.version}`,
      url: "https://catalog.data.gov/dataset/fsis-foodkeeper-data",
      license: "Public domain (U.S. federal government work)",
      provides: "storage",
    },
  ],
  notes: {
    id: "SCREAMING_SNAKE_CASE, derived from `name`. Stable primary key.",
    names: "`name`/`aliases`/`*_label` are Indonesian. Free-text `tips_en` is left in the source English rather than machine-translated.",
    coverage:
      "Curated for Indonesian home cooking. `nutrition: null` or `storage: null` means the source has no equivalent — see `note`.",
  },
  count: ingredients.length,
  ingredients,
});

const withNutrition = ingredients.filter((i) => i.nutrition).length;
const withStorage = ingredients.filter((i) => i.storage).length;
console.log(
  `\nWrote ${ingredients.length} ingredients -> ${out}` +
    `\n  nutrition: ${withNutrition}/${ingredients.length}` +
    `\n  storage:   ${withStorage}/${ingredients.length}`,
);
