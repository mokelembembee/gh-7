// The cook's half of a drop: what is being cooked, and claiming a share of it.
//
// Everything a vendor sees on their dashboard (src/server/demand.ts) is an
// aggregate of what this file writes. The two never share a table permission:
// a cook writes `order` / `order_line` and can only ever see their own; a vendor
// reads the `demand` / `offer_headline` views and can never see anyone's.
//
// SAME WARNING AS src/server/vendor.ts, and it is the reason `wrote()` is
// imported from there rather than reinvented: a SurrealDB permission denial is a
// SILENT NO-OP. The write returns an empty result with status OK. Do not add a
// bare create/upsert/delete to this file.
import { Elysia, t } from "elysia";
import { DateTime, RecordId } from "surrealdb";
import { currentUser } from "./group-channel";
import { withDb } from "./db";
import { badRequest, conflict, notFound } from "./errors";
import { wrote } from "./vendor";
import type { CurrentUser } from "./current-user";

// ---------------------------------------------------------------------------
// shapes
// ---------------------------------------------------------------------------

export type Offer = {
  id: string;
  title: string;
  region: string;
  recipe: string | null;
  recipeTitle: string | null;
  dropAt: string;
  pickupPoint: string;
  status: "open" | "closed";
  /** The whole room so far. Zero is a real answer, not a missing one. */
  headline: { orang: number; porsi: number; rupiah: number };
};

export type OrderLine = { ingredient: string; name: string; qtyKg: number; priceIdr: number };

/**
 * What a drop's region has going spare, and what it costs.
 *
 * The MENU a cook orders from — and it is the `surplus` view, not a shop's
 * listings, because a drop is regional: the price is the region's floor (the
 * same one `placeOrder` charges and the same one search quoted when it told this
 * cook to cook kubis). Which shop actually supplies it is not decided here, and
 * that is the whole difference from ./market.ts — see the note there.
 */
export type MenuItem = {
  ingredient: string;
  name: string;
  priceIdrPerKg: number;
  /** Null where FoodKeeper has no numeric fridge life — unknown, not fresh. */
  shelfLifeDays: number | null;
};

export type Order = {
  offer: string;
  servings: number;
  totalPrice: number;
  box: OrderLine[];
};

type OfferRow = {
  id: RecordId;
  title: string;
  region: string;
  recipe?: RecordId;
  recipe_title?: string;
  /** The SDK's class, not a JS Date — see the note in ./demand.ts. */
  drop_at: DateTime;
  pickup_point: string;
  status: "open" | "closed";
  orang?: number;
  porsi?: number;
  rupiah?: number;
};

type OrderRow = { id: RecordId; servings: number; total_price: number };
type LineRow = {
  ingredient: { id: RecordId; name: string };
  qty_kg: number;
  price_idr: number;
};

const rid = (record: RecordId): string => String(record.id);
const int = (n: number | undefined): number => Math.round(n ?? 0);
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * An order's id is derived from (user, offer), and a line's from (order,
 * ingredient) — the same trick, and the same reason, as `listingId` in
 * src/server/vendor.ts.
 *
 * Both pairs are UNIQUE indexes in the schema already, so deriving the id means
 * a re-submit UPDATES rather than colliding. That is what makes "change my
 * order" the same code path as "place my order", and it is what stops a double
 * tap from becoming two claims on the same drop — the thing the headline's
 * `count() AS orang` depends on to mean people.
 */
const orderId = (user: CurrentUser, offer: string) =>
  new RecordId("order", `${user.uid}_${offer}`);
const lineId = (user: CurrentUser, offer: string, ingredient: string) =>
  new RecordId("order_line", `${user.uid}_${offer}_${ingredient}`);

// ---------------------------------------------------------------------------
// reading
// ---------------------------------------------------------------------------

/** Drops a cook can still join, newest first. */
export async function listOffers(token: string, region?: string): Promise<Offer[]> {
  return withDb(async (db) => {
    const [rows] = await db.query<[OfferRow[]]>(
      `SELECT *, recipe.title AS recipe_title,
              (SELECT VALUE orang FROM offer_headline WHERE offer = $parent.id)[0] AS orang,
              (SELECT VALUE porsi FROM offer_headline WHERE offer = $parent.id)[0] AS porsi,
              (SELECT VALUE rupiah FROM offer_headline WHERE offer = $parent.id)[0] AS rupiah
       FROM offer
       WHERE status = 'open' AND ($region = NONE OR region = $region)
       ORDER BY drop_at ASC`,
      { region: region ?? undefined },
    );
    return (rows ?? []).map(serializeOffer);
  }, token);
}

