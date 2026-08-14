// The storefront: browsing a region's shops, and buying from one of them.
//
// This is the half docs/vendor.md called out as missing — "a cook can see the
// glut and the shop, but there is no order, no cart, no payment. Listings are an
// availability signal, not a storefront."
//
// ---------------------------------------------------------------------------
// NOT THE SAME THING AS A DROP
// ---------------------------------------------------------------------------
// ./offers.ts is a pooled, anonymous claim against a REGION: many cooks, one
// date, and the farmer sees 60kg without learning who wanted it. This is a named
// transaction with a named shop — somebody has to hand somebody else a bag — so
// both parties read it and there is no aggregate hiding anyone.
//
// It is also where "who commits this stock?" finally has an answer. A drop
// cannot say (an offer is regional, and two Jakarta shops both sell kubis, so it
// needs an allocation policy nobody has chosen); a purchase names its listing,
// so the `sold` view is exact.
//
// ---------------------------------------------------------------------------
// THE VALIDATION HERE IS A COURTESY. THE SCHEMA IS THE BOUNDARY.
// ---------------------------------------------------------------------------
// The user's own record-access token talks to SurrealDB (docs/auth.md), so
// anyone holding one can POST past this file entirely. Every rule below is also
// an ASSERT or a permission in db/schema.surql — the price, the courier, the
// shop, the ownership. What this file adds is a sentence instead of a constraint
// violation. Verified by trying it: "100kg of pakcoy for Rp1" is rejected by the
// database, not by this code.
import { Elysia, t } from "elysia";
import { DateTime, RecordId } from "surrealdb";
import { inspectBasket, lineTotal, type BasketLine } from "@gh7/core/basket";
import { type CourierId } from "@gh7/core/expedition";
import { currentUser } from "./group-channel";
import { withDb } from "./db";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { addToPantry } from "./pantry";
import { getVendor, vendorId, wrote } from "./vendor";
import type { CurrentUser } from "./current-user";

// ---------------------------------------------------------------------------
// shapes
// ---------------------------------------------------------------------------

export type ShopListing = {
  ingredient: string;
  /** English, from the ingredient's `name_en` — see db/schema.surql. */
  name: string;
  /** The ingredient's photo under public/, or null. */
  image: string | null;
  priceIdrPerKg: number;
  /** What the shop listed. `remainingKg` is what you can actually buy. */
  quantityKg: number;
  /** Listed minus sold — derived from the `sold` view, never a stored counter. */
  remainingKg: number;
  couriers: CourierId[];
  shelfLifeDays: number | null;
};

export type Shop = {
  vendor: string;
  name: string;
  region: string;
  address: string;
  couriers: CourierId[];
  listings: ShopListing[];
};

export type PurchaseLine = {
  ingredient: string;
  name: string;
  qtyKg: number;
  priceIdrPerKg: number;
  priceIdr: number;
};

export type Purchase = {
  id: string;
  vendor: string;
  vendorName: string;
  /** Only present to the vendor — a cook does not need their own name back. */
  buyerName: string | null;
  courier: CourierId;
  status: "pending" | "confirmed" | "delivered";
  createdAt: string;
  lines: PurchaseLine[];
  /** Summed from the lines. Never stored — see db/schema.surql. */
  total: number;
};

type ListingRow = {
  vendor: RecordId;
  vendor_name: string;
  vendor_region: string;
  vendor_address: string;
  vendor_couriers: string[];
  id: RecordId;
  ingredient: RecordId;
  name: string;
  image?: string;
  price_idr_per_kg: number;
  quantity_kg: number;
  couriers: string[];
  shelf_life_days?: number;
};

type SoldRow = { listing: RecordId; qty_kg: number };

type PurchaseRow = {
  id: RecordId;
  vendor: RecordId;
  vendor_name: string;
  buyer_name?: string;
  courier: CourierId;
  status: "pending" | "confirmed" | "delivered";
  created_at: DateTime;
};

type PurchaseLineRow = {
  purchase: RecordId;
  ingredient: RecordId;
  name: string;
  qty_kg: number;
  price_idr_per_kg: number;
  price_idr: number;
};

const rid = (record: RecordId): string => String(record.id);
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const int = (n: number): number => Math.round(n);

/**
 * A purchase's id is derived from the caller and a client-supplied key.
 *
 * NOT from (user, vendor) like an order is from (user, offer) — buying twice from
 * the same shop is ordinary, and collapsing those would silently overwrite last
 * week's purchase with this week's. But a random id would make a double tap two
 * purchases: charged twice, and 4kg of someone's cabbage committed for a basket
 * of 2. The key is the client saying "this is the same basket I just tried to
 * buy", so a retry lands on the same record.
 */
