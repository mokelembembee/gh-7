// What a vendor sees when they ask "how is my market doing?" — pure, so the
// judgement in it can be tested without a database (src/server/vendor.ts loads
// the rows). Same split as src/lib/search.ts.
//
// The thing that makes this worth showing, rather than a wall of numbers: the
// board is ordered by THE SAME urgency the cooks' search uses (urgencyWeights,
// src/lib/search.ts). So the top of a vendor's board is not our opinion about
// their market — it is literally what this app is telling every cook in the
// region to cook this week. "You do not stock two of the top three" is a fact
// about demand that is about to arrive, not a nag.
//
// Everything here is regional, which is what the vendor asked for: a glut is a
// regional fact, prices differ across regions, and a shop only has one location.
import { urgencyWeights, type SurplusRow } from "./search";

/** One (region, ingredient) row of the surplus view, plus its display name. */
export type MarketRow = SurplusRow & {
  name: string;
  quantityKg: number;
  /** How many shops in the region are sitting on it. */
  vendorCount: number;
};

/** This vendor's own listing of an ingredient. */
export type OwnListing = {
  ingredient: string;
  priceIdrPerKg: number;
  quantityKg: number;
  status: "active" | "paused";
};

/** The same ingredient's floor price in some other region. */
export type ElsewhereRow = { region: string; ingredient: string; priceIdrPerKg: number };

/**
 * Where this shop sits on one ingredient.
 *
 * `not_listed` is the interesting one and the reason this view exists: it means
 * the region has a glut of something the cooks are being pushed toward, and this
 * vendor is not selling it.
 */
export type Position = "not_listed" | "only_seller" | "cheapest" | "above_market";

export type TrendRow = {
  ingredient: string;
  name: string;
  /** Null where FoodKeeper has no numeric fridge life — unknown, not fresh. */
  shelfLifeDays: number | null;
  /** The region's floor price: what a cook here would actually pay. */
  marketPriceIdrPerKg: number;
  /** Everything the region's shops hold, summed. */
  quantityKg: number;
  vendorCount: number;
  /**
   * 0..1, from the cooks' own ranker. 1.0 is the most urgent thing in the
   * region — the most perishable, then the cheapest.
   */
  urgency: number;
  mine: OwnListing | null;
  position: Position;
  /** How far above the region's floor this shop is priced, %. Null unless above_market. */
  premiumPct: number | null;
  /** The same ingredient in other regions, cheapest first. */
  elsewhere: { region: string; priceIdrPerKg: number }[];
};

export type Trends = {
  region: string;
  /** Most urgent first — the cooks' ordering, not ours. */
  board: TrendRow[];
  /** Glut in this region that this shop does not sell. The actionable half. */
  gaps: TrendRow[];
  /** Rows where somebody in the region undercuts this shop. */
  undercut: TrendRow[];
};

export type TrendsInput = {
  region: string;
  /** The region's surplus view rows. */
  market: MarketRow[];
  /** This vendor's listings, any region (filtered here). */
  listings: OwnListing[];
  /** Surplus rows for every OTHER region. */
  elsewhere: ElsewhereRow[];
};

/**
 * Where this shop sits against the region's floor.
 *
 * The floor includes this shop's own price, so a sole seller is trivially "the
 * cheapest" — true, and useless. `only_seller` says the more honest thing, and
 * it is the stronger position anyway.
 *
 * A tie at the floor counts as `cheapest` rather than `above_market`: matching
 * the lowest price in the market is not being undercut.
 */
export function positionOf(mine: OwnListing | null, row: MarketRow): Position {
  if (!mine) return "not_listed";
  if (row.vendorCount <= 1) return "only_seller";
  return mine.priceIdrPerKg <= row.priceIdrPerKg ? "cheapest" : "above_market";
}

export function buildTrends({ region, market, listings, elsewhere }: TrendsInput): Trends {
  // The cooks' ranking, reused rather than re-derived: if these two ever
  // disagreed, we would be showing vendors a market that does not match the one
  // driving the recommendations they are competing for.
  const weights = urgencyWeights(market);

  // Paused listings are still this shop's — "you stock this but it is paused"
  // is a different story from "you do not stock this", and the vendor needs to
  // be able to tell them apart.
  const mineByIngredient = new Map(listings.map((listing) => [listing.ingredient, listing]));

  const elsewhereByIngredient = new Map<string, { region: string; priceIdrPerKg: number }[]>();
  for (const row of elsewhere) {
    if (row.region === region) continue;
    const rows = elsewhereByIngredient.get(row.ingredient) ?? [];
    rows.push({ region: row.region, priceIdrPerKg: row.priceIdrPerKg });
    elsewhereByIngredient.set(row.ingredient, rows);
  }
  for (const rows of elsewhereByIngredient.values()) {
    rows.sort((a, b) => a.priceIdrPerKg - b.priceIdrPerKg || a.region.localeCompare(b.region));
  }

  const board: TrendRow[] = market.map((row) => {
    const mine = mineByIngredient.get(row.ingredient) ?? null;
    const position = positionOf(mine, row);
    return {
      ingredient: row.ingredient,
      name: row.name,
      shelfLifeDays: row.shelfLifeDays,
      marketPriceIdrPerKg: row.priceIdrPerKg,
      quantityKg: row.quantityKg,
      vendorCount: row.vendorCount,
      urgency: weights.get(row.ingredient) ?? 0,
      mine,
      position,
      premiumPct:
        position === "above_market" && mine
          ? Math.round(((mine.priceIdrPerKg - row.priceIdrPerKg) / row.priceIdrPerKg) * 100)
          : null,
      elsewhere: elsewhereByIngredient.get(row.ingredient) ?? [],
    };
  });

  // Most urgent first — identical to what the ranker does with these rows.
  // Ties break on name so the board does not shuffle between refreshes.
  board.sort((a, b) => b.urgency - a.urgency || a.name.localeCompare(b.name));

  return {
    region,
    board,
    gaps: board.filter((row) => row.position === "not_listed"),
    undercut: board.filter((row) => row.position === "above_market"),
  };
}
