// Expedition (ekspedisi): which couriers can carry a given ingredient alive.
//
// Pure, with no database in sight, so it can be tested directly — the same
// split as src/lib/search.ts, and for the same reason: the judgement is the
// part worth pinning down, and src/server/vendor.ts only loads the rows.
//
// The rule this file exists for: fresh produce has a clock on it, and a courier
// takes time. Shipping pakcoy (3 days of fridge life) by JNE Reguler (3 days in
// transit) does not deliver pakcoy, it delivers compost. An app whose whole
// purpose is to stop food being wasted should not offer that as an option.

/** Mirrors the literal list on `vendor.couriers` / `listing.couriers`. */
export type CourierId =
  | "AMBIL_SENDIRI"
  | "INSTAN"
  | "SAMEDAY"
  | "JNE_REG"
  | "JNT_REG"
  | "SICEPAT_REG"
  | "KARGO";

export type Courier = {
  id: CourierId;
  name: string;
  /**
   * Worst-case days in transit, door to door. 0 = same day.
   *
   * ESTIMATED, NOT OBSERVED — see the note on COURIERS. Worst case rather than
   * typical, because this number decides whether food arrives edible and being
   * optimistic about that is how a buyer opens a box of slime.
   */
  transitDays: number;
  /** Why it takes that long — shown next to the option in the vendor UI. */
  note: string;
};

/**
 * The couriers a vendor can offer, slowest last.
 *
 * THE NAMES ARE REAL. THE TRANSIT FIGURES ARE NOT — they are hand-written
 * estimates, in the same spirit as the prices in db/data/surplus.json: nobody
 * measured them, no rate card was read, nothing here calls a courier API. The
 * shape is the deliverable, not the numbers. Do not let a vendor be told their
 * pakcoy cannot ship until these come from the couriers themselves.
 *
 * The estimates are also wrong in a way a better number would not fix: **real
 * transit is per-lane, not per-courier.** JNE Reguler inside Jakarta is about a
 * day; Jakarta to Makassar is three to five. A single scalar per courier cannot
 * express that, so this model is pessimistic on short lanes (blocking a delivery
 * that would have arrived fine) and optimistic on long ones (the dangerous
 * direction). `vendor.region` and `vendor.location` are already carried, so the
 * honest version is a lane table keyed by origin and destination — see
 * docs/vendor.md.
 *
 * What IS real is the other half of the guard: shelf life is FoodKeeper data via
 * `ingredient.shelf_life_days`. So `canCarry` multiplies a measured number by an
 * invented one, and only the invented one is load-bearing for the verdict.
 *
 * Kept in step with the ASSERT on `vendor.couriers` in db/schema.surql by hand,
 * the same way DIET_ALLOWS mirrors the `diet` list there.
 */
export const COURIERS: readonly Courier[] = [
  // `id` is Indonesian and stays that way: these are the literal strings stored
  // in `vendor.couriers` and `listing.couriers` (db/schema.surql), so renaming
  // one silently orphans every row that already holds it. `name` and `note` are
  // display and read English. The courier brands are proper nouns either way.
  {
    id: "AMBIL_SENDIRI",
    name: "Pickup",
    transitDays: 0,
    note: "The buyer comes to you — no time on the road.",
  },
  {
    id: "INSTAN",
    name: "Instant (GoSend / GrabExpress)",
    transitDays: 0,
    note: "By motorbike, within the city, a few hours.",
  },
  {
    id: "SAMEDAY",
    name: "Same day",
    transitDays: 1,
    note: "Leaves and arrives the same day, sometimes past midnight.",
  },
  { id: "JNE_REG", name: "JNE Regular", transitDays: 3, note: "2-3 days between cities." },
  { id: "JNT_REG", name: "J&T Regular", transitDays: 3, note: "2-3 days between cities." },
  { id: "SICEPAT_REG", name: "SiCepat Regular", transitDays: 3, note: "2-3 days between cities." },
  {
    id: "KARGO",
    name: "Freight",
    transitDays: 7,
    note: "Big loads, cheap per kg, but days on the road.",
  },
] as const;