/** The region's surplus, named — see MenuItem. */
export async function regionMenu(token: string, region: string): Promise<MenuItem[]> {
  return withDb(async (db) => {
    const [rows] = await db.query<
      [{ ingredient: RecordId; name: string; price_idr_per_kg: number; shelf_life_days?: number }[]]
    >(
      `SELECT ingredient, ingredient.name AS name, price_idr_per_kg,
              ingredient.shelf_life_days AS shelf_life_days
       FROM surplus WHERE region = $region ORDER BY name`,
      { region },
    );
    return (rows ?? []).map((row) => ({
      ingredient: rid(row.ingredient),
      name: row.name,
      priceIdrPerKg: row.price_idr_per_kg,
      shelfLifeDays: row.shelf_life_days ?? null,
    }));
  }, token);
}

function serializeOffer(row: OfferRow): Offer {
  return {
    id: rid(row.id),
    title: row.title,
    region: row.region,
    recipe: row.recipe ? rid(row.recipe) : null,
    recipeTitle: row.recipe_title ?? null,
    dropAt: row.drop_at.toISOString(),
    pickupPoint: row.pickup_point ?? "",
    status: row.status,
    headline: { orang: int(row.orang), porsi: int(row.porsi), rupiah: int(row.rupiah) },
  };
}

/** This cook's own order for a drop, or null. */
export async function getOrder(
  user: CurrentUser,
  token: string,
  offer: string,
): Promise<Order | null> {
  return withDb(async (db) => {
    const [orderRows, lineRows] = await db.query<[OrderRow[], LineRow[]]>(
      `SELECT * FROM $order;
       SELECT ingredient, qty_kg, price_idr FROM order_line
       WHERE order = $order ORDER BY ingredient FETCH ingredient;`,
      { order: orderId(user, offer) },
    );
    const row = orderRows?.[0];
    if (!row) return null;
    return {
      offer,
      servings: row.servings,
      totalPrice: int(row.total_price),
      box: (lineRows ?? []).map((line) => ({
        ingredient: rid(line.ingredient.id),
        name: line.ingredient.name,
        qtyKg: round3(line.qty_kg),
        priceIdr: int(line.price_idr),
      })),
    };
  }, token);
}

// ---------------------------------------------------------------------------
// writing
// ---------------------------------------------------------------------------

export type OrderInput = {
  servings: number;
  box: { ingredient: string; qtyKg: number }[];
};

/**
 * Place or change this cook's order against a drop.
 *
 * THE CLIENT DOES NOT NAME THE PRICE. It asks for kilograms; the money is
 * looked up here from the `surplus` view — the same regional floor price the
 * cook was quoted when search told them to cook this, and the same one the
 * vendor's dashboard sums back up. Letting the browser post a price would mean
 * the farmer's rupiah total is whatever the last person to open devtools said
 * it was.
 *
 * Idempotent by construction (see `orderId`), so this is both "order" and
 * "change my order" — and a double submit is one claim, which is what the
 * headline's count() depends on.
 */