const purchaseId = (user: CurrentUser, key: string) =>
  new RecordId("purchase", `${user.uid}_${key}`);

// ---------------------------------------------------------------------------
// browsing
// ---------------------------------------------------------------------------

/**
 * Every shop in a region and what they have left.
 *
 * Two statements, one round trip: the listings, and the `sold` view. Joined here
 * rather than in SurrealQL because a computed view cannot join to its source —
 * `sold` groups `purchase_line` by listing, and `surplus` groups `listing`, and
 * neither can subtract the other. That is also why `surplus.quantity_kg` is
 * gross: it counts stock that is already spoken for. Nothing ranks on quantity
 * (see SurplusRow in src/lib/search.ts), so it misleads nobody today — but it is
 * a real gap, and it is written down in docs/vendor.md rather than forgotten.
 */
export async function browseRegion(token: string, region: string): Promise<Shop[]> {
  return withDb(async (db) => {
    const [listingRows, soldRows] = await db.query<[ListingRow[], SoldRow[]]>(
      // ingredient.name_en, not ingredient.name: the shopper reads English.
      // The vendor's own shelf does the same (src/server/vendor.ts) — a shop
      // that lists "Wortel" to its owner and "Carrot" to its customers is one
      // shop with two stories.
      `SELECT id, vendor, vendor.name AS vendor_name, vendor.region AS vendor_region,
              vendor.address AS vendor_address, vendor.couriers AS vendor_couriers,
              ingredient, ingredient.name_en AS name, ingredient.image AS image,
              ingredient.shelf_life_days AS shelf_life_days,
              price_idr_per_kg, quantity_kg, couriers
       FROM listing
       WHERE region = $region AND status = 'active' AND quantity_kg > 0
       ORDER BY name;

       SELECT listing, qty_kg FROM sold;`,
      { region },
    );

    const sold = new Map((soldRows ?? []).map((row) => [String(row.listing), row.qty_kg]));
    const shops = new Map<string, Shop>();

    for (const row of listingRows ?? []) {
      const key = rid(row.vendor);
      if (!shops.has(key)) {
        shops.set(key, {
          vendor: key,
          name: row.vendor_name,
          region: row.vendor_region,
          address: row.vendor_address ?? "",
          couriers: (row.vendor_couriers ?? []) as CourierId[],
          listings: [],
        });
      }
      const takenKg = sold.get(String(row.id)) ?? 0;
      shops.get(key)!.listings.push({
        ingredient: rid(row.ingredient),
        name: row.name,
        image: row.image ?? null,
        priceIdrPerKg: row.price_idr_per_kg,
        quantityKg: round3(row.quantity_kg),
        // Never negative: an oversell (see `shortfalls` — the stock check is
        // advisory, not a lock) would otherwise render as "-2 kg left", which
        // reads as a bug rather than as the shop being out.
        remainingKg: round3(Math.max(0, row.quantity_kg - takenKg)),
        couriers: (row.couriers ?? []) as CourierId[],
        shelfLifeDays: row.shelf_life_days ?? null,
      });
    }

    // Shops with nothing left still have listings, but nothing buyable — drop
    // them rather than render an empty storefront.
    return [...shops.values()].filter((shop) =>
      shop.listings.some((listing) => listing.remainingKg > 0),
    );
  }, token);
}

// ---------------------------------------------------------------------------
// buying
// ---------------------------------------------------------------------------

export type PurchaseInput = {
  /** Idempotency key — see `purchaseId`. */
  key: string;
  vendor: string;
  courier: CourierId;
  box: { ingredient: string; qtyKg: number }[];
};

/**
 * Buy a basket from one shop.
 *
 * ---------------------------------------------------------------------------
 * create(), NOT upsert(). THIS IS NOT STYLE.
 * ---------------------------------------------------------------------------
 * `purchase_line` is `FOR update NONE` — a sale is immutable. UPSERT consults
 * the UPDATE permission EVEN WHEN THE RECORD DOES NOT EXIST, so every line write
 * came back `undefined`: denied, no error, status OK. The purchase landed and
 * its lines silently did not — a receipt for nothing, and stock that was never
 * committed. Only `wrote()` turned that into a 403 instead of a cheerful 200.
 * Verified against 3.2.1: identical body, `upsert()` denied, `create()` fine.
 *
 * So idempotency cannot lean on upsert here, and does not need to: a purchase is
 * immutable, so a retry of the same key is the same purchase and we hand back
 * what is already there. A DIFFERENT basket is a different key — editing a sale
 * is not a thing, because the farmer may already be picking it.
 */
