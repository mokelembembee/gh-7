// bun test src/lib
//
// Every line below is a real one, copied off the recipes this app indexes.
// Indonesian recipe lines are not "<number> <gram> <thing>": they count in
// siung, butir, papan, bonggol and genggam, they write halves as 1/2, and they
// say "secukupnya" and mean it.
import { expect, test } from "bun:test";
import {
  formatQty,
  parseAmount,
  parseServings,
  scaleAmount,
  scaleFactor,
  type Amount,
} from "./quantity";

const amt = (qty: number | null, unit: string | null, extra: Partial<Amount> = {}): Amount => ({
  qty,
  qtyMax: null,
  unit,
  toTaste: false,
  ...extra,
});

test("reads plain metric amounts", () => {
  expect(parseAmount("150 ml Air")).toEqual(amt(150, "ml"));
  expect(parseAmount("80 gram jamur kuping kering")).toEqual(amt(80, "gram"));
  expect(parseAmount("200 gram kubis")).toEqual(amt(200, "gram"));
});

test("reads the units Indonesian recipes actually count in", () => {
  expect(parseAmount("2 siung Bawang putih")).toEqual(amt(2, "siung"));
  expect(parseAmount("2 butir Telur")).toEqual(amt(2, "butir"));
  expect(parseAmount("1 papan tempe")).toEqual(amt(1, "papan"));
  expect(parseAmount("2 genggam toge")).toEqual(amt(2, "genggam"));
  expect(parseAmount("1 ikat Sayur Pakcoy")).toEqual(amt(1, "ikat"));
  expect(parseAmount("4 potong tahu goreng")).toEqual(amt(4, "potong"));
  expect(parseAmount("1 cm kencur")).toEqual(amt(1, "cm"));
});

test("normalises the abbreviations", () => {
  expect(parseAmount("5 btr bawang merah")).toEqual(amt(5, "butir"));
  expect(parseAmount("5 lbr sawi putih")).toEqual(amt(5, "lembar"));
  expect(parseAmount("5 bh pentol")).toEqual(amt(5, "buah"));
  expect(parseAmount("2 pcs cabe merah besar")).toEqual(amt(2, "buah"));
  expect(parseAmount("1 sdm bumbu pecel instan")).toEqual(amt(1, "sdm"));
});

test("reads fractions", () => {
  expect(parseAmount("1/2 sdt Garam")).toEqual(amt(0.5, "sdt"));
  expect(parseAmount("1/4 sdt Lada bubuk")).toEqual(amt(0.25, "sdt"));
  expect(parseAmount("½ sdt garam")).toEqual(amt(0.5, "sdt"));
  expect(parseAmount("1½ sdm kecap")).toEqual(amt(1.5, "sdm"));
  expect(parseAmount("1,5 liter air")).toEqual(amt(1.5, "liter"));
});

test("reads a range as a range", () => {
  expect(parseAmount("1-2 sdm minyak")).toEqual(amt(1, "sdm", { qtyMax: 2 }));
  expect(parseAmount("3 - 4 buah tomat")).toEqual(amt(3, "buah", { qtyMax: 4 }));
});

test("`secukupnya` is to taste and is NOT a quantity", () => {
  // Multiplying "salt to taste" by five would be nonsense stated confidently.
  expect(parseAmount("Secukupnya Minyak Goreng")).toEqual(amt(null, null, { toTaste: true }));
  expect(parseAmount("secukupnya Air es")).toEqual(amt(null, null, { toTaste: true }));
  // One line, four ingredients — still to taste.
  expect(parseAmount("Secukupnya garam, gula, lada, dan penyedap")).toEqual(
    amt(null, null, { toTaste: true }),
  );
});

test("ignores numbers that belong to a note, not the amount", () => {
  // The author measured pakcoy in bonggol; the 300 gram is an aside. Taking
  // the first number anywhere in the line would read this as 300 gram.
  expect(parseAmount("3 bonggol pakchoy ukuran sedang (±300 gram)")).toEqual(amt(3, "bonggol"));
  expect(parseAmount("4 siung bawang putih, cincang halus")).toEqual(amt(4, "siung"));
  expect(parseAmount("500 ml air untuk merebus")).toEqual(amt(500, "ml"));
  // "(optional)" qualifies the ingredient, not the amount — 1 sdt still stands.
  expect(parseAmount("1 sdt minyak wijen (optional)")).toEqual(amt(1, "sdt"));
  expect(parseAmount("2 biji cabe rawit (atau sesuai selera)")).toEqual(amt(2, "biji"));
});

