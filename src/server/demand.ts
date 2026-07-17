// The screen a farmer harvests against.
//
// `surplus` (db/schema.surql) says a region has too much kubis and search tells
// cooks to cook it. This is the other end of that: what the cooks actually
// committed to, as one number per ingredient, scoped to the one vendor who has
// to get out of bed and cut it.
//
// ---------------------------------------------------------------------------
// WHY THIS FILE READS VIEWS AND NEVER `order`
// ---------------------------------------------------------------------------
// Every query here runs as the requesting vendor through withDb, like the rest
// of the app. That vendor CANNOT read a single row of `order` or `order_line` —
// the schema restricts both to `user = $auth.id`, and what a named person is
// cooking on Saturday is nobody's business. So the obvious implementation —
// `SELECT ... FROM order WHERE offer = $offer`, aggregated here — does not
// return a small answer or an error. It returns ZERO, with status OK, forever.
//
// The `demand` and `offer_headline` views are what make this possible at all: a
// view's rows are materialised by the engine as part of the source write, so
// reading one checks only the VIEW's permissions. The aggregate is public, the
// individuals are not, and the farmer learns that 47 people are cooking their
// cabbage without learning the name of one of them.
//
// The corollary, and the thing to hold on to when editing: an empty dashboard
// here is indistinguishable from a permissions mistake. Check the numbers
// against `bun scripts/…` or the seed, not the status code.
import { Elysia, t } from "elysia";
import { DateTime, RecordId } from "surrealdb";
import {
  dropClock,
  ethyleneWarning,
  harvestAt,
  harvestOffsetHours,
  type HarvestItem,
} from "@/lib/harvest";
import { currentUser } from "./group-channel";
import { withDb } from "./db";
import { badRequest, forbidden, notFound } from "./errors";
import { getVendor, vendorId } from "./vendor";
import type { CurrentUser } from "./current-user";

// ---------------------------------------------------------------------------
// shapes
// ---------------------------------------------------------------------------

export type DemandLine = {
  ingredient: string;
  name: string;
  /** Kilograms this drop wants, rounded to grams — see `round3`. */
  qtyKg: number;
  rupiah: number;
  /** How many PEOPLE want it. See the unique indexes in db/schema.surql. */
  orang: number;
  /** Null where FoodKeeper has no numeric fridge life — unknown, not fresh. */
  shelfLifeDays: number | null;
  /** Hours before the drop this one may be cut. Null when shelf life is. */
  harvestOffsetHours: number | null;
};

export type Demand = {
  offer: {
    id: string;
    title: string;
    region: string;
    dropAt: string;
    pickupPoint: string;
    status: "open" | "closed";
  };
  /** The whole drop, not just this vendor's share: people, portions, rupiah. */
  headline: { orang: number; porsi: number; rupiah: number };
  /** This vendor's lines only — what they are being asked to supply. */
  lines: DemandLine[];
  /** This vendor's own harvest, over their own lines. Null when nothing to cut. */
  harvest: {
    dropMinusHours: number | null;
    harvestAt: string | null;
    setBy: { ingredient: string; name: string } | null;
    unknown: { ingredient: string; name: string }[];
  };
  /** What must not be packed together, or null — which is most drops. */
  ethylene: {
    producers: { ingredient: string; name: string }[];
    sensitive: { ingredient: string; name: string }[];
  } | null;
};

type OfferRow = {
  id: RecordId;
  title: string;
  region: string;
  /**
   * The SDK's own class, NOT a JS Date — same trap as GeometryPoint in
   * ./vendor.ts. It carries `toISOString()`, so a row typed `Date` type-checks
   * and renders correctly right up until something calls a method only a real
   * Date has: `getTime()` is undefined on it and dies at runtime. `.toDate()` is
   * the bridge, and it is the only way to hand this to anything in src/lib.
   */
  drop_at: DateTime;
  pickup_point: string;
  status: "open" | "closed";
};

type DemandRow = {
  ingredient: { id: RecordId; name: string; shelf_life_days?: number };
  qty_kg: number;
  rupiah: number;
  orang: number;
};

type HeadlineRow = { orang: number; porsi: number; rupiah: number };

const rid = (record: RecordId): string => String(record.id);

/**
 * Kilograms, to the gram.
 *
 * `math::sum` over a float column drifts — 0.3 + 1.0 + 1.25 + 0.2 comes back
 * 3.1999999999999997, observed, not theorised. The column is genuinely
 * fractional so this is the price of it (`surplus.quantity_kg` already pays it),
 * and the boundary is the honest place to settle: a gram is finer than anyone
 * harvests to, and "2.75" is what the farmer is owed on screen.
 */
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Rupiah and headcounts are integers.
 *
 * They are declared `int` in the schema and still arrive as floats — `math::sum`
 * returns 11000.0 and 10.0 for int columns (observed on 3.2.1), and a template
 * would happily print "Rp11000.0". Coerce once, here, rather than at each of the
 * places that render one.
 */
const int = (n: number): number => Math.round(n);

