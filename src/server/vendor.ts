// The vendor (tenant) side: a shop, its stock, and how its market is moving.
//
// Every query runs as the requesting user through withDb, like the rest of the
// app — the server holds no standing credentials. What makes that safe here is
// that the `vendor` and `listing` permissions in db/schema.surql do the real
// authorisation: a client cannot create a shop ($auth.role), and nobody can
// touch a shop that is not theirs (owner / vendor.owner = $auth.id).
//
// ---------------------------------------------------------------------------
// THE ONE THING TO KNOW BEFORE EDITING THIS FILE
// ---------------------------------------------------------------------------
// A SurrealDB permission denial is a SILENT NO-OP. The write returns an empty
// result with status OK; it does not raise. So this:
//
//     await db.upsert(id).content(data);        // denied -> undefined
//     return { ok: true };                      // ...and we just lied
//
// reports success for a write that never happened. Every mutation below routes
// through `wrote()`, which treats "came back with nothing" as the failure and
// says so. Do not add a bare upsert/merge/delete here — the type checker cannot
// catch this one, because "denied" and "fine" have the same static shape.
import { Elysia, t } from "elysia";
import { GeometryPoint, RecordId, type Surreal } from "surrealdb";
import { shippableCouriers, type CourierId } from "@/lib/expedition";
import { buildTrends, type ElsewhereRow, type MarketRow, type OwnListing, type Trends } from "@/lib/trends";
import { currentUser } from "./group-channel";
import { withDb } from "./db";
import { vendorRequiresTenantRole } from "./env";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import type { CurrentUser } from "./current-user";

// ---------------------------------------------------------------------------
// shapes
// ---------------------------------------------------------------------------

export type VendorProfile = {
  id: string;
  name: string;
  region: string;
  address: string;
  /** [longitude, latitude], or null. GeoJSON order, which is not map order. */
  location: [number, number] | null;
  couriers: CourierId[];
  createdAt: string;
};

export type VendorListing = {
  ingredient: string;
  name: string;
  priceIdrPerKg: number;
  quantityKg: number;
  status: "active" | "paused";
  /** Of the shop's couriers, the ones that can carry this alive. */
  couriers: CourierId[];
  /** Null where FoodKeeper has no numeric fridge life — unknown, not fresh. */
  shelfLifeDays: number | null;
  updatedAt: string;
};

type VendorRow = {
  id: RecordId;
  name: string;
  region: string;
  address: string;
  /** The SDK's own class, not a GeoJSON object — see setVendor. */
  location?: GeometryPoint;
  couriers: string[];
  created_at: Date;
};

type ListingRow = {
  ingredient: RecordId;
  name: string;
  price_idr_per_kg: number;
  quantity_kg: number;
  status: "active" | "paused";
  couriers: string[];
  shelf_life_days?: number;
  updated_at: Date;
};

const rid = (record: RecordId): string => String(record.id);

/**
 * A vendor's record id is derived from its owner rather than random.
 *
 * `vendor_owner UNIQUE` already makes it one-shop-per-tenant; deriving the id
 * as well means every lookup is a direct record fetch instead of a query, and
 * an upsert is naturally idempotent. Nothing secret is exposed — both halves
 * are opaque SurrealDB ids, and the owner link is readable anyway.
 */
const vendorId = (user: CurrentUser) => new RecordId("vendor", user.uid);
const listingId = (user: CurrentUser, ingredient: string) =>
  new RecordId("listing", `${user.uid}_${ingredient}`);

function serializeVendor(row: VendorRow): VendorProfile {
  return {
    id: rid(row.id),
    name: row.name,
    region: row.region,
    address: row.address ?? "",
    // .coordinates is [longitude, latitude] — GeoJSON order, which is the
    // reverse of how every map app shows it. Kept in that order all the way to
    // the client so there is exactly one place it could get flipped.
    location: row.location ? [...row.location.coordinates] : null,
    couriers: (row.couriers ?? []) as CourierId[],
    createdAt: row.created_at.toISOString(),
  };
}