export async function buy(
  user: CurrentUser,
  token: string,
  input: PurchaseInput,
): Promise<Purchase> {
  return withDb(async (db) => {
    const id = purchaseId(user, input.key);
    // The retry path, checked FIRST and deliberately before any validation: a
    // second tap must not be refused because the shop sold out in between. That
    // basket is already bought; re-answering it is the whole point of the key.
    const [already] = await db.query<[unknown[]]>("SELECT VALUE id FROM $id", { id });
    if (already?.length) {
      const [one] = await loadPurchases(db, { purchase: id });
      if (one) return one;
    }

    const shopId = new RecordId("vendor", input.vendor);
    const [listingRows, soldRows] = await db.query<[ListingRow[], SoldRow[]]>(
      `SELECT id, vendor, vendor.name AS vendor_name, vendor.region AS vendor_region,
              vendor.address AS vendor_address, vendor.couriers AS vendor_couriers,
              ingredient, ingredient.name_en AS name, ingredient.image AS image,
              ingredient.shelf_life_days AS shelf_life_days,
              price_idr_per_kg, quantity_kg, couriers
       FROM listing
       WHERE vendor = $vendor AND status = 'active' AND ingredient IN $ids;

       SELECT listing, qty_kg FROM sold WHERE listing.vendor = $vendor;`,
      { vendor: shopId, ids: input.box.map((line) => new RecordId("ingredient", line.ingredient)) },
    );

    const byIngredient = new Map((listingRows ?? []).map((row) => [rid(row.ingredient), row]));
    const missing = input.box.filter((line) => !byIngredient.has(line.ingredient));
    if (missing.length > 0) {
      // Covers three different facts on purpose — no such shop, not stocked, or
      // paused — because distinguishing them would tell a stranger what a shop
      // has chosen to stop selling.
      throw notFound(`This shop is not selling ${missing.map((m) => m.ingredient).join(", ")}.`);
    }

    const sold = new Map((soldRows ?? []).map((row) => [String(row.listing), row.qty_kg]));
    const lines: BasketLine[] = input.box.map((line) => {
      const row = byIngredient.get(line.ingredient)!;
      return {
        ingredient: line.ingredient,
        name: row.name,
        qtyKg: line.qtyKg,
        priceIdrPerKg: row.price_idr_per_kg,
        shelfLifeDays: row.shelf_life_days ?? null,
        couriers: (row.couriers ?? []) as CourierId[],
        remainingKg: Math.max(0, row.quantity_kg - (sold.get(String(row.id)) ?? 0)),
      };
    });

    // The same judgement the browser ran before enabling the button, re-run
    // where it cannot be skipped. Still not the boundary — the schema is — but
    // it is what turns "constraint violation on field `listing`" into a sentence.
    const verdict = inspectBasket(lines, input.courier);
    if (!verdict.ok) throw conflict(verdict.problem ?? "This basket cannot be bought.");

    wrote(
      await db.create<PurchaseRow>(id).content({
        // READONLY and required: `user = $auth.id` IS the create permission, so
        // omitting it denies the write.
        user: new RecordId("user", user.uid),
        vendor: shopId,
        courier: input.courier,
        // status omitted — DEFAULT 'pending' fires on create.
      }),
      "You cannot buy from this shop.",
    );

    for (const line of lines) {
      const row = byIngredient.get(line.ingredient)!;
      wrote(
        await db
          .create(new RecordId("purchase_line", `${user.uid}_${input.key}_${line.ingredient}`))
          .content({
            purchase: id,
            user: new RecordId("user", user.uid),
            vendor: shopId,
            listing: row.id,
            ingredient: row.ingredient,
            qty_kg: line.qtyKg,
            // Both are re-derived by an ASSERT against the listing before the
            // write lands (db/schema.surql), so sending them is us agreeing with
            // the database rather than telling it anything. lineTotal rounds
            // exactly as math::round does — if it ever did not, this write would
            // fail rather than store a wrong price.
            price_idr_per_kg: row.price_idr_per_kg,
            price_idr: lineTotal(line),
          }),
        `You cannot buy ${line.name} from this shop.`,
      );
    }

    const saved = await loadPurchases(db, { purchase: id });
    const one = saved[0];
    if (!one) throw badRequest("The purchase did not save.");

    // Put the shopping away. Deliberately AFTER the purchase is known to have
    // landed, and deliberately not allowed to fail it: the sale is the fact the
    // farmer acts on, and refusing a completed purchase because a convenience
    // write to the buyer's own kitchen list hiccuped would be the tail wagging
    // the dog. The cook can always add it by hand — the pantry is theirs.
    await addToPantry(
      user,
      token,
      lines.map((line) => line.ingredient),
    ).catch((error: unknown) => {
      console.error("purchase landed but the pantry write did not:", error);
    });

    return one;
  }, token);
}