export async function placeOrder(
  user: CurrentUser,
  token: string,
  offer: string,
  input: OrderInput,
): Promise<Order> {
  if (input.box.length === 0) throw badRequest("An empty box is not an order.");

  return withDb(async (db) => {
    const [offerRows] = await db.query<[OfferRow[]]>("SELECT * FROM $offer", {
      offer: new RecordId("offer", offer),
    });
    const drop = offerRows?.[0];
    if (!drop) throw notFound("No such drop.");
    if (drop.status !== "open") throw conflict("That drop has closed.");

    // Price every line off the region's floor, in one query rather than one per
    // ingredient. A row missing here means nobody in this region is selling it —
    // which is a real answer ("you cannot order that here"), not a zero.
    const ids = input.box.map((line) => new RecordId("ingredient", line.ingredient));
    const [priceRows] = await db.query<
      [{ ingredient: RecordId; price_idr_per_kg: number }[]]
    >(
      `SELECT ingredient, price_idr_per_kg FROM surplus
       WHERE region = $region AND ingredient IN $ids`,
      { region: drop.region, ids },
    );
    const prices = new Map(
      (priceRows ?? []).map((row) => [rid(row.ingredient), row.price_idr_per_kg]),
    );
    const missing = input.box.filter((line) => !prices.has(line.ingredient));
    if (missing.length > 0) {
      throw conflict(
        `Nobody in ${drop.region} is selling ${missing.map((m) => m.ingredient).join(", ")} right now.`,
      );
    }

    const priced = input.box.map((line) => ({
      ...line,
      // Rupiah is an int all the way down (db/schema.surql) — round here, once,
      // rather than let 0.3kg × 4000 arrive as 1200.0000000000002.
      priceIdr: Math.round(line.qtyKg * prices.get(line.ingredient)!),
    }));
    const totalPrice = priced.reduce((sum, line) => sum + line.priceIdr, 0);

    // The order first: order_line's create permission traverses `order.user`, so
    // the order has to exist before any line can point at it.
    wrote(
      await db.upsert<OrderRow>(orderId(user, offer)).content({
        // Both READONLY and both required on the first write — `user = $auth.id`
        // is the create permission itself. Restating an unchanged READONLY value
        // is fine; changing one is what raises. Same dance as setVendor.
        user: new RecordId("user", user.uid),
        offer: new RecordId("offer", offer),
        servings: input.servings,
        total_price: totalPrice,
        // created_at omitted: READONLY, preserved across a CONTENT replace, and
        // *setting* it is what fails. See src/server/vendor.ts.
      }),
      "You cannot order on this drop.",
    );

    for (const line of priced) {
      wrote(
        await db.upsert(lineId(user, offer, line.ingredient)).content({
          order: orderId(user, offer),
          user: new RecordId("user", user.uid),
          // Denormalised, and checked by the create permission against
          // order.offer — see db/schema.surql. Get it wrong and the write is
          // refused rather than landing in the wrong farmer's harvest.
          offer: new RecordId("offer", offer),
          ingredient: new RecordId("ingredient", line.ingredient),
          qty_kg: line.qtyKg,
          price_idr: line.priceIdr,
        }),
        `You cannot put ${line.ingredient} in this box.`,
      );
    }

    // Lines the cook dropped since last time. Without this, removing kubis from
    // your box leaves its row behind and the farmer still harvests it — the
    // aggregate is only as honest as its worst stale row.
    const keep = priced.map((line) => lineId(user, offer, line.ingredient));
    await db.query("DELETE order_line WHERE order = $order AND id NOT IN $keep", {
      order: orderId(user, offer),
      keep,
    });

    const saved = await getOrder(user, token, offer);
    if (!saved) throw badRequest("The order did not save.");
    return saved;
  }, token);
}

export async function cancelOrder(user: CurrentUser, token: string, offer: string): Promise<void> {
  await withDb(async (db) => {
    // Lines first: they carry the qty the view aggregates, and an order with no
    // lines is merely an empty claim while a line with no order is a row the
    // farmer harvests against forever.
    await db.query("DELETE order_line WHERE order = $order", { order: orderId(user, offer) });
    const [deleted] = await db.query<[unknown[]]>("DELETE $order RETURN BEFORE", {
      order: orderId(user, offer),
    });
    if (!deleted?.length) throw notFound("You have no order on that drop.");
  }, token);
}

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

const offerParams = t.Object({ id: t.String({ pattern: "^[a-z0-9_]{1,64}$" }) });

const orderBody = t.Object({
  servings: t.Integer({ minimum: 1, maximum: 50 }),
  box: t.Array(
    t.Object({
      ingredient: t.String({ pattern: "^[A-Z][A-Z0-9_]{0,63}$" }),
      // Grams, at the finest. The upper bound is a sanity rail, not a policy:
      // this is a home cook's box, not a wholesale order.
      qtyKg: t.Number({ minimum: 0.01, maximum: 100 }),
    }),
    { minItems: 1, maxItems: 40 },
  ),
});

export const offerRoutes = new Elysia({ prefix: "/offers" })
  .get(
    "/",
    async ({ query, cookie }) => {
      const { token } = await currentUser(cookie);
      // The menu rides along, because a list of drops a cook cannot order from
      // is a list of dates. It is regional, so it is one array for all of them
      // rather than a copy per offer — and without a region there is no menu to
      // give, which is a real answer rather than an empty one.
      const [offers, menu] = await Promise.all([
        listOffers(token, query.region),
        query.region ? regionMenu(token, query.region) : Promise.resolve([]),
      ]);
      return { offers, menu };
    },
    { query: t.Object({ region: t.Optional(t.String({ pattern: "^[A-Z][A-Z_]{1,31}$" })) }) },
  )
  .get(
    "/:id/order",
    async ({ params, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return { order: await getOrder(user, token, params.id) };
    },
    { params: offerParams },
  )
  .put(
    "/:id/order",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return { order: await placeOrder(user, token, params.id, body) };
    },
    { params: offerParams, body: orderBody },
  )
  .delete(
    "/:id/order",
    async ({ params, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await cancelOrder(user, token, params.id);
      return { ok: true };
    },
    { params: offerParams },
  );
