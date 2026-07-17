// A basket at one shop: what it costs, how it can travel, and whether the shop
// actually still has it.
//
// Pure, like src/lib/expedition.ts next door — src/server/market.ts loads the
// rows and this decides. Everything here is also enforced in db/schema.surql
// (the price by ASSERT, the courier by ASSERT, the shop by permission), which is
// the real boundary; this file exists so the cook is told *before* they tap buy,
// in a sentence, rather than after, by a constraint violation.

import { COURIERS, type Courier, type CourierId } from "./expedition";

/** One ingredient in the basket, joined to the shop's listing of it. */
export type BasketLine = {
  ingredient: string;
  name: string;
  qtyKg: number;
  /** The shop's asking price. Not the region's floor — you are buying from THEM. */
  priceIdrPerKg: number;
  /** Null where FoodKeeper has no fridge life — unknown, not fresh. */
  shelfLifeDays: number | null;
  /**
   * The couriers this shop offers that can carry THIS ingredient alive — i.e.
   * `listing.couriers`, already filtered by the shelf-life guard at listing time.
   * Never empty: the schema refuses a listing nobody can receive.
   */
  couriers: readonly CourierId[];
  /** Still buyable: the shop's listed quantity minus what is already sold. */
  remainingKg: number;
};

/**
 * What one line costs.
 *
 * Rounded here, once, and rounded THE SAME WAY the schema's ASSERT rounds
 * (`math::round(qty_kg * listing.price_idr_per_kg)`). If these two ever disagree
 * the database rejects the write and the cook sees a constraint error for a
 * basket the UI told them was fine — so this is not merely tidiness, it is the
 * client and the boundary agreeing on one arithmetic.
 */
export const lineTotal = (line: Pick<BasketLine, "qtyKg" | "priceIdrPerKg">): number =>
  Math.round(line.qtyKg * line.priceIdrPerKg);

export const basketTotal = (lines: readonly BasketLine[]): number =>
  lines.reduce((sum, line) => sum + lineTotal(line), 0);

export type BasketCouriers = {
  /** Couriers that can carry EVERY line alive. */
  available: Courier[];
  /**
   * The line that narrowed the list — the most fragile thing in the bag, and the
   * reason the fast options are all that is left. Null when nothing narrowed it.
   */
  constrainedBy: { ingredient: string; name: string } | null;
};

/**
 * How this basket can travel.
 *
 * One purchase, one courier, so the courier must beat EVERY line's shelf life —
 * which makes this the intersection of the lines' courier sets, and therefore
 * the set belonging to the most fragile thing in the bag. Same shape as the
 * harvest clock in src/lib/harvest.ts: the fragile item decides for everyone.
 *
 * It cannot come back empty for a real basket, and that is worth knowing rather
 * than guarding: every line's set is non-empty (the schema refuses otherwise),
 * and each set is the vendor's own couriers filtered by shelf life — so the sets
 * are nested, not merely overlapping. The shortest-lived line's set is a subset
 * of every other line's, and the intersection IS that set. An empty answer would
 * mean a listing existed that nobody could receive.
 *
 * Order follows COURIERS (fastest first) rather than the input, so the options
 * do not reshuffle as the cook adds things.
 */
export function basketCouriers(lines: readonly BasketLine[]): BasketCouriers {
  if (lines.length === 0) return { available: [], constrainedBy: null };

  const shared = lines.reduce<Set<CourierId>>(
    (acc, line) => new Set(line.couriers.filter((id) => acc.has(id))),
    new Set(lines[0]!.couriers),
  );
  const available = COURIERS.filter((courier) => shared.has(courier.id));

  // The narrowest line, and only if it actually cost the basket something —
  // saying "constrained by the kubis" when every option is still on the table is
  // noise dressed as an explanation.
  const narrowest = lines.reduce((worst, line) =>
    line.couriers.length < worst.couriers.length ? line : worst,
  );
  const widest = lines.reduce((best, line) =>
    line.couriers.length > best.couriers.length ? line : best,
  );
  const constrained = narrowest.couriers.length < widest.couriers.length;

  return {
    available,
    constrainedBy: constrained
      ? { ingredient: narrowest.ingredient, name: narrowest.name }
      : null,
  };
}

/** A line asking for more than the shop has left. */
export type Shortfall = { ingredient: string; name: string; wantKg: number; remainingKg: number };

/**
 * Lines the shop cannot fill.
 *
 * `remainingKg` is `listing.quantity_kg` minus the `sold` view — derived, never
 * a stored counter, because a cook cannot write to a vendor's listing and this
 * app holds no credential that could (see db/schema.surql).
 *
 * THIS IS ADVISORY, NOT A LOCK. It is read before the write, so two cooks racing
 * for the last 5kg can both be told yes. Nothing here fixes that; the honest
 * options are a transaction around check-and-write, or accepting oversell and
 * letting the vendor decline. Worth knowing before this is load-bearing for
 * anything but a demo.
 */
export function shortfalls(lines: readonly BasketLine[]): Shortfall[] {
  return lines
    .filter((line) => line.qtyKg > line.remainingKg)
    .map((line) => ({
      ingredient: line.ingredient,
      name: line.name,
      wantKg: line.qtyKg,
      remainingKg: line.remainingKg,
    }));
}

export type BasketVerdict = {
  total: number;
  couriers: BasketCouriers;
  shortfalls: Shortfall[];
  /** Whether this basket could be bought right now, with `courier`. */
  ok: boolean;
  /** Why not, in a sentence a cook can act on. Null when ok. */
  problem: string | null;
};

/**
 * Everything wrong with this basket, or nothing.
 *
 * One function rather than three checks at the call site, because the failures
 * are ordered: a courier that cannot carry the bag is a worse problem than a
 * shortfall, and telling someone about the 0.2kg they are short while their
 * whole delivery method is impossible is answering the wrong question.
 */
export function inspectBasket(
  lines: readonly BasketLine[],
  courier: CourierId | null,
): BasketVerdict {
  const couriers = basketCouriers(lines);
  const short = shortfalls(lines);
  const total = basketTotal(lines);

  let problem: string | null = null;
  if (lines.length === 0) {
    problem = "Keranjang masih kosong.";
  } else if (courier === null) {
    problem = "Pilih cara pengiriman dulu.";
  } else if (!couriers.available.some((option) => option.id === courier)) {
    const blame = couriers.constrainedBy;
    problem = blame
      ? `Pengiriman itu tidak bisa membawa ${blame.name.toLowerCase()} — pilih yang lebih cepat.`
      : "Toko ini tidak menawarkan pengiriman itu.";
  } else if (short.length > 0) {
    const first = short[0]!;
    problem =
      `Stok ${first.name.toLowerCase()} tinggal ${first.remainingKg} kg, ` +
      `Anda minta ${first.wantKg} kg.`;
  }

  return { total, couriers, shortfalls: short, ok: problem === null, problem };
}
