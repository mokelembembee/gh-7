// Pulls a fixed nutrient panel (per 100 g) out of USDA FoodData Central
// SR Legacy.
//
// food_nutrient.csv is ~36 MB / 700k rows, so it is streamed through the CSV
// reader and filtered against the requested fdc_ids rather than parsed into an
// array first.
import { join } from "node:path";
import { CACHE_DIR, csvEach, round2 } from "./lib";

// nutrient_id -> output key, in nutrition-label order. IDs verified against
// sr_legacy/nutrient.csv; units are whatever that file declares, hence the key
// suffixes. Declaration order is also the emitted key order (see PANEL_ORDER),
// so output stays stable across runs instead of following CSV row order.
const PANEL: Record<number, string> = {
  1008: "energy_kcal",
  1003: "protein_g",
  1004: "fat_g",
  1258: "saturated_fat_g",
  1005: "carbohydrate_g",
  1079: "fiber_g",
  2000: "sugar_g",
  1093: "sodium_mg",
  1087: "calcium_mg",
  1089: "iron_mg",
  1092: "potassium_mg",
  1106: "vitamin_a_rae_ug",
  1162: "vitamin_c_mg",
  1253: "cholesterol_mg",
};

const PANEL_ORDER: string[] = Object.values(PANEL);

export const NUTRIENT_LABELS_ID: Record<string, string> = {
  energy_kcal: "Energi (kkal)",
  protein_g: "Protein (g)",
  fat_g: "Lemak total (g)",
  saturated_fat_g: "Lemak jenuh (g)",
  carbohydrate_g: "Karbohidrat (g)",
  fiber_g: "Serat (g)",
  sugar_g: "Gula (g)",
  sodium_mg: "Natrium (mg)",
  calcium_mg: "Kalsium (mg)",
  iron_mg: "Zat besi (mg)",
  potassium_mg: "Kalium (mg)",
  vitamin_a_rae_ug: "Vitamin A (mcg RAE)",
  vitamin_c_mg: "Vitamin C (mg)",
  cholesterol_mg: "Kolesterol (mg)",
};

export type NutritionPanel = {
  fdc_id: number;
  description_en: string;
  values: Record<string, number>;
};

async function readCsv(name: string): Promise<string> {
  const file = Bun.file(join(CACHE_DIR, "sr_legacy", name));
  if (!(await file.exists())) {
    throw new Error(`Missing .cache/sr_legacy/${name} — run \`bun run data:download\` first.`);
  }
  return file.text();
}

/** Reads only the requested foods; unknown ids are reported to the caller. */
export async function loadNutrition(
  fdcIds: Set<number>,
): Promise<{ panels: Map<number, NutritionPanel>; missing: number[] }> {
  const panels = new Map<number, NutritionPanel>();

  const foodCsv = await readCsv("food.csv");
  let header = true;
  csvEach(foodCsv, (row) => {
    if (header) {
      header = false;
      return;
    }
    const fdcId = Number(row[0]);
    if (!fdcIds.has(fdcId)) return;
    panels.set(fdcId, { fdc_id: fdcId, description_en: row[2], values: {} });
  });

  const nutrientCsv = await readCsv("food_nutrient.csv");
  header = true;
  csvEach(nutrientCsv, (row) => {
    if (header) {
      header = false;
      return;
    }
    const fdcId = Number(row[1]);
    const panel = panels.get(fdcId);
    if (!panel) return;
    const key = PANEL[Number(row[2])];
    if (!key) return;
    const amount = Number(row[3]);
    if (Number.isFinite(amount)) panel.values[key] = round2(amount);
  });

  for (const panel of panels.values()) {
    panel.values = Object.fromEntries(
      PANEL_ORDER.filter((key) => key in panel.values).map((key) => [key, panel.values[key]]),
    );
  }

  const missing = [...fdcIds].filter((id) => !panels.has(id));
  return { panels, missing };
}
