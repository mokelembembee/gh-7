// bun test src/lib
import { expect, test } from "bun:test";
import { buildTrends, positionOf, type MarketRow, type OwnListing } from "./trends";

const market = (over: Partial<MarketRow> & { ingredient: string }): MarketRow => ({
  name: over.ingredient,
  priceIdrPerKg: 5000,
  quantityKg: 100,
  vendorCount: 2,
  shelfLifeDays: 7,
  ...over,
});

const mine = (over: Partial<OwnListing> & { ingredient: string }): OwnListing => ({
  priceIdrPerKg: 5000,
  quantityKg: 10,
  status: "active",
  ...over,
});

const build = (over: Partial<Parameters<typeof buildTrends>[0]> = {}) =>
  buildTrends({ region: "JAKARTA", market: [], listings: [], elsewhere: [], ...over });

// --- position --------------------------------------------------------------

test("a sole seller is 'only_seller', not 'cheapest'", () => {
  // The floor includes your own price, so alone you are trivially the cheapest —
  // true, and useless.
  const row = market({ ingredient: "KUBIS", priceIdrPerKg: 4000, vendorCount: 1 });
  expect(positionOf(mine({ ingredient: "KUBIS", priceIdrPerKg: 4000 }), row)).toBe("only_seller");
});

test("matching the floor is 'cheapest', not being undercut", () => {
  const row = market({ ingredient: "KUBIS", priceIdrPerKg: 4000, vendorCount: 3 });
  expect(positionOf(mine({ ingredient: "KUBIS", priceIdrPerKg: 4000 }), row)).toBe("cheapest");
});

test("pricing above the floor is 'above_market'", () => {
  const row = market({ ingredient: "KUBIS", priceIdrPerKg: 4000, vendorCount: 2 });
  expect(positionOf(mine({ ingredient: "KUBIS", priceIdrPerKg: 4800 }), row)).toBe("above_market");
});

test("not stocking it at all is 'not_listed'", () => {
  expect(positionOf(null, market({ ingredient: "KUBIS" }))).toBe("not_listed");
});

test("the premium is reported as a percentage over the floor", () => {
  const { board } = build({
    market: [market({ ingredient: "KUBIS", priceIdrPerKg: 4000, vendorCount: 2 })],
    listings: [mine({ ingredient: "KUBIS", priceIdrPerKg: 4800 })],
  });
  expect(board[0].premiumPct).toBe(20);
});

test("premium is null unless you are actually above the market", () => {
  const { board } = build({
    market: [market({ ingredient: "KUBIS", priceIdrPerKg: 4000, vendorCount: 2 })],
    listings: [mine({ ingredient: "KUBIS", priceIdrPerKg: 4000 })],
  });
  expect(board[0].premiumPct).toBeNull();
});

// --- ordering is the cooks' own --------------------------------------------

test("the board is ordered by urgency: most perishable first, then cheapest", () => {
  const { board } = build({
    market: [
      market({ ingredient: "WORTEL", shelfLifeDays: 21, priceIdrPerKg: 7000 }),
      market({ ingredient: "PAKCOY", shelfLifeDays: 3, priceIdrPerKg: 5000 }),
      market({ ingredient: "SAWI", shelfLifeDays: 4, priceIdrPerKg: 3500 }),
    ],
  });
  expect(board.map((r) => r.ingredient)).toEqual(["PAKCOY", "SAWI", "WORTEL"]);
  // Top of the board is the hardest push, by construction.
  expect(board[0].urgency).toBe(1);
});

test("unknown shelf life sorts last but stays on the board", () => {
  // Unknown is not urgent, but it is still surplus — same call as urgencyWeights.
  const { board } = build({
    market: [
      market({ ingredient: "TOMAT", shelfLifeDays: null, priceIdrPerKg: 8000 }),
      market({ ingredient: "PAKCOY", shelfLifeDays: 3, priceIdrPerKg: 5000 }),
    ],
  });
  expect(board.map((r) => r.ingredient)).toEqual(["PAKCOY", "TOMAT"]);
  expect(board[1].shelfLifeDays).toBeNull();
});

// --- the actionable halves -------------------------------------------------

test("gaps are the region's glut that this shop does not sell", () => {
  const { gaps } = build({
    market: [
      market({ ingredient: "KUBIS", name: "Kubis" }),
      market({ ingredient: "SAWI", name: "Sawi hijau" }),
    ],
    listings: [mine({ ingredient: "KUBIS" })],
  });
  expect(gaps.map((r) => r.name)).toEqual(["Sawi hijau"]);
});

test("undercut lists only where someone here is cheaper", () => {
  const { undercut } = build({
    market: [
      market({ ingredient: "KUBIS", priceIdrPerKg: 4000, vendorCount: 2 }),
      market({ ingredient: "SAWI", priceIdrPerKg: 3500, vendorCount: 2 }),
    ],
    listings: [
      mine({ ingredient: "KUBIS", priceIdrPerKg: 4800 }),
      mine({ ingredient: "SAWI", priceIdrPerKg: 3500 }),
    ],
  });
  expect(undercut.map((r) => r.ingredient)).toEqual(["KUBIS"]);
});

// --- paused stock is still yours -------------------------------------------

test("a paused listing is still 'mine', not a gap", () => {
  // "You stock this but it is paused" is a different story from "you do not
  // stock this", and the vendor has to be able to tell them apart.
  const { board, gaps } = build({
    market: [market({ ingredient: "KUBIS", vendorCount: 1 })],
    listings: [mine({ ingredient: "KUBIS", status: "paused" })],
  });
  expect(gaps).toHaveLength(0);
  expect(board[0].mine?.status).toBe("paused");
});

// --- elsewhere -------------------------------------------------------------

test("elsewhere shows other regions, cheapest first, never this one", () => {
  const { board } = build({
    market: [market({ ingredient: "KUBIS" })],
    elsewhere: [
      { region: "SURABAYA", ingredient: "KUBIS", priceIdrPerKg: 5000 },
      { region: "BANDUNG", ingredient: "KUBIS", priceIdrPerKg: 3000 },
      // A row for our own region must never leak in as "elsewhere".
      { region: "JAKARTA", ingredient: "KUBIS", priceIdrPerKg: 4000 },
    ],
  });
  expect(board[0].elsewhere).toEqual([
    { region: "BANDUNG", priceIdrPerKg: 3000 },
    { region: "SURABAYA", priceIdrPerKg: 5000 },
  ]);
});

test("a shop in a region with no surplus gets an empty board, not a crash", () => {
  const trends = build({ market: [], listings: [mine({ ingredient: "KUBIS" })] });
  expect(trends.board).toEqual([]);
  expect(trends.gaps).toEqual([]);
  expect(trends.region).toBe("JAKARTA");
});
