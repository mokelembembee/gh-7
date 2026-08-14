// ---------------------------------------------------------------------------
// The cook's preferences — reading and writing `user.prefs`
// ---------------------------------------------------------------------------
// The schema has described `user.prefs` carefully since before there was
// anything to fill it in with (db/schema.surql), and src/lib/search.ts has
// filtered on it for just as long. This module is the missing middle: until it
// existed nothing in the app could write a preference at all, so every account
// sat permanently on DEFAULT_PREFS and the diet filter had nothing to filter
// with.
//
// Both halves run as the requesting user through withDb, like everything else
// here, and that is what makes them safe rather than merely consistent: the
// `user` table is `FOR update WHERE id = $auth.id` (db/schema.surql), so the
// caller's own token is exactly what makes the write legal — and exactly what
// makes it impossible to write anyone else's.
import { Elysia, t } from "elysia";
import { RecordId } from "surrealdb";
import { DEFAULT_PREFS, DIET_ALLOWS, type Diet, type Prefs } from "@gh7/core/search";
import { currentUser } from "./group-channel";
import { mapDbError, withDb } from "./db";
import { badRequest, forbidden } from "./errors";
import { toolCatalog, validIngredientIds, validToolIds, type CatalogTool } from "./recipes";

type PrefsRow = {
  onboarded_at?: Date;
  skill_level?: number;
  diet?: Diet;
  region?: string;
  avoid?: RecordId[];
  tools?: RecordId[];
};

const rid = (record: RecordId): string => String(record.id);

/** What the client sees: the prefs themselves, plus whether we've ever asked. */
export type PrefsPayload = {
  prefs: Prefs;
  /**
   * Whether this cook has been through onboarding — NOT whether they set
   * anything. The two are different facts and only `prefs.onboarded_at` can
   * tell them apart, because every default is the permissive end: someone who
   * finished onboarding and genuinely eats anything writes back a `prefs`
   * identical to one that was never touched. See db/schema.surql.
   */
  onboarded: boolean;
};

/**
 * The requesting user's preferences, falling back field by field.
 *
 * Partial fallback rather than "no prefs -> DEFAULT_PREFS wholesale": the
 * `prefs` DEFAULT in the schema only applies at create time, so accounts made
 * before that field existed have no prefs at all, and one added later could
 * have some fields and not others. Treating a half-filled prefs as fully
 * default would quietly discard a diet the user did set — which on a vegan
 * account is not a cosmetic bug.
 *
 * Never returns undefined for a field, which `pooledPrefs` (src/lib/cook.ts)
 * depends on: mapping this over a room's joined ids is what satisfies its
 * one-entry-per-member contract.
 */
export async function userPrefs(token: string): Promise<Prefs> {
  return (await getPrefs(token)).prefs;
}

export async function getPrefs(token: string): Promise<PrefsPayload> {
  const row = await withDb(async (db) => {
    const [rows] = await db.query<[{ prefs?: PrefsRow }[]]>("SELECT prefs FROM $auth");
    return rows?.[0]?.prefs;
  }, token);

  return { prefs: toPrefs(row), onboarded: row?.onboarded_at !== undefined };
}

function toPrefs(row: PrefsRow | undefined): Prefs {
  return {
    skillLevel: row?.skill_level ?? DEFAULT_PREFS.skillLevel,
    diet: row?.diet ?? DEFAULT_PREFS.diet,
    region: row?.region,
    avoid: (row?.avoid ?? []).map(rid),
    // NONE stays null ("hasn't told us"), rather than collapsing to []
    // ("owns nothing") — the two mean different things to the filter.
    tools: row?.tools ? row.tools.map(rid) : DEFAULT_PREFS.tools,
  };
}

/**
 * Several cooks' preferences at once, read as the caller.
 *
 * For a room: `pooledPrefs` (src/lib/cook.ts) needs one entry per joined member
 * and this is what supplies them, so it fills in DEFAULT_PREFS for a uid with
 * no row rather than omitting it — a short map would read as a smaller room and
 * quietly re-enable the tool filter.
 *
 * READING OTHER PEOPLE. The `user` table is `FOR select WHERE $auth.id != NONE`
 * and `prefs` carries no field permission of its own, so any signed-in token
 * may read anyone's — the same rule the group invite directory already relies
 * on (findUserByUsername, ./current-user.ts). That is defensible for the two
 * fields this is *for*: a skill level and whether someone owns an oven.
 *
 * It is not how a diet or an allergy reaches a cook, and must not become so.
 * Those are stated per-meal by the member themselves (see MemberConstraints),
 * because a profile is not tonight — and because "the app quietly read four
 * people's dietary restrictions because a fifth pressed a button" is a
 * different thing from "everyone told the room what they can eat".
 */