test("a line with no amount stays empty rather than inventing one", () => {
  expect(parseAmount(" untuk menumis")).toEqual(amt(null, null));
  expect(parseAmount("")).toEqual(amt(null, null));
  expect(parseAmount("Minyak goreng untuk menumis")).toEqual(amt(null, null));
});

test("an unknown unit keeps the number and drops the word", () => {
  const parsed = parseAmount("3 jumput ketumbar");
  expect(parsed.qty).toBe(3);
  expect(parsed.unit).toBeNull();
});

// --- servings --------------------------------------------------------------

test("reads a headcount only from portion words", () => {
  expect(parseServings("6 porsi")).toBe(6);
  expect(parseServings("4 orang")).toBe(4);
  expect(parseServings("1 porsi")).toBe(1);
});

test("a range of eaters takes the lower bound", () => {
  expect(parseServings("3 - 4 orang")).toBe(3);
  expect(parseServings("2-3 orang")).toBe(2);
  expect(parseServings("4-5 orang")).toBe(4);
});

test("refuses to read a batch count as a headcount", () => {
  // 35 otak-otak is not 35 people. Scaling that by five would buy fish for a
  // wedding.
  expect(parseServings("35 pcs")).toBeNull();
  expect(parseServings("1 piring")).toBeNull();
  expect(parseServings("12 buah")).toBeNull();
  expect(parseServings(null)).toBeNull();
  expect(parseServings(undefined)).toBeNull();
  expect(parseServings("")).toBeNull();
});

// --- scaling ---------------------------------------------------------------

test("scaleFactor refuses when the recipe never said what it serves", () => {
  expect(scaleFactor(4, 8)).toBe(2);
  expect(scaleFactor(6, 3)).toBe(0.5);
  // No base => do not scale. Inventing one is how you multiply a guess.
  expect(scaleFactor(null, 5)).toBeNull();
  expect(scaleFactor(0, 5)).toBeNull();
  expect(scaleFactor(4, 0)).toBeNull();
});

test("scales measures continuously", () => {
  expect(scaleAmount(amt(150, "ml"), 2).qty).toBe(300);
  expect(scaleAmount(amt(200, "gram"), 2.5).qty).toBe(500);
  expect(scaleAmount(amt(1, "sdt"), 2.5).qty).toBe(2.5);
});

test("scales counts to halves — a fifth of an egg is not an instruction", () => {
  expect(scaleAmount(amt(2, "butir"), 1.25).qty).toBe(2.5);
  expect(scaleAmount(amt(3, "siung"), 1.6).qty).toBe(5);
  // Never rounds a needed ingredient down to nothing.
  expect(scaleAmount(amt(1, "buah"), 0.1).qty).toBe(0.5);
});

test("scaling leaves to-taste and unreadable amounts alone", () => {
  const taste = amt(null, null, { toTaste: true });
  expect(scaleAmount(taste, 5)).toEqual(taste);
  const unknown = amt(null, null);
  expect(scaleAmount(unknown, 5)).toEqual(unknown);
});

test("scales both ends of a range", () => {
  const scaled = scaleAmount(amt(1, "sdm", { qtyMax: 2 }), 3);
  expect(scaled.qty).toBe(3);
  expect(scaled.qtyMax).toBe(6);
});

test("formats the way a kitchen reads", () => {
  expect(formatQty(amt(2, "siung"))).toBe("2 siung");
  expect(formatQty(amt(2.5, "butir"))).toBe("2½ butir");
  expect(formatQty(amt(0.5, "sdt"))).toBe("½ sdt");
  expect(formatQty(amt(0.25, "sdt"))).toBe("¼ sdt");
  expect(formatQty(amt(380, "ml"))).toBe("380 ml");
  expect(formatQty(amt(3, null))).toBe("3");
  expect(formatQty(amt(1, "sdm", { qtyMax: 2 }))).toBe("1-2 sdm");
  expect(formatQty(amt(null, null, { toTaste: true }))).toBe("secukupnya");
  expect(formatQty(amt(null, null))).toBe("");
});

test("end to end: a 4-porsi recipe for 6 eaters", () => {
  const factor = scaleFactor(parseServings("4 porsi"), 6)!;
  expect(factor).toBe(1.5);
  const show = (line: string) => formatQty(scaleAmount(parseAmount(line), factor));
  expect(show("200 gram kubis")).toBe("300 gram");
  expect(show("2 butir Telur")).toBe("3 butir");
  // ½ sdt x 1.5 = ¾ — rendered as a fraction a cook can measure, not "0.75".
  expect(show("1/2 sdt Garam")).toBe("¾ sdt");
  expect(show("3 siung bawang putih, cincang halus")).toBe("4½ siung");
  expect(show("Secukupnya Minyak Goreng")).toBe("secukupnya");
});
