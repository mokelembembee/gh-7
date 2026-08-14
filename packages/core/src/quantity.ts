// Ingredient amounts: reading them off a recipe line, and scaling them to the
// number of people actually eating.
//
// Parsed at index time (scripts/scraper/cookpad.ts) and scaled at render time,
// so both halves live here. Nothing in this file may reach for a database.
//
// WHAT WE STORE. The index holds the method now (docs/data.md), but amounts
// are still different in kind from it: "2 butir telur" parsed to {qty: 2,
// unit: butir, ingredient: TELUR_AYAM} is a normalised fact rather than the
// author's prose, which is exactly why it can be scaled to a headcount and
// `steps` cannot. The line's own wording, its qualifiers ("cincang halus",
// "untuk menumis") and its order are still dropped.

/** A quantity off one ingredient line. */
export type Amount = {
  /**
   * Lower bound, or the only value. Null when the line carries no number at
   * all — "Secukupnya garam", or a line we could not read.
   */
  qty: number | null;
  /** Upper bound for a range ("1-2 sdm"), else null. */
  qtyMax: number | null;
  /** Normalised unit, or null for a bare count ("2 telur"). */
  unit: string | null;
  /**
   * "Secukupnya" / "sesuai selera" — to taste.
   *
   * Distinct from a merely unparseable line, and the distinction matters:
   * salt to taste is *correct* at any headcount and must never be multiplied.
   * Scaling it to "5x secukupnya" would be nonsense printed with confidence.
   */
  toTaste: boolean;
};

export const UNPARSED: Amount = { qty: null, qtyMax: null, unit: null, toTaste: false };

/**
 * Units that count discrete things. Scaled amounts are rounded to a half here
 * — a fifth of an egg is not an instruction anyone can follow, and 2.5 siung
 * of garlic at least means something at the chopping board.
 */
const COUNT_UNITS: Record<string, string> = {
  butir: "butir",
  btr: "butir",
  buah: "buah",
  bh: "buah",
  biji: "biji",
  pcs: "buah",
  pc: "buah",
  siung: "siung",
  batang: "batang",
  btg: "batang",
  ikat: "ikat",
  lembar: "lembar",
  lbr: "lembar",
  lb: "lembar",
  potong: "potong",
  ptg: "potong",
  papan: "papan",
  bonggol: "bonggol",
  genggam: "genggam",
  ruas: "ruas",
  ekor: "ekor",
  iris: "iris",
  keping: "keping",
  piring: "piring",
  pack: "pack",
  pak: "pack",
  bungkus: "bungkus",
  sachet: "sachet",
};

/**
 * Units that measure. These scale continuously and round to something a
 * kitchen can actually read rather than to 3 decimals.
 */
const MEASURE_UNITS: Record<string, string> = {
  gram: "gram",
  gr: "gram",
  g: "gram",
  kg: "kg",
  kilogram: "kg",
  ml: "ml",
  mililiter: "ml",
  cc: "ml",
  liter: "liter",
  ltr: "liter",
  l: "liter",
  sdm: "sdm",
  sendok_makan: "sdm",
  sdt: "sdt",
  sendok_teh: "sdt",
  gelas: "gelas",
  cup: "gelas",
  cm: "cm",
};

const UNITS: Record<string, string> = { ...COUNT_UNITS, ...MEASURE_UNITS };

export function isCountUnit(unit: string | null): boolean {
  return unit !== null && Object.values(COUNT_UNITS).includes(unit);
}

// "secukupnya", "sesuai selera", "seperlunya" — all "as much as you need".
const TO_TASTE = /\b(secukupnya|sesuai\s+selera|seperlunya|sesukanya|opsional|optional)\b/i;

// Vulgar fractions people paste in from phone keyboards.
const VULGAR: Record<string, number> = {
  "½": 0.5,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "¼": 0.25,
  "¾": 0.75,
  "⅛": 0.125,
};

/** "1/2" -> 0.5, "1,5" -> 1.5, "½" -> 0.5, "2" -> 2. Null if not a number. */
function readNumber(raw: string): number | null {
  const text = raw.trim().replace(/^[±~]/, "");
  if (!text) return null;

  if (VULGAR[text] !== undefined) return VULGAR[text];

  // "1½"
  const mixed = text.match(/^(\d+)\s*([½⅓⅔¼¾⅛])$/);
  if (mixed) return Number(mixed[1]) + VULGAR[mixed[2]];

  // "1/2", "3/4"
  const fraction = text.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction) {
    const denominator = Number(fraction[2]);
    return denominator === 0 ? null : Number(fraction[1]) / denominator;
  }

  // "1,5" and "1.5" both mean one and a half here — Indonesian writes the
  // decimal comma, but plenty of recipes use a point.
  const decimal = text.match(/^\d+(?:[.,]\d+)?$/);
  if (decimal) return Number(text.replace(",", "."));

  return null;
}

/**
 * Read the amount off an ingredient line.
 *
 * Only ever looks at the front of the line: Cookpad lines are written
 * "<qty> <unit> <ingredient>", and a number further in belongs to a note
 * ("ukuran sedang (±300 gram)", "cabe rawit (atau sesuai selera)") rather than
 * to the amount. Grabbing the first number anywhere would read 300 gram of a
 * pakcoy the author measured as 3 bonggol.
 */