export async function prefsFor(token: string, uids: string[]): Promise<Map<string, Prefs>> {
  if (uids.length === 0) return new Map();

  const rows = await withDb(async (db) => {
    const [found] = await db.query<[{ id: RecordId; prefs?: PrefsRow }[]]>(
      "SELECT id, prefs FROM user WHERE id IN $ids",
      { ids: uids.map((uid) => new RecordId("user", uid)) },
    );
    return found ?? [];
  }, token);

  const byUid = new Map(rows.map((row) => [rid(row.id), toPrefs(row.prefs)]));
  return new Map(uids.map((uid) => [uid, byUid.get(uid) ?? toPrefs(undefined)]));
}

/**
 * Replace this cook's preferences. Every field, every time — a PUT.
 *
 * Chosen over a patch because both callers are whole forms that have already
 * loaded the current values, and because a partial write cannot express
 * clearing an option<> field: "region omitted" and "region set to nothing"
 * would arrive identically, and one of them is a user unsetting their region.
 *
 * `onboarded_at` is stamped once and never moved. It records when we first
 * asked, which is a fact about our behaviour rather than theirs — so a settings
 * screen editing a diet three months later must not rewrite it, and `?? ` is
 * what makes that true no matter how often this is called.
 */
export async function setPrefs(token: string, input: PrefsInput): Promise<PrefsPayload> {
  // Ids are checked against the catalogs rather than trusted, because they land
  // in `array<record<ingredient>>` / `array<record<tool>>` columns: an id for a
  // row that does not exist is a dangling link the diet filter would then read
  // as "unclassifiable" and — since `reject` fails closed on diet — silently
  // reject every dish containing it.
  const avoid = await validIngredientIds(token, input.avoid);
  if (avoid.length !== new Set(input.avoid).size) {
    throw badRequest("Some of those aren't ingredients I know.");
  }
  const tools = input.tools === null ? null : await validToolIds(token, input.tools);
  if (tools !== null && tools.length !== new Set(input.tools ?? []).size) {
    throw badRequest("Some of those aren't equipment I know.");
  }

  // Shape-normalised like vendor.region is (src/server/vendor.ts), and for the
  // same reason: this is a grouping key against the `surplus` view, so
  // 'Jakarta' and 'JAKARTA' must not become two different markets — one of
  // which has no surplus in it and would silently rank on pantry alone.
  const region = input.region?.trim().toUpperCase() || null;
  if (region !== null && !/^[A-Z][A-Z_]{1,31}$/.test(region)) {
    throw badRequest("That doesn't look like a region.");
  }

  let written: { prefs?: PrefsRow } | undefined;
  try {
    written = await withDb(async (db) => {
      const [rows] = await db.query<[{ prefs?: PrefsRow }[]]>(
        // `?? NONE` on the two option<> fields, and it is load-bearing rather
        // than defensive. A JS `null` binds to SurrealDB **NULL**, which is a
        // distinct third thing from NONE — so `prefs.region = $region` with a
        // null rejects the whole UPDATE against `TYPE option<string>` ("Expected
        // `none | string` but found `NULL`"). That is not an edge case: no
        // region and undeclared tools are the DEFAULT answers, and "Somewhere
        // else" / "Rather not say" in onboarding send exactly this. Without the
        // coalesce, the people with the least to declare are the only ones who
        // cannot save.
        //
        // `??` skips NULL and NONE only, so `[]` survives it — which matters
        // more here than anywhere: `tools: []` ("owns none") must not collapse
        // into NONE ("hasn't said"), since the filter treats them as opposites.
        `UPDATE $auth SET
           prefs.onboarded_at = prefs.onboarded_at ?? time::now(),
           prefs.skill_level  = $skillLevel,
           prefs.diet         = $diet,
           prefs.region       = $region ?? NONE,
           prefs.avoid        = $avoid,
           prefs.tools        = $tools ?? NONE
         RETURN prefs`,
        {
          skillLevel: input.skillLevel,
          diet: input.diet,
          region,
          avoid: avoid.map((id) => new RecordId("ingredient", id)),
          tools: tools?.map((id) => new RecordId("tool", id)) ?? null,
        },
      );
      return rows?.[0];
    }, token);
  } catch (error) {
    // A schema ASSERT saying no is a bad request, not a broken server — and
    // SurrealDB's own wording names the field and the caller's record id, which
    // is neither the user's business nor readable.
    throw mapDbError(error, badRequest("Those preferences don't look right."));
  }

  // A SurrealDB permission denial is a SILENT NO-OP — an empty result with
  // status OK, not a raise (db/schema.surql says so, and says why it matters).
  // Nothing should be able to trip it here, since `FOR update WHERE id =
  // $auth.id` is exactly who we are — but reporting a saved preference that was
  // never saved is the one outcome this endpoint must never have.
  if (!written) throw forbidden("Couldn't save your preferences.");
  return getPrefs(token);
}