export async function withdraw(user: CurrentUser, token: string, purchase: string): Promise<void> {
  await withDb(async (db) => {
    // RecordId, NOT StringRecordId. A purchase id embeds the client's uuid key,
    // so it is full of dashes — and StringRecordId re-parses the whole
    // "purchase:xyz-abc" string, where those dashes are not part of an
    // identifier. It resolves to nothing and every call 404s, including the ones
    // that should have worked. RecordId takes the id part verbatim and quotes it.
    const id = new RecordId("purchase", purchase);
    // Lines first. A line outliving its purchase stays counted by the `sold`
    // view — stock committed to a sale that no longer exists, with nothing left
    // pointing at it to notice.
    await db.query("DELETE purchase_line WHERE purchase = $purchase", { purchase: id });
    const [deleted] = await db.query<[unknown[]]>("DELETE $purchase RETURN BEFORE", {
      purchase: id,
    });
    // Cannot tell 404 from 403 from "already confirmed" — all three come back
    // empty (the delete permission checks `status = 'pending'`). Say the safest
    // thing, and say the likely one: a confirmed purchase is the common case.
    if (!deleted?.length) {
      throw notFound("No such pending purchase — a confirmed one cannot be withdrawn here.");
    }
  }, token);
}

// ---------------------------------------------------------------------------
// reading purchases
// ---------------------------------------------------------------------------

/**
 * Purchases plus their lines, in two statements rather than N+1.
 *
 * The permissions do the scoping, not the filter: `purchase` is
 * `user = $auth.id OR vendor.owner = $auth.id`, so the same query returns a
 * cook's own purchases to the cook and a shop's incoming sales to the vendor.
 * That is why this takes a `where` for the shape of the question and never for
 * who is asking — adding `WHERE user = $auth.id` here would look like security
 * and be decoration.
 */
async function loadPurchases(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  scope: { purchase?: RecordId; vendor?: RecordId },
): Promise<Purchase[]> {
  const filter = scope.purchase ? "id = $purchase" : scope.vendor ? "vendor = $vendor" : "true";
  const [rows, lineRows] = await db.query<[PurchaseRow[], PurchaseLineRow[]]>(
    // `name ?? username` because a vendor has to be able to call the buyer
    // something, and a password account has no display name — only Google users
    // arrive with one (db/schema.surql). Both are readable by any signed-in user;
    // `email` deliberately is not, and is not asked for here.
    `SELECT id, vendor, vendor.name AS vendor_name,
            (user.name ?? user.username) AS buyer_name,
            courier, status, created_at
     FROM purchase WHERE ${filter} ORDER BY created_at DESC;

     SELECT purchase, ingredient, ingredient.name_en AS name, qty_kg, price_idr_per_kg, price_idr
     FROM purchase_line WHERE ${filter.replace("id =", "purchase =")} ORDER BY name;`,
    { purchase: scope.purchase, vendor: scope.vendor },
  );

  const linesBy = new Map<string, PurchaseLine[]>();
  for (const row of lineRows ?? []) {
    const key = String(row.purchase);
    if (!linesBy.has(key)) linesBy.set(key, []);
    linesBy.get(key)!.push({
      ingredient: rid(row.ingredient),
      name: row.name,
      qtyKg: round3(row.qty_kg),
      priceIdrPerKg: int(row.price_idr_per_kg),
      priceIdr: int(row.price_idr),
    });
  }

  return (rows ?? []).map((row) => {
    const lines = linesBy.get(String(row.id)) ?? [];
    return {
      id: rid(row.id),
      vendor: rid(row.vendor),
      vendorName: row.vendor_name,
      buyerName: row.buyer_name ?? null,
      courier: row.courier,
      status: row.status,
      createdAt: row.created_at.toDate().toISOString(),
      lines,
      // Summed, never stored: a total the client sends is a total the client
      // chose, and the lines are the only price-asserted thing here.
      total: lines.reduce((sum, line) => sum + line.priceIdr, 0),
    };
  });
}