// ---------------------------------------------------------------------------
// the query
// ---------------------------------------------------------------------------

/**
 * What this vendor has to harvest for one drop.
 *
 * Four statements, one round trip. The vendor scoping is the `IN $mine` clause
 * and it stays in the database: filtering here would mean shipping every other
 * vendor's demand to this vendor's browser and trimming it there, which is not a
 * filter, it is a leak with a filter drawn on top.
 */
export async function vendorDemand(
  user: CurrentUser,
  token: string,
  offer: string,
): Promise<Demand> {
  const vendor = await getVendor(user, token);
  if (!vendor) throw badRequest("Open your shop first — a drop is something you supply.");

  return withDb(async (db) => {
    // NOTE THE SHAPE OF THIS TUPLE. `LET` is a statement and gets a slot in the
    // result array like any other, so this is FOUR results, not three — the
    // third is the LET's own empty answer. Getting that wrong does not throw and
    // does not warn: `demandRows` binds to the LET's result, every line silently
    // disappears, and the headline above it keeps rendering 47 orang so the
    // screen looks alive. Caught here only by checking the numbers against
    // `bun scripts/demo-drop.ts`, which is the whole lesson of this subsystem.
    const [offerRows, headlineRows, , demandRows] = await db.query<
      [OfferRow[], HeadlineRow[], unknown, DemandRow[]]
    >(
      `SELECT * FROM $offer;

       SELECT orang, porsi, rupiah FROM offer_headline WHERE offer = $offer;

       LET $mine = (SELECT VALUE ingredient FROM listing WHERE vendor = $vendor);
       SELECT ingredient, qty_kg, rupiah, orang
       FROM demand
       WHERE offer = $offer AND ingredient IN $mine
       ORDER BY qty_kg DESC
       FETCH ingredient;`,
      { offer: new RecordId("offer", offer), vendor: vendorId(user) },
    );

    const row = offerRows?.[0];
    if (!row) throw notFound("No such drop.");
    // A vendor only has one region, and their listings only exist in it. Without
    // this, a Bandung shop asking for a Jakarta drop would match on ingredient
    // alone — they list kubis, Jakarta wants kubis — and be told to harvest for
    // a collection point 150km away. `IN $mine` is an ingredient filter; it was
    // never a regional one.
    if (row.region !== vendor.region) {
      throw forbidden(
        `That drop is in ${row.region} and your shop is in ${vendor.region}.`,
      );
    }

    const lines: DemandLine[] = (demandRows ?? []).map((line) => ({
      ingredient: rid(line.ingredient.id),
      name: line.ingredient.name,
      qtyKg: round3(line.qty_kg),
      rupiah: int(line.rupiah),
      orang: int(line.orang),
      shelfLifeDays: line.ingredient.shelf_life_days ?? null,
      harvestOffsetHours: harvestOffsetHours(line.ingredient.shelf_life_days ?? null),
    }));

    // The clock is over THIS VENDOR's lines, not the whole drop. Someone else's
    // pakcoy is a real constraint on the collection point, but it is not a reason
    // to get Budi out of bed at five for cabbage that keeps for a fortnight. The
    // card is a work instruction, so it answers for the work this vendor does.
    const items: HarvestItem[] = lines.map((line) => ({
      ingredient: line.ingredient,
      name: line.name,
      shelfLifeDays: line.shelfLifeDays,
    }));
    const plan = dropClock(items);
    const head = headlineRows?.[0];

    return {
      offer: {
        id: rid(row.id),
        title: row.title,
        region: row.region,
        dropAt: row.drop_at.toISOString(),
        pickupPoint: row.pickup_point ?? "",
        status: row.status,
      },
      // No orders yet is a real state, and it is zero — not an error and not a
      // spinner. The view simply has no row for an offer nobody has ordered from.
      headline: head
        ? { orang: int(head.orang), porsi: int(head.porsi), rupiah: int(head.rupiah) }
        : { orang: 0, porsi: 0, rupiah: 0 },
      lines,
      harvest: {
        dropMinusHours: plan.dropMinusHours,
        harvestAt: harvestAt(row.drop_at.toDate(), plan)?.toISOString() ?? null,
        setBy: plan.setBy,
        unknown: plan.unknown,
      },
      ethylene: ethyleneWarning(items),
    };
  }, token);
}

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

export const demandRoutes = new Elysia({ prefix: "/vendor" }).get(
  "/demand",
  async ({ query, cookie }) => {
    const { user, token } = await currentUser(cookie);
    return await vendorDemand(user, token, query.offer);
  },
  {
    // Offer ids are minted by the seed as readable slugs, same charset as a path
    // segment. POLL THIS, 3-5s — there is no LIVE SELECT here: it is unavailable
    // over the HTTP /sql endpoint this app's SDK talks, and the view is
    // incrementally maintained, so a poll is a cheap indexed read of one row per
    // ingredient. Nobody in the room can tell the difference.
    query: t.Object({ offer: t.String({ pattern: "^[a-z0-9_]{1,64}$" }) }),
  },
);
