// How long an ingredient keeps, in days, from FoodKeeper.
//
// Shared by scripts/scraper/surplus.ts (which writes the demo vendor stock)
// and scripts/seed.ts (which writes `ingredient.shelf_life_days`). It lives in
// its own module rather than in lib.ts — that file is generic IO helpers and
// this is a domain rule — and rather than inside surplus.ts, which runs its
// pipeline at import time and would fire on a plain `import { fridgeDays }`.

export type StorageSlots = Record<string, { max_days?: number | null } | undefined>;

/**
 * Fridge life in days, or null where FoodKeeper gives no numeric answer.
 *
 * Prefers the plain `refrigerate` slot, falling back to the from-purchase one:
 * for fresh produce FoodKeeper usually only populates the latter (cabbage is
 * measured 1-2 weeks *from purchase*), so ignoring it would drop shelf life for
 * most of the very items a surplus feed carries.
 *
 * `max_days` is the optimistic end, used because a buyer plans against "how
 * long have I got at best" — and min/max collapse for single-value slots
 * anyway.
 *
 * Null is a real answer, not a gap to paper over: "Tidak disarankan",
 * "Sampai matang" and friends have no day count and carry the rule as prose in
 * `storage.slots[*].text` instead. Callers must decide what unknown means for
 * them rather than defaulting it to a number — see shippableCouriers in
 * src/lib/expedition.ts, which treats it as "we don't know", not "fragile".
 */
export function fridgeDays(storage: { slots?: StorageSlots } | null | undefined): number | null {
  const slots = storage?.slots ?? {};
  for (const key of [
    "refrigerate",
    "refrigerate_from_purchase",
    "pantry",
    "pantry_from_purchase",
  ]) {
    const max = slots[key]?.max_days;
    if (max != null) return max;
  }
  return null;
}
