// Demo regional surplus -> db/data/surplus.json
//
//   bun run data:surplus
//
// THIS IS SEED DATA, NOT A SOURCE OF TRUTH. Unlike ingredients and recipes,
// nothing upstream provides it: USDA and FoodKeeper describe food in general,
// and no open dataset says what Pasar Induk Kramat Jati has a glut of this
// week. Prices below are plausible 2026 wholesale figures for the demo, not
// observations. Wire this to a real market feed before the ranking is trusted
// — the shape is the deliverable here, not the numbers.
//
// Shelf life is NOT invented: it is read from the FoodKeeper data already in
// ingredients.json, so the "most perishable first" ordering is real even while
// the prices are illustrative.
import { join } from "node:path";
import { DATA_DIR, ensureDir, writeJson } from "./lib";
import { fridgeDays } from "./shelf-life";

/** The seven vegetables the brief targets, plus what a real glut looks like. */
const SURPLUS: {
  region: string;
  ingredient: string;
  price_idr_per_kg: number;
  quantity_kg: number;
}[] = [
  // Jakarta — the demo region. A leafy-greens glut: cheap and perishable,
  // which is exactly the case the app exists to solve.
  { region: "JAKARTA", ingredient: "KUBIS", price_idr_per_kg: 4000, quantity_kg: 1800 },
  { region: "JAKARTA", ingredient: "WORTEL", price_idr_per_kg: 7000, quantity_kg: 1200 },
  { region: "JAKARTA", ingredient: "SAWI_HIJAU", price_idr_per_kg: 3500, quantity_kg: 900 },
  { region: "JAKARTA", ingredient: "PAKCOY", price_idr_per_kg: 5000, quantity_kg: 750 },
  { region: "JAKARTA", ingredient: "SELADA", price_idr_per_kg: 9000, quantity_kg: 400 },
  { region: "JAKARTA", ingredient: "DAUN_BAWANG", price_idr_per_kg: 12000, quantity_kg: 300 },
  { region: "JAKARTA", ingredient: "CABAI_KERITING", price_idr_per_kg: 28000, quantity_kg: 250 },
  { region: "JAKARTA", ingredient: "TOMAT", price_idr_per_kg: 8000, quantity_kg: 600 },

  // Bandung — a second region, so "region" is exercised rather than assumed.
  { region: "BANDUNG", ingredient: "KENTANG", price_idr_per_kg: 9000, quantity_kg: 2000 },
  { region: "BANDUNG", ingredient: "KUBIS", price_idr_per_kg: 3000, quantity_kg: 2500 },
  { region: "BANDUNG", ingredient: "TOMAT", price_idr_per_kg: 6000, quantity_kg: 1500 },
  { region: "BANDUNG", ingredient: "BUNCIS", price_idr_per_kg: 11000, quantity_kg: 500 },
];

type IngredientJson = {
  id: string;
  name: string;
  storage: { slots: Record<string, { min_days: number | null; max_days: number | null }> } | null;
};

const file = Bun.file(join(DATA_DIR, "ingredients.json"));
if (!(await file.exists())) {
  console.error("Missing db/data/ingredients.json — run `bun run data:build` first.");
  process.exit(1);
}
const { ingredients } = (await file.json()) as { ingredients: IngredientJson[] };
const byId = new Map(ingredients.map((i) => [i.id, i]));

const rows = SURPLUS.map((entry) => {
  const item = byId.get(entry.ingredient);
  if (!item) {
    // A surplus row pointing at an ingredient we do not carry would seed a
    // dangling record link.
    throw new Error(`surplus references unknown ingredient: ${entry.ingredient}`);
  }
  return {
    id: `${entry.region}_${entry.ingredient}`,
    region: entry.region,
    ingredient: entry.ingredient,
    name: item.name,
    price_idr_per_kg: entry.price_idr_per_kg,
    quantity_kg: entry.quantity_kg,
    shelf_life_days: fridgeDays(item.storage),
  };
});

// Most perishable first, then cheapest — the ordering the brief asks for, so
// the file reads in priority order even before the ranker touches it.
rows.sort(
  (a, b) =>
    (a.shelf_life_days ?? Infinity) - (b.shelf_life_days ?? Infinity) ||
    a.price_idr_per_kg - b.price_idr_per_kg,
);

ensureDir(DATA_DIR);
const out = join(DATA_DIR, "surplus.json");
await writeJson(out, {
  schema_version: 1,
  demo_data: true,
  note:
    "Prices and quantities are illustrative demo values — no open dataset publishes regional surplus. " +
    "shelf_life_days is real, read from FoodKeeper via ingredients.json. Replace with a market feed before relying on the ranking.",
  regions: [...new Set(rows.map((r) => r.region))].sort(),
  count: rows.length,
  surplus: rows,
});

const noShelf = rows.filter((r) => r.shelf_life_days === null);
console.log(
  `Wrote ${rows.length} surplus rows -> ${out}` +
    `\n  regions: ${[...new Set(rows.map((r) => r.region))].join(", ")}` +
    (noShelf.length
      ? `\n  no numeric shelf life: ${noShelf.map((r) => r.ingredient).join(", ")}`
      : ""),
);