export function parseAmount(line: string): Amount {
  const text = line.trim();
  if (!text) return UNPARSED;
  // Checked before the number: "1 sdt minyak wijen (optional)" is still 1 sdt,
  // but a line that leads with "Secukupnya" has no amount to find.
  const leadsToTaste = /^\s*(secukupnya|sesuai\s+selera|seperlunya|sesukanya)/i.test(text);
  if (leadsToTaste) return { qty: null, qtyMax: null, unit: null, toTaste: true };

  const match = text.match(
    /^([±~]?\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?\s*[½⅓⅔¼¾⅛]?|[½⅓⅔¼¾⅛])\s*(?:-|–|s\/d|sampai)?\s*(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?)?\s*([A-Za-z]+)?/,
  );
  if (!match) {
    // No leading number. Trailing "secukupnya" still means to taste.
    return TO_TASTE.test(text) ? { qty: null, qtyMax: null, unit: null, toTaste: true } : UNPARSED;
  }

  const qty = readNumber(match[1]);
  if (qty === null) return UNPARSED;

  const qtyMax = match[2] ? readNumber(match[2]) : null;
  const word = match[3]?.toLowerCase();
  const unit = word ? (UNITS[word] ?? null) : null;

  return {
    qty,
    // A range whose upper bound is not above the lower is not a range.
    qtyMax: qtyMax !== null && qtyMax > qty ? qtyMax : null,
    unit,
    toTaste: false,
  };
}

/**
 * How many people a recipe as written feeds, or null when it does not say.
 *
 * `servings` is the author's free text and comes in 89 shapes across the
 * index. Only portion words count: "6 porsi" and "4 orang" are people, while
 * "35 pcs" is a count of fritters and "1 piring" is a plate — reading those as
 * a headcount would scale a batch of 35 otak-otak by five. When it cannot be
 * read the caller must not scale rather than guess a base.
 */
const SERVING_WORDS = /\b(porsi|orang|sajian|serving|servings|people|person)\b/i;

export function parseServings(text: string | null | undefined): number | null {
  if (!text) return null;
  if (!SERVING_WORDS.test(text)) return null;

  // "3 - 4 orang" and "2-3 orang": take the lower bound. Cooking short is
  // recoverable at the table; the alternative is buying for people who are not
  // coming.
  const match = text.match(/(\d+(?:[.,]\d+)?)\s*(?:-|–|s\/d|sampai)?\s*(?:\d+(?:[.,]\d+)?)?/);
  const base = match ? readNumber(match[1]) : null;
  return base !== null && base > 0 ? base : null;
}

/** Kitchen-readable rounding: halves for things you count, sense for the rest. */
function roundQty(value: number, unit: string | null): number {
  if (isCountUnit(unit) || unit === null) {
    // Never round a needed ingredient away to zero.
    return Math.max(0.5, Math.round(value * 2) / 2);
  }
  if (value >= 100) return Math.round(value / 10) * 10; // 375 ml -> 380
  if (value >= 10) return Math.round(value);
  return Math.round(value * 4) / 4; // 1.375 sdt -> 1.25
}

/**
 * Scale an amount by `factor` (eaters / base servings).
 *
 * To-taste and unreadable amounts pass through untouched — that is the point
 * of tracking them separately rather than defaulting them to a number.
 */
export function scaleAmount(amount: Amount, factor: number): Amount {
  if (amount.toTaste || amount.qty === null || !Number.isFinite(factor) || factor <= 0) {
    return amount;
  }
  return {
    ...amount,
    qty: roundQty(amount.qty * factor, amount.unit),
    qtyMax: amount.qtyMax === null ? null : roundQty(amount.qtyMax * factor, amount.unit),
  };
}

const FRACTION_LABEL: Record<number, string> = { 0.25: "¼", 0.5: "½", 0.75: "¾" };

/** "2½ siung", "380 ml", "secukupnya". */
export function formatQty(amount: Amount): string {
  if (amount.toTaste) return "secukupnya";
  if (amount.qty === null) return "";

  const one = (value: number) => {
    const whole = Math.floor(value);
    const rest = Math.round((value - whole) * 100) / 100;
    const label = FRACTION_LABEL[rest];
    if (label) return whole === 0 ? label : `${whole}${label}`;
    return String(Math.round(value * 100) / 100);
  };

  const size =
    amount.qtyMax === null ? one(amount.qty) : `${one(amount.qty)}-${one(amount.qtyMax)}`;
  return amount.unit ? `${size} ${amount.unit}` : size;
}

/**
 * The factor to scale a recipe by, or null when we must not.
 *
 * Null when the recipe never said what it serves — the honest answer, since
 * the alternative is inventing a base and multiplying against it.
 */
export function scaleFactor(baseServings: number | null, eaters: number): number | null {
  if (baseServings === null || baseServings <= 0 || eaters <= 0) return null;
  return eaters / baseServings;
}