/**
 * "Ask me later" — stamp that we asked, change nothing else.
 *
 * Its own endpoint rather than a PUT of the current values, because skipping is
 * not a statement about food and must not be recorded as one. The distinction
 * is invisible in the stored row (both leave the defaults standing) and very
 * visible in what the code means.
 *
 * Skipping is allowed at all because the cook-time reconfirm is the real gate:
 * onboarding is a convenience that pre-fills it, so a wall here would buy
 * safety we already have and cost a first-run that nobody can get past.
 */
export async function skipOnboarding(token: string): Promise<PrefsPayload> {
  const written = await withDb(async (db) => {
    const [rows] = await db.query<[{ prefs?: PrefsRow }[]]>(
      "UPDATE $auth SET prefs.onboarded_at = prefs.onboarded_at ?? time::now() RETURN prefs",
    );
    return rows?.[0];
  }, token);
  if (!written) throw forbidden("Couldn't save that.");
  return getPrefs(token);
}

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

export type PrefsInput = {
  skillLevel: number;
  diet: Diet;
  region: string | null;
  avoid: string[];
  tools: string[] | null;
};

// Derived from DIET_ALLOWS rather than written out, so the validator cannot
// drift from the thing that defines what a diet permits. db/schema.surql holds
// the same list a third time (`ASSERT $value IN [...]`) and is the backstop —
// same arrangement as COURIERS and the `couriers` assert.
const dietLiterals = Object.keys(DIET_ALLOWS).map((diet) => t.Literal(diet));

const prefsBody = t.Object({
  skillLevel: t.Integer({ minimum: 1, maximum: 5 }),
  diet: t.Union(dietLiterals),
  region: t.Nullable(t.String({ maxLength: 32 })),
  avoid: t.Array(t.String({ maxLength: 64 }), { maxItems: 40 }),
  // Nullable, and it is the whole reason this endpoint can't be a patch: null
  // is "haven't said" and [] is "own none of them", and the filter treats them
  // as opposites (see Prefs.tools).
  tools: t.Nullable(t.Array(t.String({ maxLength: 64 }), { maxItems: 20 })),
});

export const prefsRoutes = new Elysia({ prefix: "/me" })
  // The tool catalog rides along because it is the vocabulary of `prefs.tools`
  // — five rows, the same for everyone, and useless to a client that isn't
  // about to render this form. The ingredient catalog does NOT: it is 84 rows
  // that the cook picker already fetches and caches at /api/cook/ingredients.
  .get("/prefs", async ({ cookie }) => {
    const { token } = await currentUser(cookie);
    const [payload, tools] = await Promise.all([getPrefs(token), toolCatalog(token)]);
    return { ...payload, tools } satisfies PrefsPayload & { tools: CatalogTool[] };
  })
  .put(
    "/prefs",
    async ({ body, cookie }) => {
      const { token } = await currentUser(cookie);
      return setPrefs(token, body);
    },
    { body: prefsBody },
  )
  .post("/prefs/skip", async ({ cookie }) => {
    const { token } = await currentUser(cookie);
    return skipOnboarding(token);
  });