export const COURIER_BY_ID: ReadonlyMap<CourierId, Courier> = new Map(
  COURIERS.map((courier) => [courier.id, courier]),
);

export const isCourierId = (value: string): value is CourierId =>
  COURIER_BY_ID.has(value as CourierId);

/**
 * Can this courier deliver the ingredient while it is still worth eating?
 *
 * Strictly less than, not "or equal": produce that uses up its last day in
 * transit arrives on the day it expires, which is not a delivery anyone wants.
 * Requiring at least a day of life at the door is the least margin that means
 * anything.
 *
 * UNKNOWN SHELF LIFE FAILS OPEN — every courier is allowed, and the caller is
 * told (see `shelfLifeUnknown` below). This mirrors the way unknown difficulty
 * does not mean "too hard" in src/lib/search.ts, and it is deliberately the
 * opposite of the unknown-diet rule there, which fails closed. The difference
 * is what being wrong costs, and who knows better:
 *
 *   • Diet fails closed because feeding meat to a vegan is a harm we would be
 *     causing, and the user cannot check our work.
 *   • Shelf life fails open because a missing FoodKeeper row is a gap in a US
 *     dataset, not a claim that the food is fragile — and the ingredients it
 *     misses are mostly hardy aromatics (serai, lengkuas, daun salam) that ship
 *     fine. Blocking a lemongrass seller from using kargo on the strength of a
 *     dataset that never covered lemongrass would be inventing a rule, and the
 *     vendor holding the stock knows its condition better than we do.
 */
export function canCarry(courier: Courier, shelfLifeDays: number | null): boolean {
  if (shelfLifeDays === null) return true;
  return courier.transitDays < shelfLifeDays;
}

export type CourierOption = {
  courier: Courier;
  /** False when this courier would outlast the ingredient. */
  ok: boolean;
  /** Populated only when `ok` is false — why it cannot carry this. */
  reason?: string;
};

/**
 * Every courier the vendor offers, each marked shippable or not.
 *
 * The UI wants the rejects too — a greyed-out "JNE Regular — 3 days on the road,
 * and pakcoy only keeps for 3" teaches the vendor the rule, where silently
 * dropping it just looks broken. Order follows COURIERS (fastest first), not
 * viability, so the list does not jump around between ingredients.
 */
export function courierOptions(
  vendorCouriers: readonly string[],
  shelfLifeDays: number | null,
): CourierOption[] {
  const offered = new Set(vendorCouriers);
  return COURIERS.filter((courier) => offered.has(courier.id)).map((courier) => {
    if (canCarry(courier, shelfLifeDays)) return { courier, ok: true };
    return {
      courier,
      ok: false,
      reason:
        `${courier.transitDays} days on the road, and this ingredient only ` +
        `keeps for ${shelfLifeDays}.`,
    };
  });
}

/**
 * Which of the vendor's couriers can carry this ingredient — the set stored on
 * `listing.couriers`.
 *
 * Empty is a meaningful answer and the caller must handle it: it means this
 * shop has no way to get this ingredient to anyone alive, which the schema
 * turns into a rejected listing rather than a listing nobody can receive.
 */
export function shippableCouriers(
  vendorCouriers: readonly string[],
  shelfLifeDays: number | null,
): CourierId[] {
  return courierOptions(vendorCouriers, shelfLifeDays)
    .filter((option) => option.ok)
    .map((option) => option.courier.id);
}

/**
 * True when we have no shelf life for this ingredient, so `shippableCouriers`
 * waved everything through on trust rather than on evidence. The UI says so —
 * an unexplained "all couriers fine" on a leafy green is exactly the kind of
 * quiet wrongness that gets someone a box of slime.
 */
export const shelfLifeUnknown = (shelfLifeDays: number | null): boolean => shelfLifeDays === null;

/** The fastest courier a vendor offers for this ingredient, or null. */
export function fastestCourier(
  vendorCouriers: readonly string[],
  shelfLifeDays: number | null,
): Courier | null {
  const [first] = courierOptions(vendorCouriers, shelfLifeDays).filter((option) => option.ok);
  return first?.courier ?? null;
}
