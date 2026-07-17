// What a cook has in their kitchen.
//
// ---------------------------------------------------------------------------
// NOT THE SAME PANTRY AS THE ONE IN A COOKING SESSION
// ---------------------------------------------------------------------------
// `CookSession.pantry` (src/lib/cook.ts) is a room's pooled fridge, held in
// Stream, keyed by uid, and thrown away with the session. This is a durable
// fact about one person, held in SurrealDB, and nobody else can read it.
//
// They are deliberately not wired together yet. What you tell a room on Saturday
// ("I've got carrots") is a claim about tonight, made to five people who can see
// your fridge; what is in here is what you own. Making the room read this one
// would mean the driver's token reading four other people's kitchens — which the
// field permission forbids, and which docs on CookSession.constraints already
// explain is why that data lives in the room instead. Pre-filling the room's
// picker FROM here is the obvious next step and needs no permission change,
// because it is the member's own token doing the reading.
import { Elysia, t } from "elysia";
import { RecordId } from "surrealdb";
import { currentUser } from "./group-channel";
import { withDb } from "./db";
import { badRequest } from "./errors";
import type { CurrentUser } from "./current-user";

/** One thing in the kitchen, hydrated enough to render. */
export type PantryItem = {
  ingredient: string;
  /**
   * English, out of `name_en` — the app's display language. The Indonesian
   * `name` stays in the database as the row's key and the recipe matcher's
   * input (db/schema.surql), and is never what a screen shows.
   */
  name: string;
  category: string;
  categoryLabel: string;
  /** Photo under public/, or null — not every ingredient has one. */
  image: string | null;
  /** Null where FoodKeeper has no numeric fridge life — unknown, not fresh. */
  shelfLifeDays: number | null;
};

type PantryRow = {
  id: RecordId;
  name: string;
  category: string;
  category_label: string;
  image?: string;
  shelf_life_days?: number;
};

const rid = (record: RecordId): string => String(record.id);

/**
 * This cook's kitchen.
 *
 * Reads through `$auth.id` rather than taking a uid, because the field is
 * `FOR select WHERE id = $auth.id` and there is no other answer this query could
 * return. Asking for someone else's would come back empty rather than refused —
 * so the endpoint simply cannot express the question.
 */
export async function getPantry(token: string): Promise<PantryItem[]> {
  return withDb(async (db) => {
    // name_en AS name: English is the display language, Indonesian is the key
    // language. Aliased at the projection rather than renamed downstream so the
    // whole app keeps one `name` field and no screen has to choose. Sorted by
    // the English too — ordering by a name nobody sees reads as unsorted.
    const [rows] = await db.query<[PantryRow[]]>(
      `SELECT id, name_en AS name, category, category_label_en AS category_label,
              image, shelf_life_days
       FROM (SELECT VALUE pantry FROM $auth.id)[0] ?? []
       ORDER BY name_en`,
    );
    return (rows ?? []).map((row) => ({
      ingredient: rid(row.id),
      name: row.name,
      category: row.category,
      categoryLabel: row.category_label,
      image: row.image ?? null,
      shelfLifeDays: row.shelf_life_days ?? null,
    }));
  }, token);
}

/**
 * Replace the kitchen with this list.
 *
 * PUT, not PATCH: the client always holds the whole list (it is a screen full of
 * checkboxes), and a merge would make "I ran out of carrots" unexpressible
 * without a second verb. De-duplicated because the same ingredient twice is not
 * a bigger pile — there are no quantities here, and that is on purpose: nobody
 * weighs what is left in their fridge, and a number this app cannot keep honest
 * is worse than no number.
 */
export async function setPantry(
  user: CurrentUser,
  token: string,
  ingredients: string[],
): Promise<PantryItem[]> {
  const unique = [...new Set(ingredients)];

  return withDb(async (db) => {
    // Ingredient ids are typed `record<ingredient>`, so a bad one is refused by
    // the schema — but as a type error naming a field, which tells the cook
    // nothing. Check first and name the id.
    const ids = unique.map((id) => new RecordId("ingredient", id));
    const [found] = await db.query<[{ id: RecordId }[]]>(
      "SELECT id FROM ingredient WHERE id IN $ids",
      { ids },
    );
    const known = new Set((found ?? []).map((row) => rid(row.id)));
    const missing = unique.filter((id) => !known.has(id));
    if (missing.length > 0) throw badRequest(`No ingredient called ${missing.join(", ")}.`);

    // merge(), not content(): a CONTENT replace on `user` would drop username,
    // password and google_sub — and `password` is `FOR select NONE`, so we could
    // not restate it even if we wanted to. Narrow claim, narrow write.
    //
    // Not routed through `wrote()` like the vendor writes are: the table's
    // `FOR update WHERE id = $auth.id` cannot deny this one, because the record
    // IS $auth.id. There is no forbidden case to catch.
    await db.update(new RecordId("user", user.uid)).merge({ pantry: ids });
    return getPantry(token);
  }, token);
}

/**
 * Put what someone just bought into their kitchen.
 *
 * ADDS, never removes, and never re-derives. The pantry is the cook's own list;
 * we help by putting the shopping away, and taking things out is their business.
 * That also means withdrawing a purchase leaves the ingredient here, which is
 * the right way round: an app that reaches into your kitchen and removes the
 * cabbage because a sale fell through is wrong about your kitchen.
 *
 * Called after the purchase lands, and deliberately NOT awaited into the buy's
 * failure path — see the call site in ./market.ts.
 */
export async function addToPantry(
  user: CurrentUser,
  token: string,
  ingredients: string[],
): Promise<void> {
  await withDb(async (db) => {
    // `array::union` de-duplicates and is evaluated by the database, so this is
    // one statement with no read-modify-write race against a second tab.
    await db.query(
      "UPDATE $user SET pantry = array::union(pantry ?? [], $add)",
      {
        user: new RecordId("user", user.uid),
        add: ingredients.map((id) => new RecordId("ingredient", id)),
      },
    );
  }, token);
}

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

export const pantryRoutes = new Elysia({ prefix: "/me" })
  .get("/pantry", async ({ cookie }) => {
    const { token } = await currentUser(cookie);
    return { pantry: await getPantry(token) };
  })
  .put(
    "/pantry",
    async ({ body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return { pantry: await setPantry(user, token, body.ingredients) };
    },
    {
      body: t.Object({
        // No cap to speak of: the catalog is 84 rows and a kitchen may hold all
        // of them. Contrast the cook picker's 15, which bounds what one person
        // types into a shared room, not what they own.
        ingredients: t.Array(t.String({ pattern: "^[A-Z][A-Z0-9_]{0,63}$" }), { maxItems: 200 }),
      }),
    },
  );
