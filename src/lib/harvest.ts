// When a drop's produce has to come out of the ground, and what must not be
// packed next to what.
//
// Pure, like src/lib/search.ts — the judgement lives here and
// src/server/demand.ts only loads rows. That split is what lets these rules be
// tested against the whole catalog without a database.
//
// ---------------------------------------------------------------------------
// WHY THIS IS NOT A COLUMN, AND NOT PART OF THE VIEW
// ---------------------------------------------------------------------------
// The obvious shape is `ingredient.harvest_offset_hours` — a number per
// ingredient, aggregated by the `demand` view with a single math:: call, no code
// at all. Both halves of that are traps:
//
//   • As a column it would be a THIRD hand-maintained fact about shelf life,
//     next to FoodKeeper's `storage.slots` and the `shelf_life_days` already
//     derived from them, free to disagree with both and needing a reseed to fix.
//     It is not an independent fact — it is a reading of one we already hold.
//
//   • In the view it would raise. `shelf_life_days` is legitimately NONE for
//     part of the catalog (tomat, garam, gula), math::min/max RAISES on NONE,
//     and a view's error propagates back to the SOURCE write — so the harvest
//     clock would reject a cook's order with a message naming a function they
//     never called. db/schema.surql explains the same trap on `surplus`, which
//     is where this rule was learned rather than guessed.
//
// Computed on read instead, where unknown can be answered as unknown.

/** Hours relative to the drop. Negative = before it. */
export type Offset = number;

/**
 * The earliest an ingredient may be cut and still reach the drop alive,
 * as hours before it. Null where FoodKeeper knows no fridge life — unknown,
 * which is NOT the same as fine.
 *
 * The bands are coarse on purpose. FoodKeeper measures refrigerated life in
 * days and the drop is scheduled in hours, so any mapping is a judgement; three
 * bands that a farmer can hold in their head beat a formula that implies a
 * precision the source data does not have.
 */
export const HARVEST_BANDS: readonly { maxShelfLifeDays: number; offsetHours: Offset }[] = [
  // Wilts in the truck. Pakcoy, sawi hijau, kangkung, tempe, most meat.
  { maxShelfLifeDays: 3, offsetHours: -3 },
  // Same-morning is unnecessary, a day ahead is too much. Bayam, cabai, terong.
  { maxShelfLifeDays: 7, offsetHours: -12 },
] as const;

/** Everything hardier than the last band: kubis, wortel, kentang, beras. */
export const DURABLE_OFFSET_HOURS: Offset = -26;

export function harvestOffsetHours(shelfLifeDays: number | null): Offset | null {
  if (shelfLifeDays === null) return null;
  for (const band of HARVEST_BANDS) {
    if (shelfLifeDays <= band.maxShelfLifeDays) return band.offsetHours;
  }
  return DURABLE_OFFSET_HOURS;
}

/** One ingredient wanted by a drop, as much as this file needs to know. */
export type HarvestItem = {
  ingredient: string;
  name: string;
  shelfLifeDays: number | null;
};

export type HarvestPlan = {
  /**
   * Hours before the drop that harvesting must start. Null when nothing in the
   * box has a known shelf life — say so, do not print a number.
   */
  dropMinusHours: Offset | null;
  /** The most fragile thing in the drop: the one that set the clock. */
  setBy: { ingredient: string; name: string } | null;
  /** In the box, but with no known shelf life. Excluded from the clock above. */
  unknown: { ingredient: string; name: string }[];
};

/**
 * When the harvest has to start for a whole drop.
 *
 * ---------------------------------------------------------------------------
 * THIS IS A MAX. NOT A MIN. READ THE SIGN BEFORE TRUSTING YOUR INSTINCT.
 * ---------------------------------------------------------------------------
 * The sentence "the most fragile item sets the harvest time" is true, and it
 * translates to `max`, because the offsets are NEGATIVE.
 *
 * An offset is the EARLIEST that item may be cut: kubis at -26 may be pulled the
 * day before and keeps; pakcoy at -3 must not leave the ground until the morning
 * of. There is one harvest and one trip, so the session cannot begin before the
 * tightest constraint in the box — and -3 is LATER than -26, so the tightest one
 * is the GREATEST, not the least.
 *
 * `min` is the natural thing to write and it is wrong in the worst available
 * way. min(-26, -3) = -26 picks the most DURABLE item, schedules the whole box a
 * day early, and wilts the pakcoy it was supposed to protect. It never raises:
 * the answer is a plausible negative number, and every box holding anything
 * durable returns that same -26 no matter what fragile thing is sitting next to
 * it — so the fragile case, the only case this function exists for, is exactly
 * the one that silently stops mattering.
 */
