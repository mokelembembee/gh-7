// bun test src/lib
import { expect, test } from "bun:test";
import {
  COURIERS,
  COURIER_BY_ID,
  canCarry,
  courierOptions,
  fastestCourier,
  isCourierId,
  shelfLifeUnknown,
  shippableCouriers,
  type CourierId,
} from "./expedition";

// The shelf lives here are the real FoodKeeper figures for these ingredients
// (via db/data/ingredients.json), so the cases below are the actual decisions
// the app makes, not invented numbers.
const PAKCOY = 3;
const KUBIS = 14;
const SERAI = null; // absent from FoodKeeper — the unknown case

const ALL = COURIERS.map((c) => c.id);

// --- the guard -------------------------------------------------------------

test("a courier slower than the ingredient cannot carry it", () => {
  // JNE Reguler is 3 days in transit; pakcoy has 3 days of life. It would
  // arrive on the day it expires, which is why the rule is strictly-less-than.
  expect(canCarry(COURIER_BY_ID.get("JNE_REG")!, PAKCOY)).toBe(false);
  expect(canCarry(COURIER_BY_ID.get("KARGO")!, PAKCOY)).toBe(false);
});

test("a courier faster than the ingredient can carry it", () => {
  expect(canCarry(COURIER_BY_ID.get("INSTAN")!, PAKCOY)).toBe(true);
  expect(canCarry(COURIER_BY_ID.get("SAMEDAY")!, PAKCOY)).toBe(true);
  // Cabbage keeps for a fortnight; everything reaches it in time.
  for (const courier of COURIERS) expect(canCarry(courier, KUBIS)).toBe(true);
});

test("pickup and instan always work — they take no time", () => {
  expect(shippableCouriers(["AMBIL_SENDIRI", "INSTAN"], PAKCOY)).toEqual([
    "AMBIL_SENDIRI",
    "INSTAN",
  ]);
});

test("a shop that only ships JNE cannot list pakcoy at all", () => {
  // The empty set is the whole point: the schema turns this into a rejected
  // listing rather than one nobody can receive.
  expect(shippableCouriers(["JNE_REG"], PAKCOY)).toEqual([]);
});

test("the same shop can still list kubis", () => {
  expect(shippableCouriers(["JNE_REG"], KUBIS)).toEqual(["JNE_REG"]);
});

// --- unknown shelf life fails OPEN ----------------------------------------

test("unknown shelf life allows every courier the vendor offers", () => {
  // Deliberately the opposite of the unknown-diet rule in search.ts. A missing
  // FoodKeeper row is a gap in a US dataset, not a claim that serai is fragile.
  expect(shippableCouriers(ALL, SERAI)).toEqual(ALL);
  expect(canCarry(COURIER_BY_ID.get("KARGO")!, SERAI)).toBe(true);
});

test("unknown shelf life is reported, not silently waved through", () => {
  expect(shelfLifeUnknown(SERAI)).toBe(true);
  expect(shelfLifeUnknown(PAKCOY)).toBe(false);
});

// --- what the vendor offers bounds everything ------------------------------

test("a courier the vendor does not offer is never shippable", () => {
  // Kubis can survive kargo, but this shop does not ship kargo.
  expect(shippableCouriers(["AMBIL_SENDIRI"], KUBIS)).toEqual(["AMBIL_SENDIRI"]);
});

test("a vendor offering nothing can ship nothing", () => {
  expect(shippableCouriers([], KUBIS)).toEqual([]);
  expect(shippableCouriers([], SERAI)).toEqual([]);
});

test("unknown courier ids are ignored rather than trusted", () => {
  expect(shippableCouriers(["GOJEK_MASA_DEPAN", "INSTAN"], PAKCOY)).toEqual(["INSTAN"]);
  expect(isCourierId("INSTAN")).toBe(true);
  expect(isCourierId("GOJEK_MASA_DEPAN")).toBe(false);
});

// --- what the UI renders ---------------------------------------------------

test("rejected couriers are returned with a reason, not dropped", () => {
  const options = courierOptions(["INSTAN", "JNE_REG"], PAKCOY);
  expect(options.map((o) => [o.courier.id, o.ok])).toEqual([
    ["INSTAN", true],
    ["JNE_REG", false],
  ]);
  // The vendor is told the rule, not just denied.
  expect(options[1].reason).toContain("3 hari");
});

test("options keep COURIERS order so the list does not reshuffle per ingredient", () => {
  const order = (shelf: number | null) =>
    courierOptions(["KARGO", "INSTAN", "JNE_REG"], shelf).map((o) => o.courier.id);
  expect(order(KUBIS)).toEqual(["INSTAN", "JNE_REG", "KARGO"]);
  expect(order(PAKCOY)).toEqual(["INSTAN", "JNE_REG", "KARGO"]);
});

test("fastestCourier picks the quickest viable one, or null", () => {
  expect(fastestCourier(["KARGO", "JNE_REG", "INSTAN"], KUBIS)?.id).toBe("INSTAN");
  expect(fastestCourier(["KARGO", "JNE_REG"], KUBIS)?.id).toBe("JNE_REG");
  expect(fastestCourier(["KARGO", "JNE_REG"], PAKCOY)).toBeNull();
});

// --- the list itself -------------------------------------------------------

test("COURIERS is ordered fastest first and has no duplicate ids", () => {
  const days = COURIERS.map((c) => c.transitDays);
  expect(days).toEqual([...days].sort((a, b) => a - b));
  expect(new Set(ALL).size).toBe(COURIERS.length);
});

test("COURIERS matches the ASSERT in db/schema.surql", () => {
  // Hand-kept mirror, like DIET_ALLOWS. If this fails, one of the two moved.
  const inSchema: CourierId[] = [
    "AMBIL_SENDIRI",
    "INSTAN",
    "SAMEDAY",
    "JNE_REG",
    "JNT_REG",
    "SICEPAT_REG",
    "KARGO",
  ];
  expect([...ALL].sort()).toEqual([...inSchema].sort());
});
