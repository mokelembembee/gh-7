// bun test src/lib
import { expect, test } from "bun:test";
import {
  DURABLE_OFFSET_HOURS,
  dropClock,
  ethyleneWarning,
  harvestAt,
  harvestOffsetHours,
  type HarvestItem,
} from "./harvest";

const item = (ingredient: string, shelfLifeDays: number | null): HarvestItem => ({
  ingredient,
  name: ingredient.toLowerCase(),
  shelfLifeDays,
});

// Real values out of the seeded catalog (FoodKeeper via scripts/scraper), not
// invented ones. The point of naming them here is that the fragile/durable split
// this app leans on has to hold for the ingredients it actually sells.
const PAKCOY = item("PAKCOY", 3);
const SAWI_HIJAU = item("SAWI_HIJAU", 4);
const CABAI = item("CABAI_KERITING", 7);
const KUBIS = item("KUBIS", 14);
const SELADA = item("SELADA", 14);
const WORTEL = item("WORTEL", 21);
const TOMAT = item("TOMAT", null);

// --- offsets ---------------------------------------------------------------

test("shelf life maps to a band, and the bands are inclusive at the edge", () => {
  expect(harvestOffsetHours(3)).toBe(-3);
  expect(harvestOffsetHours(4)).toBe(-12);
  expect(harvestOffsetHours(7)).toBe(-12);
  expect(harvestOffsetHours(8)).toBe(DURABLE_OFFSET_HOURS);
  expect(harvestOffsetHours(21)).toBe(DURABLE_OFFSET_HOURS);
});

test("unknown shelf life is unknown, not durable", () => {
  // The tempting bug: `?? 999` somewhere upstream, and tomat quietly becomes
  // hardy. Null has to survive all the way to the caller.
  expect(harvestOffsetHours(null)).toBeNull();
});

// --- the clock -------------------------------------------------------------

test("THE TRAP: one fragile item in a durable box pulls the clock to -3", () => {
  // This is the whole reason dropClock exists, and the exact case `math::min`
  // gets wrong — min(-26,-26,-26,-3) = -26 would schedule the harvest a day
  // early and wilt the pakcoy. A regression here is silent and ships.
  const plan = dropClock([KUBIS, WORTEL, SELADA, PAKCOY]);
  expect(plan.dropMinusHours).toBe(-3);
  expect(plan.setBy?.ingredient).toBe("PAKCOY");
});

test("the fragile item decides no matter where it sits in the box", () => {
  expect(dropClock([PAKCOY, KUBIS, WORTEL]).dropMinusHours).toBe(-3);
  expect(dropClock([KUBIS, PAKCOY, WORTEL]).dropMinusHours).toBe(-3);
  expect(dropClock([KUBIS, WORTEL, PAKCOY]).dropMinusHours).toBe(-3);
});

test("an all-durable box harvests the day before", () => {
  const plan = dropClock([KUBIS, WORTEL, SELADA]);
  expect(plan.dropMinusHours).toBe(DURABLE_OFFSET_HOURS);
  expect(plan.unknown).toEqual([]);
});

test("selada is durable here — the catalog decides, not the folklore", () => {
  // Worth pinning: lettuce reads as the fragile one, and FoodKeeper gives it 14
  // days, same as kubis. Any rule that hardcodes a guess per ingredient instead
  // of reading shelf_life_days gets this backwards.
  expect(harvestOffsetHours(SELADA.shelfLifeDays)).toBe(DURABLE_OFFSET_HOURS);
  expect(dropClock([KUBIS, SELADA]).dropMinusHours).toBe(DURABLE_OFFSET_HOURS);
});

test("mid-band items sit between the two extremes", () => {
  expect(dropClock([KUBIS, CABAI]).dropMinusHours).toBe(-12);
  expect(dropClock([SAWI_HIJAU, CABAI]).dropMinusHours).toBe(-12);
  expect(dropClock([SAWI_HIJAU, CABAI, PAKCOY]).dropMinusHours).toBe(-3);
});

test("unknown shelf life is reported, not silently folded into the clock", () => {
  const plan = dropClock([KUBIS, TOMAT]);
  // tomat must not move the clock in either direction...
  expect(plan.dropMinusHours).toBe(DURABLE_OFFSET_HOURS);
  expect(plan.setBy?.ingredient).toBe("KUBIS");
  // ...but the card has to be able to say we do not know about it.
  expect(plan.unknown.map((u) => u.ingredient)).toEqual(["TOMAT"]);
});

test("a box we know nothing about has no clock at all", () => {
  const plan = dropClock([TOMAT]);
  expect(plan.dropMinusHours).toBeNull();
  expect(plan.setBy).toBeNull();
  expect(harvestAt(new Date("2026-07-18T08:00:00Z"), plan)).toBeNull();
});

test("an empty drop has no clock", () => {
  expect(dropClock([]).dropMinusHours).toBeNull();
});

// --- harvestAt -------------------------------------------------------------

test("harvestAt turns the offset into an instant", () => {
  const drop = new Date("2026-07-18T08:00:00Z"); // Saturday 08:00
  // -26h => Friday 06:00, the card's own example.
  expect(harvestAt(drop, dropClock([KUBIS, WORTEL]))?.toISOString()).toBe(
    "2026-07-17T06:00:00.000Z",
  );
  // -3h => Saturday 05:00, same morning.
  expect(harvestAt(drop, dropClock([KUBIS, PAKCOY]))?.toISOString()).toBe(
    "2026-07-18T05:00:00.000Z",
  );
});

// --- ethylene --------------------------------------------------------------

test("no warning when the box is only leaves", () => {
  expect(ethyleneWarning([KUBIS, SELADA, PAKCOY])).toBeNull();
});

test("no warning when the box is only producers", () => {
  expect(ethyleneWarning([TOMAT, item("PISANG", 3)])).toBeNull();
});

test("warns, and names both sides, when the pair is in one box", () => {
  const warning = ethyleneWarning([KUBIS, TOMAT, WORTEL]);
  expect(warning?.producers.map((p) => p.ingredient)).toEqual(["TOMAT"]);
  expect(warning?.sensitive.map((s) => s.ingredient)).toEqual(["KUBIS", "WORTEL"]);
});

test("an ingredient in neither list is not a warning", () => {
  expect(ethyleneWarning([item("BERAS", 730), item("GARAM", null)])).toBeNull();
});