/** This cook's own purchases — scoped by the table permission, not by a filter. */
export async function myPurchases(token: string): Promise<Purchase[]> {
  return withDb((db) => loadPurchases(db, {}), token);
}

/** Sales into this vendor's shop, pending first. */
export async function shopSales(user: CurrentUser, token: string): Promise<Purchase[]> {
  const shop = await getVendor(user, token);
  if (!shop) throw badRequest("Open your shop first.");
  const sales = await withDb((db) => loadPurchases(db, { vendor: vendorId(user) }), token);
  // Pending first: the list is a worklist, and the only rows that need anything
  // doing are the ones nobody has picked yet.
  const rank = { pending: 0, confirmed: 1, delivered: 2 } as const;
  return sales.sort((a, b) => rank[a.status] - rank[b.status]);
}

/** Move a sale along. Vendor only — enforced by `FOR update` in the schema. */
export async function setSaleStatus(
  user: CurrentUser,
  token: string,
  purchase: string,
  status: "confirmed" | "delivered",
): Promise<Purchase> {
  return withDb(async (db) => {
    // RecordId, not StringRecordId — see withdraw().
    const id = new RecordId("purchase", purchase);
    const [found] = await db.query<[{ vendor: RecordId }[]]>("SELECT vendor FROM $purchase", {
      purchase: id,
    });
    if (!found?.[0]) throw notFound("No such sale.");
    if (String(found[0].vendor.id) !== user.uid) throw forbidden("That is not your shop's sale.");

    wrote(
      // update().merge(), not content(): a CONTENT replace would drop every
      // other field, and they are all READONLY — so it would not merely be
      // wrong, it would raise. Same idiom as the fan-out in ./vendor.ts.
      await db.update(id).merge({ status }),
      // The schema's `FOR update WHERE vendor.owner = $auth.id` is what actually
      // refuses this, silently. The check above should have caught it — so if we
      // are here, the two disagree, and that is worth saying plainly.
      "The database refused to update this sale.",
    );
    const [one] = await loadPurchases(db, { purchase: id });
    if (!one) throw notFound("No such sale.");
    return one;
  }, token);
}

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

const courierId = t.Union([
  t.Literal("AMBIL_SENDIRI"),
  t.Literal("INSTAN"),
  t.Literal("SAMEDAY"),
  t.Literal("JNE_REG"),
  t.Literal("JNT_REG"),
  t.Literal("SICEPAT_REG"),
  t.Literal("KARGO"),
]);

const buyBody = t.Object({
  // A uuid the client mints per basket. Bounded to the charset a record id can
  // hold, since it is concatenated into one.
  key: t.String({ pattern: "^[a-f0-9-]{8,64}$" }),
  vendor: t.String({ pattern: "^[a-z0-9_]{1,64}$" }),
  courier: courierId,
  box: t.Array(
    t.Object({
      ingredient: t.String({ pattern: "^[A-Z][A-Z0-9_]{0,63}$" }),
      qtyKg: t.Number({ minimum: 0.01, maximum: 1000 }),
    }),
    { minItems: 1, maxItems: 40 },
  ),
});

export const marketRoutes = new Elysia({ prefix: "/market" })
  .get(
    "/",
    async ({ query, cookie }) => {
      const { token } = await currentUser(cookie);
      return { shops: await browseRegion(token, query.region) };
    },
    { query: t.Object({ region: t.String({ pattern: "^[A-Z][A-Z_]{1,31}$" }) }) },
  )
  .get("/purchases", async ({ cookie }) => {
    const { token } = await currentUser(cookie);
    return { purchases: await myPurchases(token) };
  })
  .post(
    "/purchases",
    async ({ body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return { purchase: await buy(user, token, body) };
    },
    { body: buyBody },
  )
  .delete(
    "/purchases/:id",
    async ({ params, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await withdraw(user, token, params.id);
      return { ok: true };
    },
    { params: t.Object({ id: t.String({ pattern: "^[A-Za-z0-9_-]{1,128}$" }) }) },
  );

export const salesRoutes = new Elysia({ prefix: "/vendor" })
  .get("/sales", async ({ cookie }) => {
    const { user, token } = await currentUser(cookie);
    return { sales: await shopSales(user, token) };
  })
  .patch(
    "/sales/:id",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return { sale: await setSaleStatus(user, token, params.id, body.status) };
    },
    {
      params: t.Object({ id: t.String({ pattern: "^[A-Za-z0-9_-]{1,128}$" }) }),
      body: t.Object({ status: t.Union([t.Literal("confirmed"), t.Literal("delivered")]) }),
    },
  );
