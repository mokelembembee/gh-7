// Parses FSIS FoodKeeper into per-product storage lives.
//
// Source shape is a spreadsheet export: sheets -> rows -> arrays of
// single-key cell objects, which we flatten back into plain records.
import { join } from "node:path";
import { CACHE_DIR } from "./lib";

export type StorageSlot = {
  min: number | null;
  max: number | null;
  /** Raw FoodKeeper unit, kept so downstream can re-render it differently. */
  metric: string;
  label: string;
  /** Indonesian human-readable duration, e.g. "3-8 minggu". */
  text: string;
  min_days: number | null;
  max_days: number | null;
  tips_en?: string;
};

export type FoodkeeperProduct = {
  product_id: number;
  name_en: string;
  category_en: string;
  slots: Record<string, StorageSlot>;
};

// FoodKeeper measures some products from the date of purchase (DOP) rather
// than from opening — the distinction matters for an expiry tracker, so both
// are preserved rather than collapsed.
const SLOTS: { key: string; prefix: string; label: string; tipsField?: string }[] = [
  { key: "pantry", prefix: "Pantry", label: "Suhu ruang", tipsField: "Pantry_tips" },
  {
    key: "pantry_after_opening",
    prefix: "Pantry_After_Opening",
    label: "Suhu ruang setelah dibuka",
  },
  {
    key: "pantry_from_purchase",
    prefix: "DOP_Pantry",
    label: "Suhu ruang sejak dibeli",
    tipsField: "DOP_Pantry_tips",
  },
  { key: "refrigerate", prefix: "Refrigerate", label: "Kulkas", tipsField: "Refrigerate_tips" },
  {
    key: "refrigerate_after_opening",
    prefix: "Refrigerate_After_Opening",
    label: "Kulkas setelah dibuka",
  },
  {
    key: "refrigerate_after_thawing",
    prefix: "Refrigerate_After_Thawing",
    label: "Kulkas setelah dicairkan",
  },
  {
    key: "refrigerate_from_purchase",
    prefix: "DOP_Refrigerate",
    label: "Kulkas sejak dibeli",
    tipsField: "DOP_Refrigerate_tips",
  },
  { key: "freeze", prefix: "Freeze", label: "Freezer", tipsField: "Freeze_Tips" },
  {
    key: "freeze_from_purchase",
    prefix: "DOP_Freeze",
    label: "Freezer sejak dibeli",
    tipsField: "DOP_Freeze_Tips",
  },
];

const DAYS_PER: Record<string, number> = {
  Hours: 1 / 24,
  Days: 1,
  Weeks: 7,
  Months: 30,
  Year: 365,
  Years: 365,
};

const UNIT_ID: Record<string, string> = {
  Hours: "jam",
  Days: "hari",
  Weeks: "minggu",
  Months: "bulan",
  Year: "tahun",
  Years: "tahun",
};

// Metrics that carry no number — FoodKeeper uses the unit column itself to
// express the rule.
const PHRASE_ID: Record<string, string> = {
  Indefinitely: "Tidak terbatas",
  "Not Recommended": "Tidak disarankan",
  "Package use-by date": "Ikuti tanggal kedaluwarsa kemasan",
  "When Ripe": "Sampai matang",
};

type RawRecord = Record<string, string | number | null>;

function flattenRow(row: Record<string, unknown>[]): RawRecord {
  return Object.assign({}, ...row) as RawRecord;
}

function num(value: string | number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: string | number | null | undefined): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function buildSlot(
  product: RawRecord,
  slot: (typeof SLOTS)[number],
): StorageSlot | null {
  const metric = str(product[`${slot.prefix}_Metric`]);
  if (!metric) return null;

  const min = num(product[`${slot.prefix}_Min`]);
  const max = num(product[`${slot.prefix}_Max`]);
  const tips = slot.tipsField ? str(product[slot.tipsField]) : null;

  const phrase = PHRASE_ID[metric];
  const unit = UNIT_ID[metric];
  let text: string;
  if (phrase) {
    text = phrase;
  } else if (unit && min !== null) {
    // FoodKeeper leaves Max empty when the range is a single value.
    text = max !== null && max !== min ? `${min}-${max} ${unit}` : `${min} ${unit}`;
  } else {
    text = metric;
  }

  const perDay = DAYS_PER[metric];
  const toDays = (value: number | null) =>
    perDay !== undefined && value !== null ? Math.round(value * perDay * 100) / 100 : null;

  return {
    min,
    max,
    metric,
    label: slot.label,
    text,
    min_days: toDays(min),
    max_days: toDays(max ?? min),
    ...(tips ? { tips_en: tips } : {}),
  };
}

export type FoodkeeperData = {
  products: Map<number, FoodkeeperProduct>;
  version: string | null;
};

export async function loadFoodkeeper(): Promise<FoodkeeperData> {
  const file = Bun.file(join(CACHE_DIR, "foodkeeper.json"));
  if (!(await file.exists())) {
    throw new Error("Missing .cache/foodkeeper.json — run `bun run data:download` first.");
  }
  const raw = (await file.json()) as {
    sheets: { name: string; data: Record<string, unknown>[][] }[];
  };
  const sheets = new Map(raw.sheets.map((s) => [s.name, s.data]));

  const categoryRows = sheets.get("Category");
  const productRows = sheets.get("Product");
  if (!categoryRows || !productRows) {
    throw new Error("FoodKeeper JSON is missing the Category or Product sheet.");
  }

  const categories = new Map<number, string>();
  for (const row of categoryRows) {
    const category = flattenRow(row);
    const id = num(category.ID);
    const name = str(category.Category_Name);
    if (id === null || !name) continue;
    const sub = str(category.Subcategory_Name);
    categories.set(id, sub ? `${name}/${sub}` : name);
  }

  const products = new Map<number, FoodkeeperProduct>();
  for (const row of productRows) {
    const product = flattenRow(row);
    const id = num(product.ID);
    const name = str(product.Name);
    if (id === null || !name) continue;

    const subtitle = str(product.Name_subtitle);
    const slots: Record<string, StorageSlot> = {};
    for (const slot of SLOTS) {
      const built = buildSlot(product, slot);
      if (built) slots[slot.key] = built;
    }

    products.set(id, {
      product_id: id,
      name_en: subtitle ? `${name} (${subtitle})` : name,
      category_en: categories.get(num(product.Category_ID) ?? -1) ?? "Unknown",
      slots,
    });
  }

  // The Version sheet is a changelog. The edition is the row flagged
  // Current_Version — not FSIS_Approved_Flag, which is set only on a stale 2015
  // row and would report version 108 for a 2018 file.
  const versionRows = (sheets.get("Version") ?? []).map(flattenRow);
  const current =
    versionRows.find((v) => str(v.Current_Version)?.toLowerCase() === "yes") ??
    versionRows.reduce<RawRecord | null>(
      (best, v) =>
        (num(v.Data_Version_Number) ?? -1) > (num(best?.Data_Version_Number) ?? -1) ? v : best,
      null,
    );
  const versionNumber = current ? num(current.Data_Version_Number) : null;
  const version = versionNumber === null ? null : `${versionNumber}`;

  return { products, version };
}