export function dropClock(items: readonly HarvestItem[]): HarvestPlan {
  const unknown = items
    .filter((item) => harvestOffsetHours(item.shelfLifeDays) === null)
    .map((item) => ({ ingredient: item.ingredient, name: item.name }));

  let setBy: HarvestItem | null = null;
  let tightest: Offset | null = null;
  for (const item of items) {
    const offset = harvestOffsetHours(item.shelfLifeDays);
    if (offset === null) continue;
    // `>` not `<`: see the header. Strict, so ties keep the first — which makes
    // the answer independent of row order rather than merely usually stable.
    if (tightest === null || offset > tightest) {
      tightest = offset;
      setBy = item;
    }
  }

  return {
    dropMinusHours: tightest,
    setBy: setBy ? { ingredient: setBy.ingredient, name: setBy.name } : null,
    unknown,
  };
}

/** When to start harvesting, given the drop instant. Null if the clock is unknown. */
export function harvestAt(dropAt: Date, plan: HarvestPlan): Date | null {
  if (plan.dropMinusHours === null) return null;
  return new Date(dropAt.getTime() + plan.dropMinusHours * 3600_000);
}

// ---------------------------------------------------------------------------
// ethylene
// ---------------------------------------------------------------------------
// Ripening produce gives off ethylene; leaves exposed to it yellow and wilt
// early. Both lists are the well-established handling advice, held here as ids
// rather than as ingredient columns for the same reason as the bands above:
// it is a property of the plant, we do not have a source that publishes it per
// ingredient, and inventing a column would mean inventing data to fill it for
// all 84. A short honest list beats a long fabricated one.
//
// Deliberately conservative — only the ones nobody argues about. A missing pair
// costs a warning we did not show; a wrong pair costs the card's credibility,
// and the card is the only thing on the vendor screen making a claim about how
// to do the job rather than reporting a number.

/** Gives off enough ethylene to matter in a shared box. */
export const ETHYLENE_PRODUCERS: readonly string[] = [
  "APEL",
  "PISANG",
  "ALPUKAT",
  "MANGGA",
  "PEPAYA",
  "SEMANGKA",
  "TOMAT",
  "TOMAT_CERI",
  "BAWANG_BOMBAY",
  "BAWANG_MERAH",
] as const;

/** Yellows, wilts or sprouts when packed with the above. */
export const ETHYLENE_SENSITIVE: readonly string[] = [
  "SELADA",
  "BAYAM",
  "KANGKUNG",
  "KUBIS",
  "SAWI_HIJAU",
  "SAWI_PUTIH",
  "PAKCOY",
  "BROKOLI",
  "KEMBANG_KOL",
  "WORTEL",
  "TIMUN",
  "BUNCIS",
  "DAUN_BAWANG",
  "KEMANGI",
  "DAUN_KETUMBAR",
  "KENTANG",
] as const;

export type EthyleneWarning = {
  producers: { ingredient: string; name: string }[];
  sensitive: { ingredient: string; name: string }[];
};

/**
 * Whether this box needs splitting, and what to split from what.
 *
 * Null when the box has only one side of the pair — which is most boxes, and is
 * the point: a warning that appears every time is furniture, and gets read like
 * furniture. This is a packing instruction, not a lecture on GHP. Farmers in
 * Kertasari know how to handle cabbage; what they have never had is a reason to
 * bother, because handling it well is anonymous and costs more than the price.
 */
export function ethyleneWarning(items: readonly HarvestItem[]): EthyleneWarning | null {
  const pick = (ids: readonly string[]) =>
    items
      .filter((item) => ids.includes(item.ingredient))
      .map((item) => ({ ingredient: item.ingredient, name: item.name }));

  const producers = pick(ETHYLENE_PRODUCERS);
  const sensitive = pick(ETHYLENE_SENSITIVE);
  if (producers.length === 0 || sensitive.length === 0) return null;
  return { producers, sensitive };
}