function serializeListing(row: ListingRow): VendorListing {
  return {
    ingredient: rid(row.ingredient),
    name: row.name,
    priceIdrPerKg: row.price_idr_per_kg,
    quantityKg: row.quantity_kg,
    status: row.status,
    couriers: (row.couriers ?? []) as CourierId[],
    shelfLifeDays: row.shelf_life_days ?? null,
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Assert a write actually landed.
 *
 * See the header. SurrealDB answers a denied write with an empty result and no
 * error, so this is the only thing standing between a forbidden write and a
 * cheerful 200. `message` should say what the caller lacked, since by
 * definition we cannot ask the database why it said no.
 */
function wrote<T>(result: T | undefined | null, message: string): T {
  if (result === undefined || result === null || (Array.isArray(result) && result.length === 0)) {
    throw forbidden(message);
  }
  return result;
}

/**
 * May this user open a shop?
 *
 * Answered here so the browser does not have to guess at server config, and so
 * the refusal below can be a sentence rather than SurrealDB's silence. **This is
 * not the enforcement** — `{{VENDOR_ROLE_GATE}}` on the `vendor` table is
 * (db/schema.surql), because the user's own token is what talks to the database.
 * The two are set from the same variable but at different times: this reads the
 * env per request, the schema froze it at the last `db:migrate`. If they ever
 * disagree, the database wins and mayOpenShop is simply wrong about it — which
 * is why the message names the migration.
 */
const mayOpenShop = (user: CurrentUser): boolean =>
  !vendorRequiresTenantRole() || user.role === "tenant";

// ---------------------------------------------------------------------------
// profile
// ---------------------------------------------------------------------------

/** This tenant's shop, or null if they have not opened one yet. */
export async function getVendor(user: CurrentUser, token: string): Promise<VendorProfile | null> {
  const row = await withDb(async (db) => {
    const [rows] = await db.query<[VendorRow[]]>("SELECT * FROM $vendor", {
      vendor: vendorId(user),
    });
    return rows?.[0];
  }, token);
  return row ? serializeVendor(row) : null;
}

export type VendorProfileInput = {
  name: string;
  region: string;
  address?: string;
  location?: [number, number] | null;
  couriers: CourierId[];
};

/**
 * Create or update the caller's shop.
 *
 * Two fan-outs hang off this, and both exist because `listing` denormalises
 * from the vendor (see db/schema.surql):
 *
 *   • region — every listing carries it, because it is the surplus view's
 *     grouping key and the view only recomputes when a LISTING changes.
 *   • couriers — every listing carries the subset that can carry it alive.
 *
 * The courier fan-out can legitimately fail, and that failure is the feature:
 * dropping Instan when your pakcoy can only go by Instan would leave stock
 * nobody can receive. We refuse the profile change and name the stock rather
 * than silently pausing someone's inventory.
 */
export async function setVendor(
  user: CurrentUser,
  token: string,
  input: VendorProfileInput,
): Promise<VendorProfile> {
  if (!mayOpenShop(user)) {
    // The schema would deny this anyway — but silently, as an empty result. Say
    // the useful thing here rather than let it surface as a bare 403 later.
    throw forbidden(
      "This server only lets tenant accounts open a shop (VENDOR_REQUIRE_TENANT_ROLE).",
    );
  }
  const region = input.region.trim().toUpperCase();

  return withDb(async (db) => {
    // What the new courier list would do to existing stock, before committing
    // to it. Listings are re-derived rather than trusted: the vendor may have
    // dropped a courier that some ingredient depends on.
    const existing = await loadListingRows(db, user);
    const stranded = existing.filter(
      (row) => shippableCouriers(input.couriers, row.shelf_life_days ?? null).length === 0,
    );
    if (stranded.length > 0) {
      const names = stranded.map((row) => row.name).join(", ");
      throw conflict(
        `Those couriers cannot carry stock you already list: ${names}. ` +
          `Keep a faster courier, or remove that stock first.`,
      );
    }

    const saved = wrote(
      await db
        .upsert<VendorRow>(vendorId(user))
        .content({
          // Required even on update. On create the permission clause reads it
          // (`owner = $auth.id`), so omitting it would deny the write; on update
          // it is unchanged, which READONLY tolerates — it rejects a changed
          // value, not a restated one.
          owner: new RecordId("user", user.uid),
          name: input.name.trim(),
          region,
          address: input.address?.trim() ?? "",
          // GeometryPoint, not a { type, coordinates } literal: the SDK encodes
          // geometry from its own class and rejects the plain GeoJSON shape
          // with "Expected `geometry<point>` but found { coordinates: ... }".
          ...(input.location ? { location: new GeometryPoint(input.location) } : {}),
          couriers: input.couriers,
          // created_at is deliberately ABSENT, and this is the opposite of the
          // rule docs/data.md gives for surplus.recorded_at. A DEFAULT does not
          // re-fire on a CONTENT replace, so an omitted plain field lands as
          // NONE — but a READONLY one is preserved instead, and *setting* it
          // (even to time::now()) is what fails: "Found changed value for field
          // `created_at` ... but field is readonly". Omitting is the only thing
          // that works on both the first save and the second.
        }),
      // The vendor id is derived from the caller's own uid, so "someone else's
      // shop" is unreachable — the create gate is the only thing that can deny
      // this, and mayOpenShop above already passed. So if we are here, the app's
      // env and the schema disagree, and only re-migrating will fix it. Say that
      // rather than "you cannot edit this shop", which would be a plain lie.
      "The database refused to open this shop. If VENDOR_REQUIRE_TENANT_ROLE was " +
        "changed, re-run `bun run db:migrate` — the schema is what enforces it.",
    );

    // Fan out. Both columns are copies of vendor state, so a profile edit that
    // did not reach them would leave the surplus view grouping this shop's
    // stock under its old region — the shop moves to Bandung and its cabbage
    // keeps depressing Jakarta's ranking.
    //
    // merge() rather than content(): these are partial edits to records whose
    // price and quantity we are not touching. Checked like every other write —
    // a silently denied fan-out is precisely how the two would drift apart.
    for (const row of existing) {
      wrote(
        await db
          .update(new RecordId("listing", `${user.uid}_${rid(row.ingredient)}`))
          .merge({
            region,
            couriers: shippableCouriers(input.couriers, row.shelf_life_days ?? null),
            updated_at: new Date(),
          }),
        `Could not move your ${row.name} stock to ${region}.`,
      );
    }

    return serializeVendor(saved);
  }, token);
}

// ---------------------------------------------------------------------------
// stock
// ---------------------------------------------------------------------------

async function loadListingRows(db: Surreal, user: CurrentUser): Promise<(ListingRow & { ingredient: RecordId })[]> {
  const [rows] = await db.query<[ListingRow[]]>(
    `SELECT ingredient, ingredient.name AS name, ingredient.shelf_life_days AS shelf_life_days,
            price_idr_per_kg, quantity_kg, status, couriers, updated_at
     FROM listing WHERE vendor = $vendor ORDER BY name`,
    { vendor: vendorId(user) },
  );
  return rows ?? [];
}

export async function listListings(user: CurrentUser, token: string): Promise<VendorListing[]> {
  const rows = await withDb((db) => loadListingRows(db, user), token);
  return rows.map(serializeListing);
}

export type ListingInput = {
  priceIdrPerKg: number;
  quantityKg: number;
  status?: "active" | "paused";
};

/**
 * Put one ingredient on sale, or change its price/quantity.
 *
 * Idempotent by construction: the record id is derived from (vendor,
 * ingredient), which is also the UNIQUE index — so a double submit updates
 * rather than double-counting this shop's cabbage in its region's glut.
 */
export async function putListing(
  user: CurrentUser,
  token: string,
  ingredient: string,
  input: ListingInput,
): Promise<VendorListing> {
  return withDb(async (db) => {
    const vendor = await db.select<VendorRow>(vendorId(user)).catch(() => undefined);
    if (!vendor) throw badRequest("Open your shop first — it needs a region and a courier.");

    const [found] = await db.query<[{ id: RecordId; name: string; shelf_life_days?: number }[]]>(
      "SELECT id, name, shelf_life_days FROM $ingredient",
      { ingredient: new RecordId("ingredient", ingredient) },
    );
    const item = found?.[0];
    if (!item) throw notFound(`No ingredient called “${ingredient}”.`);

    const shelfLifeDays = item.shelf_life_days ?? null;
    const couriers = shippableCouriers(vendor.couriers, shelfLifeDays);
    // The shelf-life guard, reported where the vendor can act on it. The schema
    // asserts the same thing, but a raised ASSERT would name a field, not a
    // reason — and the reason is the whole point of the rule.
    if (couriers.length === 0) {
      throw conflict(
        `None of your couriers can deliver ${item.name} while it is still good ` +
          `(${shelfLifeDays} hari). Add a faster courier to your shop first.`,
      );
    }

    const saved = wrote(
      await db
        .upsert<ListingRow>(listingId(user, ingredient))
        .content({
          // Both READONLY, both required: the create permission traverses
          // `vendor.owner`, so it has to be here on the first write, and on
          // later writes it is unchanged. See setVendor for why created_at is
          // absent while updated_at — a plain DEFAULT — must be restated.
          vendor: vendorId(user),
          ingredient: item.id,
          region: vendor.region,
          price_idr_per_kg: input.priceIdrPerKg,
          quantity_kg: input.quantityKg,
          couriers,
          status: input.status ?? "active",
          updated_at: new Date(),
        }),
      "You cannot list stock for this shop.",
    );

    return serializeListing({
      ...saved,
      name: item.name,
      shelf_life_days: item.shelf_life_days,
    });
  }, token);
}

export async function deleteListing(
  user: CurrentUser,
  token: string,
  ingredient: string,
): Promise<void> {
  await withDb(async (db) => {
    const [deleted] = await db.query<[unknown[]]>("DELETE $listing RETURN BEFORE", {
      listing: listingId(user, ingredient),
    });
    // A delete of a nonexistent record and a denied delete both come back
    // empty, so this cannot distinguish 404 from 403. It says the safer of the
    // two: telling someone a stranger's listing "does not exist" leaks less
    // than confirming it does.
    if (!deleted?.length) throw notFound("No such stock in your shop.");
  }, token);
}

// ---------------------------------------------------------------------------
// trends
// ---------------------------------------------------------------------------

/**
 * How this shop's region is moving, and where the shop sits in it.
 *
 * Reads the same `surplus` view the cooks' search reads, so the ordering the
 * vendor sees IS the ordering driving recommendations — not a parallel
 * estimate of it. Ranking and shaping live in src/lib/trends.ts.
 */
export async function vendorTrends(user: CurrentUser, token: string): Promise<Trends> {
  const vendor = await getVendor(user, token);
  if (!vendor) throw badRequest("Open your shop first — trends are regional.");

  return withDb(async (db) => {
    const [marketRows, listingRows, elsewhereRows] = await db.query<
      [
        (MarketDbRow & { name: string })[],
        ListingRow[],
        { region: string; ingredient: RecordId; price_idr_per_kg: number }[],
      ]
    >(
      `SELECT ingredient, ingredient.name AS name, ingredient.shelf_life_days AS shelf_life_days,
              price_idr_per_kg, quantity_kg, vendor_count
       FROM surplus WHERE region = $region;

       SELECT ingredient, ingredient.name AS name, ingredient.shelf_life_days AS shelf_life_days,
              price_idr_per_kg, quantity_kg, status, couriers, updated_at
       FROM listing WHERE vendor = $vendor;

       SELECT region, ingredient, price_idr_per_kg FROM surplus WHERE region != $region;`,
      { region: vendor.region, vendor: vendorId(user) },
    );

    const market: MarketRow[] = (marketRows ?? []).map((row) => ({
      ingredient: rid(row.ingredient),
      name: row.name,
      priceIdrPerKg: row.price_idr_per_kg,
      quantityKg: row.quantity_kg,
      vendorCount: row.vendor_count,
      shelfLifeDays: row.shelf_life_days ?? null,
    }));

    const listings: OwnListing[] = (listingRows ?? []).map((row) => ({
      ingredient: rid(row.ingredient),
      priceIdrPerKg: row.price_idr_per_kg,
      quantityKg: row.quantity_kg,
      status: row.status,
    }));

    const elsewhere: ElsewhereRow[] = (elsewhereRows ?? []).map((row) => ({
      region: row.region,
      ingredient: rid(row.ingredient),
      priceIdrPerKg: row.price_idr_per_kg,
    }));

    return buildTrends({ region: vendor.region, market, listings, elsewhere });
  }, token);
}

type MarketDbRow = {
  ingredient: RecordId;
  price_idr_per_kg: number;
  quantity_kg: number;
  vendor_count: number;
  shelf_life_days?: number;
};

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

// Ingredient ids are the LLM-readable slugs (ingredient:CABAI_KERITING), which
// is also exactly the charset a path segment wants.
const ingredientParams = t.Object({
  ingredient: t.String({ pattern: "^[A-Z][A-Z0-9_]{0,63}$" }),
});

const profileBody = t.Object({
  name: t.String({ minLength: 1, maxLength: 80 }),
  region: t.String({ pattern: "^[A-Za-z][A-Za-z_]{1,31}$" }),
  address: t.Optional(t.String({ maxLength: 300 })),
  // GeoJSON order — [longitude, latitude]. Bounded to Indonesia's envelope so a
  // swapped pair (the classic mistake, and one that silently "works") is caught
  // here rather than putting a Jakarta greengrocer in the Indian Ocean.
  location: t.Optional(
    t.Nullable(
      t.Tuple([t.Number({ minimum: 94, maximum: 142 }), t.Number({ minimum: -12, maximum: 7 })]),
    ),
  ),
  couriers: t.Array(
    t.Union([
      t.Literal("AMBIL_SENDIRI"),
      t.Literal("INSTAN"),
      t.Literal("SAMEDAY"),
      t.Literal("JNE_REG"),
      t.Literal("JNT_REG"),
      t.Literal("SICEPAT_REG"),
      t.Literal("KARGO"),
    ]),
    { maxItems: 7 },
  ),
});

const listingBody = t.Object({
  // int, because rupiah has no subunit in practice and a float price would
  // render as 4000.0000000001 somewhere eventually.
  priceIdrPerKg: t.Integer({ minimum: 1, maximum: 100_000_000 }),
  quantityKg: t.Number({ minimum: 0, maximum: 1_000_000 }),
  status: t.Optional(t.Union([t.Literal("active"), t.Literal("paused")])),
});

export const vendorRoutes = new Elysia({ prefix: "/vendor" })
  .get("/me", async ({ cookie }) => {
    const { user, token } = await currentUser(cookie);
    // canOpenShop rather than letting the browser re-derive it from `role`: who
    // may sell is server config, and a client that decided for itself would show
    // the wrong screen on any server configured differently from the one it was
    // written against.
    return { vendor: await getVendor(user, token), role: user.role, canOpenShop: mayOpenShop(user) };
  })
  .put(
    "/me",
    async ({ body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return { vendor: await setVendor(user, token, body) };
    },
    { body: profileBody },
  )
  .get("/listings", async ({ cookie }) => {
    const { user, token } = await currentUser(cookie);
    return { listings: await listListings(user, token) };
  })
  .put(
    "/listings/:ingredient",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return { listing: await putListing(user, token, params.ingredient, body) };
    },
    { params: ingredientParams, body: listingBody },
  )
  .delete(
    "/listings/:ingredient",
    async ({ params, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await deleteListing(user, token, params.ingredient);
      return { ok: true };
    },
    { params: ingredientParams },
  )
  .get("/trends", async ({ cookie }) => {
    const { user, token } = await currentUser(cookie);
    return await vendorTrends(user, token);
  });
