// bun test src/lib
import { expect, test } from "bun:test";
import {
  basketCouriers,
  basketTotal,
  inspectBasket,
  lineTotal,
  shortfalls,
  type BasketLine,
} from "./basket";
import type { CourierId } from "./expedition";

// Shaped from the seeded demo shops, so these pin the real thing: Pasar Induk
// offers AMBIL_SENDIRI/INSTAN/SAMEDAY/JNE_REG, and the shelf-life guard already
// dropped JNE_REG from their pakcoy (3 days vs 3 days in transit).
const line = (over: Partial<BasketLine> & { ingredient: string }): BasketLine => ({
  name: over.ingredient.toLowerCase(),
  qtyKg: 1,
  priceIdrPerKg: 4000,
  shelfLifeDays: 14,
  couriers: ["AMBIL_SENDIRI", "INSTAN", "SAMEDAY", "JNE_REG"] as CourierId[],
  remainingKg: 100,
  ...over,
});

const KUBIS = line({ ingredient: "KUBIS", priceIdrPerKg: 4000, shelfLifeDays: 14 });
const PAKCOY = line({
  ingredient: "PAKCOY",
  priceIdrPerKg: 5000,
  shelfLifeDays: 3,
  couriers: ["AMBIL_SENDIRI", "INSTAN", "SAMEDAY"] as CourierId[],
});

// --- money ------------------------------------------------------------------

test("a line rounds to whole rupiah", () => {
  // 0.3 * 4000 is 1200.0000000000002 in binary floating point. The schema
  // asserts math::round of the same product, so this must round identically or
  // the database rejects a basket the UI called fine.
  expect(lineTotal({ qtyKg: 0.3, priceIdrPerKg: 4000 })).toBe(1200);
  expect(lineTotal({ qtyKg: 1.25, priceIdrPerKg: 4000 })).toBe(5000);
  expect(lineTotal({ qtyKg: 0.15, priceIdrPerKg: 28000 })).toBe(4200);
});

test("the total is the sum of rounded lines, not a rounded sum", () => {
  const lines = [
    { ...KUBIS, qtyKg: 0.3 },
    { ...PAKCOY, qtyKg: 0.3 },
  ];
  // 1200 + 1500 — each line is what the schema will store, so the total has to
  // be their sum or the receipt disagrees with the database.
  expect(basketTotal(lines)).toBe(2700);
});

test("an empty basket costs nothing", () => {
  expect(basketTotal([])).toBe(0);
});

// --- couriers ---------------------------------------------------------------

test("one item offers that item's couriers", () => {
  expect(basketCouriers([KUBIS]).available.map((c) => c.id)).toEqual([
    "AMBIL_SENDIRI",
    "INSTAN",
    "SAMEDAY",
    "JNE_REG",
  ]);
  expect(basketCouriers([KUBIS]).constrainedBy).toBeNull();
});

test("THE RULE: the most fragile item decides for the whole bag", () => {
  // Kubis alone could go JNE Reguler. Put one pakcoy in the bag and it cannot —
  // there is one delivery, and it has to beat the shortest clock in it.
  const both = basketCouriers([KUBIS, PAKCOY]);
  expect(both.available.map((c) => c.id)).toEqual(["AMBIL_SENDIRI", "INSTAN", "SAMEDAY"]);
  expect(both.constrainedBy?.ingredient).toBe("PAKCOY");
});

test("order in the bag does not change the answer", () => {
  expect(basketCouriers([PAKCOY, KUBIS]).available.map((c) => c.id)).toEqual(
    basketCouriers([KUBIS, PAKCOY]).available.map((c) => c.id),
  );
  expect(basketCouriers([PAKCOY, KUBIS]).constrainedBy?.ingredient).toBe("PAKCOY");
});

test("nothing is 'constrained by' when nothing was narrowed", () => {
  // Two equally hardy things: blaming one of them would be a fabricated
  // explanation for a list that never shrank.
  expect(basketCouriers([KUBIS, { ...KUBIS, ingredient: "WORTEL" }]).constrainedBy).toBeNull();
});

test("options stay in COURIERS order, not basket order", () => {
  const wrong = line({ ingredient: "X", couriers: ["JNE_REG", "AMBIL_SENDIRI"] as CourierId[] });
  expect(basketCouriers([wrong]).available.map((c) => c.id)).toEqual(["AMBIL_SENDIRI", "JNE_REG"]);
});

test("an empty basket has no couriers and blames nobody", () => {
  expect(basketCouriers([])).toEqual({ available: [], constrainedBy: null });
});

// --- stock ------------------------------------------------------------------

test("a line within stock is no shortfall", () => {
  expect(shortfalls([{ ...KUBIS, qtyKg: 2, remainingKg: 2 }])).toEqual([]);
});

test("asking for more than is left is reported with both numbers", () => {
  const short = shortfalls([{ ...KUBIS, qtyKg: 5, remainingKg: 2.5 }]);
  expect(short).toEqual([{ ingredient: "KUBIS", name: "kubis", wantKg: 5, remainingKg: 2.5 }]);
});

// --- the verdict ------------------------------------------------------------

test("a good basket is ok and has no problem", () => {
  const verdict = inspectBasket([{ ...KUBIS, qtyKg: 2 }], "JNE_REG");
  expect(verdict.ok).toBe(true);
  expect(verdict.problem).toBeNull();
  expect(verdict.total).toBe(8000);
});

test("a courier the bag cannot use names the item that blocked it", () => {
  const verdict = inspectBasket([KUBIS, PAKCOY], "JNE_REG");
  expect(verdict.ok).toBe(false);
  expect(verdict.problem).toContain("pakcoy");
});

test("the courier problem outranks the shortfall", () => {
  // Both are wrong here. Telling someone they are 3kg short while their delivery
  // method is impossible answers the wrong question.
  const verdict = inspectBasket([KUBIS, { ...PAKCOY, qtyKg: 5, remainingKg: 2 }], "JNE_REG");
  expect(verdict.problem).toContain("pakcoy");
  expect(verdict.problem).not.toContain("you asked for");
});

test("a shortfall is reported once the courier is viable", () => {
  const verdict = inspectBasket([{ ...KUBIS, qtyKg: 5, remainingKg: 2 }], "INSTAN");
  expect(verdict.ok).toBe(false);
  expect(verdict.problem).toContain("you asked for");
  expect(verdict.shortfalls).toHaveLength(1);
});

test("an empty basket and a missing courier each say so", () => {
  expect(inspectBasket([], "INSTAN").problem).toBe("Your basket is empty.");
  expect(inspectBasket([KUBIS], null).problem).toBe("Pick a delivery method first.");
});
