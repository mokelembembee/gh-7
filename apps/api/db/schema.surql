-- SurrealDB schema — applied with `bun run db:migrate` (scripts/migrate.ts).
--
-- Everything auth-related is built on SurrealDB's native DEFINE ACCESS
-- mechanics: the application runtime never holds root/admin/service
-- credentials. Every API request talks to the database either anonymously
-- (signup/signin, gated by the access method below) or authenticated as the
-- end user's own record via a record-access token.

-- ---------------------------------------------------------------------------
-- user table
-- ---------------------------------------------------------------------------
-- Any signed-in user may read the user directory (needed to invite people to
-- groups by username); sensitive fields are locked down per-field below.
DEFINE TABLE OVERWRITE user SCHEMAFULL
    PERMISSIONS
        FOR select WHERE $auth.id != NONE
        FOR update WHERE id = $auth.id
        FOR create, delete NONE;

-- A user is either a password user (username + password set) or a Google user
-- (google_sub set). Accounts are intentionally NOT auto-linked by email:
-- password-account emails are unverified, so linking them to a Google identity
-- would let an attacker take over an account by pre-registering someone
-- else's address.
DEFINE FIELD OVERWRITE username ON user TYPE option<string>
    ASSERT $value == NONE OR string::matches($value, '^[a-z0-9_]{3,32}$');
DEFINE FIELD OVERWRITE password ON user TYPE option<string>
    PERMISSIONS FOR select NONE;
DEFINE FIELD OVERWRITE google_sub ON user TYPE option<string>
    PERMISSIONS
        FOR select WHERE id = $auth.id
        FOR update NONE;
DEFINE FIELD OVERWRITE email ON user TYPE option<string>
    PERMISSIONS FOR select WHERE id = $auth.id;
DEFINE FIELD OVERWRITE name ON user TYPE option<string>;

-- Profile picture URL, captured from Google's `picture` claim at first login.
-- Readable by any signed-in user (like `name`, and unlike `email`): group
-- members see each other's avatars. Password accounts have none and fall back
-- to initials in the UI.
DEFINE FIELD OVERWRITE image ON user TYPE option<string>;

-- RBAC: two roles for now, no privileges attached to them yet. Field update is
-- NONE so a user cannot escalate their own role through the
-- update-own-record table permission.
DEFINE FIELD OVERWRITE role ON user TYPE string DEFAULT 'client'
    ASSERT $value IN ['client', 'tenant']
    PERMISSIONS FOR update NONE;

DEFINE FIELD OVERWRITE created_at ON user TYPE datetime DEFAULT time::now() READONLY;

-- Cooking preferences — the highest-weighted input to recipe search, and the
-- only one that is a hard filter rather than a ranking signal: a dish the cook
-- cannot make, or will not eat, is not a worse result, it is a wrong one.
--
-- Updatable by the owner via the table's `FOR update WHERE id = $auth.id`.
-- NOTE: DEFAULT applies at create time, so users who signed up before this
-- field existed have no `prefs` until they write one. Readers must therefore
-- treat a missing prefs as the defaults below rather than assume it is set —
-- see DEFAULT_PREFS in src/lib/search.ts.
DEFINE FIELD OVERWRITE prefs ON user TYPE object DEFAULT {};
-- When this user was walked through onboarding, or NONE if they never have been.
--
-- This field exists because NOTHING BELOW CAN ANSWER "have we asked?". Every
-- default here is the permissive end (see the note on skill_level), so a cook
-- who went through onboarding and genuinely eats anything, has no allergies and
-- calls themselves an expert writes back a `prefs` byte-identical to one that
-- was never touched. "We asked and they said no constraints" and "we never
-- asked" are different facts, and only one of them should stop us asking again.
--
-- Set on skip as well as on finish: skipping is an answer to being asked, and
-- an onboarding that reappears every load until it is filled in is a wall, not
-- an invitation. The cook-time reconfirm (src/server/cook.ts) is what catches
-- the skipper — in context, at the one moment the answer actually decides
-- something.
DEFINE FIELD OVERWRITE prefs.onboarded_at ON user TYPE option<datetime>;
-- The highest technique difficulty this cook is up for (1 Pemula .. 5 Ahli).
-- Defaults to 5 rather than 1 deliberately: a new user has told us nothing,
-- and silently hiding most of the catalog from them is worse than offering a
-- dish they might find hard.
DEFINE FIELD OVERWRITE prefs.skill_level ON user TYPE int DEFAULT 5
    ASSERT $value >= 1 AND $value <= 5;
DEFINE FIELD OVERWRITE prefs.diet ON user TYPE string DEFAULT 'bebas'
    ASSERT $value IN ['bebas', 'vegetarian', 'vegan', 'pescatarian'];
-- Which region's surplus to weigh. NONE = no regional signal, rank on pantry.
--
-- Shape-asserted like vendor.region, and for the same reason: it is a grouping
-- key against the `surplus` view, so 'Jakarta' and 'JAKARTA' must not be able
-- to name two different markets — one of which has no surplus in it at all and
-- would silently drop this cook back to ranking on their pantry alone. Shape
-- only, not an enum of the regions that exist: those are operational, and
-- listing them here would need a migration to open a third market.
DEFINE FIELD OVERWRITE prefs.region ON user TYPE option<string>
    ASSERT $value == NONE OR string::matches($value, '^[A-Z][A-Z_]{1,31}$');
-- Allergies and hard dislikes: excluded like diet, not merely down-ranked.
DEFINE FIELD OVERWRITE prefs.avoid ON user TYPE array<record<ingredient>> DEFAULT [];
-- Gating equipment the cook actually owns. A recipe needing a tool not in here
-- is filtered out — that is the whole reason the tool list is short.
--
-- option<> with NO default, because NONE and [] must stay distinguishable:
-- NONE = "hasn't told us" and the filter is skipped; [] = "owns none of them"
-- and every steamed or oven dish is correctly excluded. Defaulting to []
-- would make silence mean "owns nothing".
DEFINE FIELD OVERWRITE prefs.tools ON user TYPE option<array<record<tool>>>;

-- What this cook has in their kitchen. NOT a preference, which is why it hangs
-- here rather than under `prefs`: a preference is a standing answer about who
-- you are, and this is a fact about today that changes when you shop or cook.
--
-- PRIVATE, like `email` and unlike `name`. The user table is readable by any
-- signed-in user (the group-invite directory needs that), so without this field
-- permission every account could read every other account's kitchen. Nothing
-- needs that: the cook session pools fridges per-room, in Stream, from what each
-- member says in the room (see CookSession.pantry in src/lib/cook.ts) — which is
-- deliberately not this field, because what you told a room on Saturday is not
-- the same claim as what you own.
--
-- Owner-writable via the table's `FOR update WHERE id = $auth.id`.
DEFINE FIELD OVERWRITE pantry ON user TYPE array<record<ingredient>> DEFAULT []
    PERMISSIONS FOR select WHERE id = $auth.id;

-- Backfill, because DEFAULT IS NOT A MIGRATION.
--
-- DEFAULT fills a field when a record is CREATED. It does nothing for records
-- that already exist, so every user who predates a field added above still has
-- it as NONE — and since these are not option<>, those rows can no longer be
-- WRITTEN AT ALL: any `UPSERT ... MERGE` re-validates the whole record and
-- fails coercion on a field it never touched. 103 of the 111 users here were in
-- that state, and it is what `bun run db:seed` died on, on the demo tenants,
-- complaining about a field the seed does not set.
--
-- `?? ` and not a bare assignment: a plain `SET prefs = {}` would erase the real
-- preferences of every user who has some. Each clause fills only what is
-- missing, so this is safe to run against live data — which it must be, since
-- db:migrate runs it on every deploy.
--
-- The literals repeat the DEFAULTs above and MUST be kept in step with them.
-- SurrealDB has no "re-apply defaults", and setting `prefs = {}` does not
-- cascade to the nested fields — prefs.avoid comes back NONE and fails on its
-- own. Hence one statement, naming each one.
--
-- Idempotent: matches nothing once it has run.
UPDATE user SET
    prefs = prefs ?? {},
    prefs.skill_level = prefs.skill_level ?? 5,
    prefs.diet = prefs.diet ?? 'bebas',
    prefs.avoid = prefs.avoid ?? [],
    pantry = pantry ?? []
WHERE prefs = NONE
   OR prefs.skill_level = NONE
   OR prefs.diet = NONE
   OR prefs.avoid = NONE
   OR pantry = NONE;

DEFINE INDEX OVERWRITE user_username ON user FIELDS username UNIQUE;
DEFINE INDEX OVERWRITE user_google_sub ON user FIELDS google_sub UNIQUE;

-- ---------------------------------------------------------------------------
-- reference data: ingredient / technique / recipe
-- ---------------------------------------------------------------------------
-- Seeded by `bun run db:seed` from db/data/*.json (see docs/data.md), which
-- like db:migrate is deploy tooling and the only thing holding root
-- credentials. At runtime these tables are READ-ONLY: create/update/delete are
-- NONE for everyone, so no user token can mutate reference data. Reads require
-- a signed-in user, matching the `user` table above — if the landing page ever
-- needs to show recipes to logged-out visitors, relax `FOR select` to FULL.

-- ---------------------------------------------------------------------------
-- ingredient
-- ---------------------------------------------------------------------------
-- id is the LLM-readable slug: ingredient:KUBIS, ingredient:CABAI_KERITING.
-- Nutrition comes from USDA SR Legacy, storage from FSIS FoodKeeper; either
-- may be NONE where the source has no Indonesian equivalent (serai, lengkuas,
-- kangkung...), in which case `note` says why.
DEFINE TABLE OVERWRITE ingredient SCHEMAFULL
    PERMISSIONS
        FOR select WHERE $auth.id != NONE
        FOR create, update, delete NONE;

-- `name` is Indonesian and stays that way: the id is derived from it
-- (scraper/slug.ts) and the Cookpad matcher reads Indonesian recipe lines
-- against it, so renaming these rows would rekey this table and break recipe
-- matching in one move. `name_en` is what the app shows — the UI is English —
-- and the Indonesian name is folded into `aliases` by the build so search still
-- answers "wortel". Two languages, two jobs: keys and matching in Indonesian,
-- display in English.
DEFINE FIELD OVERWRITE name ON ingredient TYPE string;
DEFINE FIELD OVERWRITE name_en ON ingredient TYPE string;
DEFINE FIELD OVERWRITE aliases ON ingredient TYPE array<string> DEFAULT [];
DEFINE FIELD OVERWRITE category ON ingredient TYPE string
    ASSERT $value IN ['SAYURAN', 'BUAH', 'PROTEIN_HEWANI', 'PROTEIN_NABATI',
                      'PRODUK_SUSU', 'BUMBU_REMPAH', 'BAHAN_POKOK'];
DEFINE FIELD OVERWRITE category_label ON ingredient TYPE string;
DEFINE FIELD OVERWRITE category_label_en ON ingredient TYPE string;

-- The ingredient's photo, under public/ (scraper/images.ts). NONE is a
-- supported state — not every ingredient has a picture worth shipping — so the
-- UI must carry a fallback rather than assume a src.
DEFINE FIELD OVERWRITE image ON ingredient TYPE option<string>;
-- Who took it and under what licence. Most are CC-BY-SA, where showing the
-- photo without the credit is a licence breach, so this rides with the row
-- rather than living in a file someone has to remember to read.
DEFINE FIELD OVERWRITE image_credit ON ingredient TYPE option<object>;
DEFINE FIELD OVERWRITE image_credit.artist ON ingredient TYPE string;
DEFINE FIELD OVERWRITE image_credit.license ON ingredient TYPE string;
DEFINE FIELD OVERWRITE image_credit.license_url ON ingredient TYPE option<string>;
DEFINE FIELD OVERWRITE image_credit.source ON ingredient TYPE string;

-- What the ingredient is derived from, for diet filtering. Deliberately NOT
-- derived from `category`, which is about where it sits in a kitchen, not what
-- it came from: SANTAN is filed under PRODUK_SUSU but is coconut, SAUS_TIRAM
-- is under BUMBU_REMPAH but is oyster, MIE_TELUR hides egg in BAHAN_POKOK.
-- A category-derived rule would ban coconut milk for vegans and wave oyster
-- sauce through. Hand-classified in scraper/catalog.ts, with no default.
DEFINE FIELD OVERWRITE diet ON ingredient TYPE string
    ASSERT $value IN ['nabati', 'telur', 'susu', 'ikan', 'daging'];
DEFINE INDEX OVERWRITE ingredient_diet ON ingredient FIELDS diet;
-- Explains an absent nutrition/storage panel, or flags an approximate mapping
-- (kemangi -> basil, tempe -> frozen tempeh only).
DEFINE FIELD OVERWRITE note ON ingredient TYPE option<string>;

-- Nutrition per 100 g. Typed per nutrient rather than a FLEXIBLE blob so the
-- app can sort/filter on them. Each is option<> — SR Legacy does not carry
-- every nutrient for every food.
DEFINE FIELD OVERWRITE nutrition ON ingredient TYPE option<object>;
DEFINE FIELD OVERWRITE nutrition.basis ON ingredient TYPE string DEFAULT 'per 100 g';
DEFINE FIELD OVERWRITE nutrition.energy_kcal ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.protein_g ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.fat_g ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.saturated_fat_g ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.carbohydrate_g ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.fiber_g ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.sugar_g ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.sodium_mg ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.calcium_mg ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.iron_mg ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.potassium_mg ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.vitamin_a_rae_ug ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.vitamin_c_mg ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.cholesterol_mg ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE nutrition.source ON ingredient TYPE object;
DEFINE FIELD OVERWRITE nutrition.source.dataset ON ingredient TYPE string;
DEFINE FIELD OVERWRITE nutrition.source.fdc_id ON ingredient TYPE number;
DEFINE FIELD OVERWRITE nutrition.source.description_en ON ingredient TYPE string;

-- Storage life. `slots` is an array (not a keyed object) so it stays typeable
-- under SCHEMAFULL and iterable in the UI. FoodKeeper measures products
-- differently per slot — from purchase, after opening, after thawing — and an
-- expiry tracker must not conflate them.
DEFINE FIELD OVERWRITE storage ON ingredient TYPE option<object>;
DEFINE FIELD OVERWRITE storage.slots ON ingredient TYPE array<object> DEFAULT [];
DEFINE FIELD OVERWRITE storage.slots[*].key ON ingredient TYPE string;
DEFINE FIELD OVERWRITE storage.slots[*].label ON ingredient TYPE string;
-- Indonesian rendering, e.g. "1-2 minggu" or "Tidak disarankan".
DEFINE FIELD OVERWRITE storage.slots[*].text ON ingredient TYPE string;
DEFINE FIELD OVERWRITE storage.slots[*].metric ON ingredient TYPE string;
DEFINE FIELD OVERWRITE storage.slots[*].min ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE storage.slots[*].max ON ingredient TYPE option<number>;
-- NONE for non-numeric metrics (Indefinitely / Not Recommended / When Ripe /
-- Package use-by date) — the rule lives in `text` instead.
DEFINE FIELD OVERWRITE storage.slots[*].min_days ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE storage.slots[*].max_days ON ingredient TYPE option<number>;
DEFINE FIELD OVERWRITE storage.slots[*].tips_en ON ingredient TYPE option<string>;
DEFINE FIELD OVERWRITE storage.source ON ingredient TYPE object;
DEFINE FIELD OVERWRITE storage.source.dataset ON ingredient TYPE string;
DEFINE FIELD OVERWRITE storage.source.product_id ON ingredient TYPE number;
DEFINE FIELD OVERWRITE storage.source.name_en ON ingredient TYPE string;
DEFINE FIELD OVERWRITE storage.source.category_en ON ingredient TYPE string;

-- Fridge life in days, flattened out of `storage.slots` at seed time by
-- fridgeDays() (scripts/scraper/shelf-life.ts).
--
-- This lives on the ingredient because that is whose property it is: FoodKeeper
-- describes cabbage, not this vendor's cabbage. Two consumers need it as a
-- scalar — the surplus ranking (most perishable first) and the expedition guard
-- (`listing.couriers`) — and neither should re-derive it from the slots blob.
--
-- It used to be denormalised onto `surplus` instead. That stopped being safe
-- when surplus became a view over `listing`: carrying it per-listing would let
-- two vendors disagree about the same ingredient, and since the view is grouped,
-- disagreement means TWO rows for one (region, ingredient). urgencyWeights
-- (src/lib/search.ts) keys a Map by ingredient, so the duplicate would overwrite
-- while still inflating the divisor — every weight in the region silently wrong.
-- Hanging it here makes that unrepresentable rather than merely unlikely.
--
-- NONE is a real answer (see storage.slots[*].text): several ingredients have no
-- numeric fridge life at all. Consumers must decide what unknown means for them.
DEFINE FIELD OVERWRITE shelf_life_days ON ingredient TYPE option<number>
    ASSERT $value == NONE OR $value > 0;

DEFINE INDEX OVERWRITE ingredient_category ON ingredient FIELDS category;
DEFINE INDEX OVERWRITE ingredient_aliases ON ingredient FIELDS aliases;

-- ---------------------------------------------------------------------------
-- skill / tool
-- ---------------------------------------------------------------------------
-- These were one `technique` table split by a `kind` field. They are separate
-- entities now because they answer different questions and are constrained
-- differently: a skill is graded 1-5 and matched against the cook, a tool is
-- owned or not and gates the recipe outright. Merging them forced every field
-- to be option<> plus a cross-field assert to re-impose the distinction.
REMOVE TABLE IF EXISTS technique;

-- ---------------------------------------------------------------------------
-- tool
-- ---------------------------------------------------------------------------
-- ONLY equipment a recipe is genuinely blocked without: oven, panci presto,
-- panggangan, kukusan, blender. The bar is "a typical Indonesian home kitchen
-- would not have this, and there is no workable substitute" — which excludes
-- wajan, panci, pisau, talenan, cobek and everything else in daily use.
-- Listing those buried the one fact that matters ("this needs an oven") under
-- things nobody needs telling. Most recipes require NO tool; empty is normal.
DEFINE TABLE OVERWRITE tool SCHEMAFULL
    PERMISSIONS
        FOR select WHERE $auth.id != NONE
        FOR create, update, delete NONE;

DEFINE FIELD OVERWRITE name ON tool TYPE string;
DEFINE FIELD OVERWRITE description ON tool TYPE string;
DEFINE FIELD OVERWRITE aliases ON tool TYPE array<string> DEFAULT [];
-- Why owning this is a real constraint. Required, because it is the bar for
-- being in this table at all — writing it down is what stops the list creeping
-- back toward "you will need a knife".
DEFINE FIELD OVERWRITE why_required ON tool TYPE string;

-- ---------------------------------------------------------------------------
-- skill
-- ---------------------------------------------------------------------------
-- skill:MENUMIS, skill:MERENDANG.
DEFINE TABLE OVERWRITE skill SCHEMAFULL
    PERMISSIONS
        FOR select WHERE $auth.id != NONE
        FOR create, update, delete NONE;

DEFINE FIELD OVERWRITE name ON skill TYPE string;
DEFINE FIELD OVERWRITE description ON skill TYPE string;
DEFINE FIELD OVERWRITE aliases ON skill TYPE array<string> DEFAULT [];
-- 1 (Pemula) .. 5 (Ahli): how likely a first-timer is to get an acceptable
-- result unaided. Mandatory, and plain `int` rather than option<int> — that is
-- the point of splitting the tables. SurrealDB skips ASSERT entirely on an
-- absent option<> field, so the merged table could not enforce this without
-- hanging a cross-field check off `kind`.
DEFINE FIELD OVERWRITE difficulty ON skill TYPE int
    ASSERT $value >= 1 AND $value <= 5;
DEFINE FIELD OVERWRITE difficulty_label ON skill TYPE string;
-- Gating tools the technique cannot be done without. Usually empty.
DEFINE FIELD OVERWRITE required_tools ON skill TYPE array<record<tool>> DEFAULT [];

DEFINE INDEX OVERWRITE skill_difficulty ON skill FIELDS difficulty;

-- ---------------------------------------------------------------------------
-- recipe
-- ---------------------------------------------------------------------------
-- `origin` distinguishes the two kinds of recipe this app holds:
--   'cookpad_index' — indexed from Cookpad, `steps` included (docs/data.md).
--                     `url` and `author` are what make holding the method
--                     legitimate, so both are shown wherever it is. `skills`
--                     are inferred from the title and `tools` from those
--                     skills.
--   'user'          — written in-app. Carries its own steps, and would declare
--                     its own skills/tools rather than inferring them.
DEFINE TABLE OVERWRITE recipe SCHEMAFULL
    PERMISSIONS
        FOR select WHERE $auth.id != NONE
        FOR create, update, delete NONE;

DEFINE FIELD OVERWRITE title ON recipe TYPE string;
DEFINE FIELD OVERWRITE origin ON recipe TYPE string
    ASSERT $value IN ['cookpad_index', 'user'];
-- Required for indexed recipes: without it the record is unattributable and
-- the reader has no way to reach the actual method.
DEFINE FIELD OVERWRITE url ON recipe TYPE option<string>
    ASSERT origin != 'cookpad_index' OR $value != NONE;
DEFINE FIELD OVERWRITE author ON recipe TYPE option<object>;
DEFINE FIELD OVERWRITE author.name ON recipe TYPE string;
DEFINE FIELD OVERWRITE author.url ON recipe TYPE option<string>;
DEFINE FIELD OVERWRITE image ON recipe TYPE option<string>;
DEFINE FIELD OVERWRITE servings ON recipe TYPE option<string>;
DEFINE FIELD OVERWRITE published ON recipe TYPE option<datetime>;

-- The method, in order, as the author wrote it. Empty when the source page had
-- no readable method — an ordinary outcome, not a failure.
--
-- The one field on this table that is a copy rather than a fact derived from
-- someone's recipe. Read `author` and `url` alongside it and show them with it.
DEFINE FIELD OVERWRITE steps ON recipe TYPE array<string> DEFAULT [];

DEFINE FIELD OVERWRITE ingredients ON recipe TYPE array<record<ingredient>> DEFAULT [];

-- How many people it feeds AS WRITTEN, read out of the author's `servings`
-- text by parseServings (src/lib/quantity.ts). The divisor for scaling
-- `amounts` to the number of people actually eating.
--
-- NONE when the text says nothing usable, and that is most of the point: only
-- portion words count. "6 porsi" and "4 orang" are people; "35 pcs" is a count
-- of otak-otak and "1 piring" is a plate. Reading a batch count as a headcount
-- would scale a tray of 35 fritters by five. NONE means DO NOT SCALE — show
-- the amounts as the author wrote them.
DEFINE FIELD OVERWRITE base_servings ON recipe TYPE option<int>
    ASSERT $value == NONE OR $value > 0;

-- How much of each ingredient, so a dish can be scaled to the room.
--
-- Numbers, not prose: "2 butir telur" is kept as {qty: 2, unit: 'butir'} and
-- the line's wording, its qualifiers ("cincang halus") and its order are
-- dropped. That is what lets them scale to a headcount, and what keeps them a
-- fact *about* a recipe — where `steps` above is the recipe, and is held on
-- the terms docs/data.md sets out.
--
-- Parallel to `ingredients` rather than folded into it, because that field is
-- an array<record> carrying the `recipe_ingredients` index that every "what
-- can I cook?" query runs through (CONTAINSANY). Turning it into objects would
-- cost the index and break matchRecipes in src/server/recipes.ts.
DEFINE FIELD OVERWRITE amounts ON recipe TYPE array<object> DEFAULT [];
DEFINE FIELD OVERWRITE amounts[*].ingredient ON recipe TYPE record<ingredient>;
-- Lower bound, or the only value. NONE for "secukupnya" and for lines that
-- state no amount at all ("Garam" on its own line).
DEFINE FIELD OVERWRITE amounts[*].qty ON recipe TYPE option<number>;
-- Upper bound of a range ("1-2 sdm minyak"), else NONE.
DEFINE FIELD OVERWRITE amounts[*].qty_max ON recipe TYPE option<number>;
-- Normalised: btr -> butir, lbr -> lembar, bh/pcs -> buah. NONE for a bare
-- count ("2 telur"). Not a fixed list — Indonesian recipes count in siung,
-- papan, bonggol and genggam, and a schema ASSERT would reject the next one.
DEFINE FIELD OVERWRITE amounts[*].unit ON recipe TYPE option<string>;
-- "secukupnya" — to taste. Distinct from an unreadable amount and never
-- scaled: salt to taste is correct at any headcount, and "5x secukupnya" is
-- nonsense printed with confidence.
DEFINE FIELD OVERWRITE amounts[*].to_taste ON recipe TYPE bool DEFAULT false;

DEFINE FIELD OVERWRITE skills ON recipe TYPE array<record<skill>> DEFAULT [];
-- Gating equipment only, so this is empty for most recipes — which is the
-- useful signal: a non-empty list means "you cannot make this without X".
DEFINE FIELD OVERWRITE tools ON recipe TYPE array<record<tool>> DEFAULT [];

-- A recipe is as hard as its hardest technique. NONE means no skill could be
-- derived from the title — unknown, which is NOT the same as easy, so the UI
-- must not render a missing difficulty as "Pemula".
DEFINE FIELD OVERWRITE difficulty ON recipe TYPE option<int>
    ASSERT $value == NONE OR ($value >= 1 AND $value <= 5);
DEFINE FIELD OVERWRITE difficulty_label ON recipe TYPE option<string>;

-- Ingredient lines in the original vs how many resolved to `ingredients`.
-- Lets the UI say "cocok 5 dari 8 bahan" without holding the source text.
DEFINE FIELD OVERWRITE ingredient_count ON recipe TYPE number DEFAULT 0;
DEFINE FIELD OVERWRITE matched_count ON recipe TYPE number DEFAULT 0;

-- The core query is "what can I cook from what's in my fridge?", i.e.
-- `WHERE ingredients CONTAINSANY $have` — index it.
DEFINE INDEX OVERWRITE recipe_ingredients ON recipe FIELDS ingredients;
DEFINE INDEX OVERWRITE recipe_origin ON recipe FIELDS origin;
DEFINE INDEX OVERWRITE recipe_difficulty ON recipe FIELDS difficulty;

-- ---------------------------------------------------------------------------
-- recipe_set
-- ---------------------------------------------------------------------------
-- A curated series of dishes to collect. Reference data, hand-written in
-- scripts/scraper/sets.ts and seeded like `skill` and `tool`.
--
-- A LABEL, NOT A RULE. Nothing in a cook reads this table: `matchRecipes` does
-- not join it, the ranker never sees it, and a dish in a set is no likelier to
-- be picked. It exists so the shelf can say "4 of 6" — which is a reason to
-- cook again, not a constraint on what. If this ever filters what may be
-- cooked, a room's shopping list starts being decided by curation instead of
-- by their fridge; docs/data.md has the number that costs.
--
-- Named `recipe_set` rather than `set`: SET is SurrealQL syntax (UPDATE ... SET)
-- and a table by that name is a trap laid for whoever writes the next query.
DEFINE TABLE OVERWRITE recipe_set SCHEMAFULL
    PERMISSIONS
        FOR select WHERE $auth.id != NONE
        FOR create, update, delete NONE;

DEFINE FIELD OVERWRITE label ON recipe_set TYPE string;
DEFINE FIELD OVERWRITE blurb ON recipe_set TYPE string;
-- 5-7 members. Record links, so a recipe this points at is guaranteed to exist:
-- the seed pins every set member in regardless of --recipes N, because a set
-- missing two of its six is not a smaller collection, it is a broken one.
DEFINE FIELD OVERWRITE recipes ON recipe_set TYPE array<record<recipe>>
    ASSERT array::len($value) > 0;
-- Display order. The shelf shows sets in a fixed order rather than by id, so
-- the first thing a new cook sees is chosen rather than alphabetical.
DEFINE FIELD OVERWRITE sort ON recipe_set TYPE int DEFAULT 0;

-- ---------------------------------------------------------------------------
-- unlocked  (user -> recipe)
-- ---------------------------------------------------------------------------
-- The shelf: the dishes a cook has actually made.
--
-- The first table here that is neither identity nor reference data — it is a
-- fact the app produces at runtime. A RELATION rather than a field on either
-- side, because it belongs to neither: `recipe` is read-only seeded data
-- (above) and cannot carry a per-user column at all, while an array of recipe
-- links on `user` would grow a row without bound and make "who else has made
-- this?" a table scan.
--
-- It lives here rather than in Stream because a trophy is a fact about a
-- *user*. The reveal is a group message, so deriving the shelf from messages
-- would mean leaving a group threw your collection away with it.
--
-- WHO MAY WRITE ONE — `in = $auth.id`, and that is the entire security model:
--
--   SurrealDB cannot check whether two people cooked together. Groups,
--   membership and the session all live in Stream, not here, so there is no
--   predicate this database could evaluate that would let one member unlock on
--   another's behalf. Rather than widen the rule to something unverifiable,
--   every member claims their own: their browser sees the reveal and POSTs
--   /groups/:id/cook/unlock, and the API checks their Stream membership and the
--   finished session before relaying the RELATE under their own token
--   (claimUnlock, src/server/cook.ts). So this rule does not merely restrict
--   the write — it is what makes the write forgery-proof no matter what the API
--   asks for.
--
--   The cost is real and accepted: a member who never opens the app before the
--   host clears the table does not get the trophy.
DEFINE TABLE OVERWRITE unlocked SCHEMAFULL TYPE RELATION IN user OUT recipe ENFORCED
    PERMISSIONS
        -- Your shelf is yours. Nothing reads anyone else's, and opening that up
        -- is a product decision rather than a default.
        FOR select, create WHERE in = $auth.id
        -- An unlock is something that happened. It is not editable and it is
        -- not returnable — same reason the fields below are READONLY.
        FOR update, delete NONE;

DEFINE FIELD OVERWRITE at ON unlocked TYPE datetime DEFAULT time::now() READONLY;

-- Who you made it with, snapshotted out of Stream at claim time.
--
-- A snapshot rather than a live link, deliberately: the group can be renamed,
-- or you can leave it, and neither should rewrite or erase what happened that
-- evening. It also keeps the shelf a single query here instead of a fan-out to
-- Stream to name channel ids on every read.
DEFINE FIELD OVERWRITE group_id ON unlocked TYPE string READONLY;
DEFINE FIELD OVERWRITE group_name ON unlocked TYPE string READONLY;

-- One edge per (cook, dish): unlocking is a collection, not a log — you unlock
-- a recipe once, and cooking it again is the same trophy. This is also what
-- makes the claim endpoint safe to hammer: every member's browser posts on
-- seeing the reveal, and React will post twice on its own, so re-claims must
-- collapse rather than stack six copies of one dish onto the shelf.
DEFINE INDEX OVERWRITE unlocked_user_recipe ON unlocked FIELDS in, out UNIQUE;

-- ---------------------------------------------------------------------------
-- vendor
-- ---------------------------------------------------------------------------
-- A tenant's shop: who they are, where they are, and how they can get produce
-- to a buyer. One per tenant user (vendor_owner UNIQUE).
--
-- WHO MAY OPEN A SHOP is configurable, and {{VENDOR_ROLE_GATE}} is substituted
-- by scripts/migrate.ts from VENDOR_REQUIRE_TENANT_ROLE. It becomes one of:
--
--   $auth.id != NONE        (default) — anyone signed in may sell.
--   $auth.role = 'tenant'            — only accounts that signed up as one.
--
-- The gate lives HERE rather than in src/server/vendor.ts because the user's own
-- record-access token is the credential this app authenticates with (docs/auth.md
-- — the runtime holds nothing else). SurrealDB is therefore the only place a
-- rule is actually enforced; the matching check in the API is a courtesy that
-- produces a readable error, not the boundary. That is also why toggling the env
-- means re-running `bun run db:migrate`: nothing changes until the schema does.
--
-- OPEN IS THE DEFAULT, and it is what makes vendors reachable at all: a Google
-- account is hardcoded to 'client' by the AUTHENTICATE clause below and `role` is
-- `FOR update NONE` forever after, so under the strict gate no Google user could
-- ever sell, and password signup is the only door. Requiring the role is the
-- thing to turn on once there is real onboarding to gate it behind.
--
-- `owner = $auth.id` on CREATE is NOT part of that toggle and never relaxes. It
-- is what stops anyone manufacturing a shop in a stranger's name and then, via
-- the listing permissions below, selling in it. The role gate is about who may
-- sell; this is about whose shop it is, and only the first is a policy question.
DEFINE TABLE OVERWRITE vendor SCHEMAFULL
    PERMISSIONS
        -- Any signed-in user reads the shop directory: a cook has to be able to
        -- see who is selling the glut we just told them to cook.
        FOR select WHERE $auth.id != NONE
        FOR create WHERE ({{VENDOR_ROLE_GATE}}) AND owner = $auth.id
        FOR update, delete WHERE owner = $auth.id;

-- READONLY: ownership is set once, at create, where the permission above checks
-- it. Without this a vendor could be handed to another account after the fact.
DEFINE FIELD OVERWRITE owner ON vendor TYPE record<user> READONLY;
DEFINE FIELD OVERWRITE name ON vendor TYPE string
    ASSERT string::len(string::trim($value)) > 0;

-- The region whose surplus this shop's stock feeds. Free-form like
-- `user.prefs.region` rather than an enum: regions are operational, and a
-- schema ASSERT listing them would need a migration to open a third market.
-- Shape only — it is a grouping key for the surplus view, so 'Jakarta' and
-- 'JAKARTA' must not be able to become two different markets.
DEFINE FIELD OVERWRITE region ON vendor TYPE string
    ASSERT string::matches($value, '^[A-Z][A-Z_]{1,31}$');
DEFINE FIELD OVERWRITE address ON vendor TYPE string DEFAULT '';
-- Native geometry so "vendors near me" is a database question later, not a
-- table scan. option<> because an address is enough to open a shop — demanding
-- coordinates at signup would block a vendor who does not know how to find them.
DEFINE FIELD OVERWRITE location ON vendor TYPE option<geometry<point>>;

-- Expedition (ekspedisi): how this shop can move produce. The mirror of
-- COURIERS in src/lib/expedition.ts — same reasoning as `diet`, which is a
-- literal list here and DIET_ALLOWS there. Keep the two in step.
--
-- Empty is allowed and means "no delivery at all": a shop that has not told us
-- how it ships cannot have a listing (see listing.couriers), which is the
-- honest outcome rather than silently implying pickup.
DEFINE FIELD OVERWRITE couriers ON vendor TYPE array<string> DEFAULT []
    ASSERT $value ALLINSIDE ['AMBIL_SENDIRI', 'INSTAN', 'SAMEDAY', 'JNE_REG',
                             'JNT_REG', 'SICEPAT_REG', 'KARGO'];

DEFINE FIELD OVERWRITE created_at ON vendor TYPE datetime DEFAULT time::now() READONLY;

DEFINE INDEX OVERWRITE vendor_owner ON vendor FIELDS owner UNIQUE;
DEFINE INDEX OVERWRITE vendor_region ON vendor FIELDS region;

-- ---------------------------------------------------------------------------
-- listing
-- ---------------------------------------------------------------------------
-- One vendor's stock of one ingredient, at a price. This is the market feed the
-- surplus view aggregates — the thing docs/data.md kept saying to wire up
-- before trusting the ranking.
--
-- `vendor.owner = $auth.id` traverses the record link to check ownership, so
-- nobody can price or delete a stranger's stock. Verified, along with the role
-- gate above, before this table was written.
--
-- NOTE FOR CALLERS: a SurrealDB permission denial is a SILENT NO-OP — the write
-- returns an empty result with status OK, it does not raise. Service code must
-- treat "wrote nothing" as the failure and say so itself, or the API will report
-- success for a write that never happened. See src/server/vendor.ts.
DEFINE TABLE OVERWRITE listing SCHEMAFULL
    PERMISSIONS
        FOR select WHERE $auth.id != NONE
        FOR create, update, delete WHERE vendor.owner = $auth.id;

DEFINE FIELD OVERWRITE vendor ON listing TYPE record<vendor> READONLY;
DEFINE FIELD OVERWRITE ingredient ON listing TYPE record<ingredient> READONLY;

-- Denormalised from vendor.region, and the surplus view's grouping key.
--
-- Copied rather than traversed for a reason that is easy to get wrong: the view
-- is maintained incrementally when a LISTING changes, so it would not notice a
-- vendor editing their region either way. Since a write to every listing is
-- needed regardless, an explicit column is the honest version of that — and it
-- keeps "my stock in Bandung" a plain indexed query. setVendorProfile
-- (src/server/vendor.ts) owns the fan-out.
DEFINE FIELD OVERWRITE region ON listing TYPE string
    ASSERT string::matches($value, '^[A-Z][A-Z_]{1,31}$');

-- Cheap is the signal of a glut, so it ranks *up* (src/lib/search.ts).
DEFINE FIELD OVERWRITE price_idr_per_kg ON listing TYPE int ASSERT $value > 0;
DEFINE FIELD OVERWRITE quantity_kg ON listing TYPE number ASSERT $value >= 0;

-- Which of the vendor's couriers can carry THIS ingredient alive, computed at
-- write time by shippableCouriers (src/lib/expedition.ts) from the vendor's
-- couriers and the ingredient's shelf life.
--
-- Stored rather than computed on read so it is queryable ("what can reach me by
-- instan?"), and asserted non-empty because a listing nobody can receive is not
-- a listing. That assert is the shelf-life guard's teeth: a shop that only ships
-- JNE Reguler (3 days) cannot list pakcoy (3 days) — it would arrive dead, and
-- produce arriving dead is the exact waste this app exists to prevent.
--
-- Recomputed whenever the vendor's courier list changes; same fan-out as region.
DEFINE FIELD OVERWRITE couriers ON listing TYPE array<string>
    ASSERT array::len($value) > 0
        AND $value ALLINSIDE ['AMBIL_SENDIRI', 'INSTAN', 'SAMEDAY', 'JNE_REG',
                              'JNT_REG', 'SICEPAT_REG', 'KARGO'];

-- 'paused' and quantity 0 are different facts — "I have stopped selling this"
-- versus "I have run out" — and both correctly drop out of the surplus view.
-- Keeping them separate lets a vendor pause a line without losing its price.
DEFINE FIELD OVERWRITE status ON listing TYPE string DEFAULT 'active'
    ASSERT $value IN ['active', 'paused'];

DEFINE FIELD OVERWRITE created_at ON listing TYPE datetime DEFAULT time::now() READONLY;
DEFINE FIELD OVERWRITE updated_at ON listing TYPE datetime DEFAULT time::now();

-- One listing per ingredient per vendor. A second would let one shop's cabbage
-- count twice in its region's glut.
DEFINE INDEX OVERWRITE listing_vendor_ingredient ON listing FIELDS vendor, ingredient UNIQUE;
DEFINE INDEX OVERWRITE listing_vendor ON listing FIELDS vendor;
DEFINE INDEX OVERWRITE listing_region_ingredient ON listing FIELDS region, ingredient;

-- ---------------------------------------------------------------------------
-- surplus
-- ---------------------------------------------------------------------------
-- What a region currently has too much of — the second-highest input to search,
-- and the reason this app exists: a glut that nobody cooks becomes waste.
--
-- This is now a COMPUTED VIEW over `listing`, not a table anyone writes. It has
-- no upstream dataset and never could: USDA and FoodKeeper describe food in
-- general, and nothing publishes what Pasar Induk has a glut of this week. The
-- answer was always going to have to come from the people holding the stock, so
-- the market feed this file used to ask for is simply the vendors themselves —
-- a glut is what it looks like when many shops in one region are all sitting on
-- the same vegetable.
--
-- SurrealDB maintains it incrementally: a vendor changing a price updates the
-- region's surplus, and the last listing going away removes the row. It also
-- backfills from existing listings at definition time, so migrate/seed order
-- does not matter (verified against 3.2.1 — do not assume, it is not universal
-- across versions).
--
-- REMOVE first: this was a normal table, and `DEFINE ... OVERWRITE` is additive
-- (docs/data.md). Without this the old seeded rows, its UNIQUE index and its
-- `recorded_at` field would all survive underneath the view.
REMOVE TABLE IF EXISTS surplus;

DEFINE TABLE OVERWRITE surplus SCHEMAFULL
    PERMISSIONS
        FOR select WHERE $auth.id != NONE
        -- Derived: there is nothing here to write. Writes go to `listing`.
        FOR create, update, delete NONE
    AS SELECT
        region,
        ingredient,
        -- MIN, not average: this is the price a cook would actually pay for it,
        -- and the ranker reads cheap as the signal of a glut. Average would
        -- describe a market nobody can buy in. The quantity below is what says
        -- how much glut there really is, so a single vendor undercutting cannot
        -- fake one on its own.
        math::min(price_idr_per_kg) AS price_idr_per_kg,
        math::sum(quantity_kg) AS quantity_kg,
        -- How many shops are sitting on it — a glut is a market-wide fact, and
        -- one vendor with 900kg is not the same story as nine with 100kg each.
        count() AS vendor_count
    FROM listing
    -- Paused stock and sold-out stock are both unbuyable, so neither is surplus.
    WHERE status = 'active' AND quantity_kg > 0
    -- Grouping ONLY by these two is what keeps one row per ingredient per region
    -- — the invariant the old UNIQUE index used to enforce, now structural.
    -- shelf_life_days is deliberately NOT here and NOT aggregated: it hangs off
    -- `ingredient` (see there), and math::min would raise on the ingredients
    -- that legitimately have none, which — because a view's error propagates
    -- back to the source write — would reject the vendor's CREATE with a
    -- message naming a function they never called.
    GROUP BY region, ingredient;

DEFINE FIELD OVERWRITE region ON surplus TYPE string;
DEFINE FIELD OVERWRITE ingredient ON surplus TYPE record<ingredient>;
DEFINE FIELD OVERWRITE price_idr_per_kg ON surplus TYPE int;
DEFINE FIELD OVERWRITE quantity_kg ON surplus TYPE number;
DEFINE FIELD OVERWRITE vendor_count ON surplus TYPE int;

DEFINE INDEX OVERWRITE surplus_region ON surplus FIELDS region;

-- ---------------------------------------------------------------------------
-- drops (offer / order / order_line / demand / offer_headline) — REMOVED
-- ---------------------------------------------------------------------------
-- A drop was a pooled, regional pre-order: many cooks claim a share of one
-- date's harvest, and two views aggregated them into a number for the farmer.
--
-- It is gone because it never closed. It produced a headcount and a harvest
-- time and stopped there: nobody was assigned to supply it, no stock was
-- committed, no money moved, and no status ran. Meanwhile `purchase` below does
-- all four against a named shop. Two ways to order food, one of which did
-- nothing, is worse than one that works — and the one that did nothing was the
-- one a reader had to have explained to them.
--
-- What the aggregation demonstrated is not lost, it just moved: `sold` groups
-- purchase_line by listing and answers "whose stock is spoken for" EXACTLY,
-- which is the question a drop could never answer (an offer was regional, and
-- two Jakarta shops both sell kubis, so allocation had no rule).
--
-- REMOVE, not merely deleted from this file: these tables hold rows, and
-- `DEFINE ... OVERWRITE` is additive (docs/data.md) — dropping the definitions
-- alone would leave 47 orders, their lines, and two views quietly maintained
-- underneath. Order matters: the views read order/order_line, so they go first.
REMOVE TABLE IF EXISTS demand;
REMOVE TABLE IF EXISTS offer_headline;
REMOVE TABLE IF EXISTS order_line;
REMOVE TABLE IF EXISTS order;
REMOVE TABLE IF EXISTS offer;

-- ---------------------------------------------------------------------------
-- purchase
-- ---------------------------------------------------------------------------
-- A cook buying stock from ONE shop. The storefront half of `listing`, which
-- until now was an availability signal nobody could act on.
--
-- Deliberately not the same thing as `order` above, and the difference is the
-- point. An order is a pooled, anonymous claim against a REGION's drop — the
-- farmer sees 60kg and never learns who wanted it. A purchase is a named
-- transaction with a named shop: somebody has to hand somebody else a bag of
-- cabbage, so both parties can read it. `FOR select` says so out loud, and it is
-- the one table in this file where a vendor may read a row about a cook.
--
-- ONE SHOP PER PURCHASE, because a courier and a pickup point belong to a shop.
-- A basket spanning two shops is two deliveries wearing one coat.
DEFINE TABLE OVERWRITE purchase SCHEMAFULL
    PERMISSIONS
        -- Both sides. The cook needs to know what they bought; the vendor needs
        -- to know what to pick, and for whom.
        FOR select WHERE user = $auth.id OR vendor.owner = $auth.id
        FOR create WHERE user = $auth.id
        -- The vendor moves it along the status track and nothing else — every
        -- other field is READONLY, so this permission cannot be used to reprice
        -- a sale after the fact.
        FOR update WHERE vendor.owner = $auth.id
        -- The cook may withdraw, but only before the vendor has acted on it. A
        -- confirmed sale is not unilaterally undoable — that is a conversation,
        -- not a DELETE.
        FOR delete WHERE user = $auth.id AND status = 'pending';

DEFINE FIELD OVERWRITE user ON purchase TYPE record<user> READONLY;
DEFINE FIELD OVERWRITE vendor ON purchase TYPE record<vendor> READONLY;

-- How it travels. READONLY: the courier decides which lines are even legal
-- (see purchase_line.listing below), so letting it change after the fact would
-- retro-authorise a pakcoy delivery that the shelf-life guard refused.
DEFINE FIELD OVERWRITE courier ON purchase TYPE string READONLY
    ASSERT $value IN ['AMBIL_SENDIRI', 'INSTAN', 'SAMEDAY', 'JNE_REG',
                      'JNT_REG', 'SICEPAT_REG', 'KARGO'];

-- 'pending' — the cook has asked. 'confirmed' — the vendor has agreed to pick
-- it. 'delivered' — it is gone. There is no 'cancelled': a withdrawn purchase is
-- DELETEd, lines and all, which is what keeps the `sold` view below honest
-- without denormalising status onto every line (see the note there).
DEFINE FIELD OVERWRITE status ON purchase TYPE string DEFAULT 'pending'
    ASSERT $value IN ['pending', 'confirmed', 'delivered'];
DEFINE FIELD OVERWRITE created_at ON purchase TYPE datetime DEFAULT time::now() READONLY;

DEFINE INDEX OVERWRITE purchase_user ON purchase FIELDS user;
DEFINE INDEX OVERWRITE purchase_vendor ON purchase FIELDS vendor;

-- NO `total_price` FIELD, and that is deliberate. A total the client sends is a
-- total the client chose; a total the server writes is one nobody can audit
-- against the lines. The lines below are individually price-asserted against the
-- listing, so the only trustworthy total is their sum — computed on read
-- (src/server/market.ts), where it cannot drift from what was actually bought.

-- ---------------------------------------------------------------------------
-- purchase_line
-- ---------------------------------------------------------------------------
-- One ingredient in one purchase, at the price the shop was asking WHEN IT WAS
-- BOUGHT.
--
-- ---------------------------------------------------------------------------
-- THE PRICE IS ENFORCED HERE, NOT IN THE API
-- ---------------------------------------------------------------------------
-- src/server/market.ts computes the price too, and that is a courtesy — the
-- user's own record-access token is what talks to this database (docs/auth.md),
-- so anyone holding one can POST whatever body they like straight past the API.
-- Without the ASSERTs below, "100kg of kubis for Rp1" is a valid write.
--
-- `ASSERT $value = math::round(qty_kg * listing.price_idr_per_kg)` traverses to
-- the listing and recomputes. Verified against 3.2.1: an honest line lands, a
-- Rp1 line is rejected by the DATABASE, and — because these are READONLY and an
-- ASSERT only runs on write — a vendor raising their price afterwards does NOT
-- rewrite what someone already paid. A sale is what it was on the day.
DEFINE TABLE OVERWRITE purchase_line SCHEMAFULL
    PERMISSIONS
        FOR select WHERE user = $auth.id OR vendor.owner = $auth.id
        -- Four conditions, each closing a hole the others leave open:
        --   user = $auth.id        — only your own lines,
        --   purchase.user          — ...onto your own purchase,
        --   vendor = purchase.vendor — ...with the denormalised copy honest,
        --   listing.vendor         — ...and buying only what THIS shop sells.
        --                            Without the last one a cook could attach Bu
        --                            Tini's cheap listing to a purchase from
        --                            Pasar Induk and have it picked by the wrong
        --                            farmer at the wrong price.
        FOR create WHERE user = $auth.id
            AND purchase.user = $auth.id
            AND vendor = purchase.vendor
            AND listing.vendor = purchase.vendor
        -- Immutable. Changing a line means deleting it and buying again, which
        -- is also what stops the price ASSERT being bypassed by writing an
        -- honest line and then editing qty_kg underneath it.
        FOR update NONE
        FOR delete WHERE user = $auth.id AND purchase.status = 'pending';

DEFINE FIELD OVERWRITE purchase ON purchase_line TYPE record<purchase> READONLY;
-- Denormalised from purchase.user / purchase.vendor so the permissions above are
-- field comparisons rather than a traversal per row. The create rule checks both
-- copies against the parent, which is what keeps a copy from becoming a lie.
DEFINE FIELD OVERWRITE user ON purchase_line TYPE record<user> READONLY;
DEFINE FIELD OVERWRITE vendor ON purchase_line TYPE record<vendor> READONLY;

-- WHAT was bought — the shop's specific stock, not merely the ingredient. This
-- is the link that makes commitment unambiguous: a purchase names its listing,
-- so `sold` below can say exactly whose cabbage is spoken for. (The pooled
-- `demand` view cannot: an offer is regional, and two Jakarta shops both sell
-- kubis, so "who commits it?" has no answer there without an allocation policy.)
--
-- The courier that carries the whole purchase must be able to carry THIS line
-- alive. That is the shelf-life guard from src/lib/expedition.ts, applied to the
-- buy rather than only to the listing: `listing.couriers` is already the subset
-- that beats this ingredient's shelf life, so a purchase whose courier is not in
-- it would arrive dead. Asserted here because the API is not the boundary.
DEFINE FIELD OVERWRITE listing ON purchase_line TYPE record<listing> READONLY
    ASSERT purchase.courier IN listing.couriers;
-- Denormalised from listing.ingredient, asserted equal to it, because every
-- read of a purchase wants the ingredient and none of them should have to
-- traverse two links to get it.
DEFINE FIELD OVERWRITE ingredient ON purchase_line TYPE record<ingredient> READONLY
    ASSERT $value = listing.ingredient;

DEFINE FIELD OVERWRITE qty_kg ON purchase_line TYPE number READONLY ASSERT $value > 0;
-- The unit price ON THE DAY. Snapshotted rather than traversed at read time:
-- traversal would mean a vendor raising their price silently rewrites what every
-- past buyer paid.
DEFINE FIELD OVERWRITE price_idr_per_kg ON purchase_line TYPE int READONLY
    ASSERT $value = listing.price_idr_per_kg;
DEFINE FIELD OVERWRITE price_idr ON purchase_line TYPE int READONLY
    ASSERT $value = math::round(qty_kg * listing.price_idr_per_kg);
DEFINE FIELD OVERWRITE created_at ON purchase_line TYPE datetime DEFAULT time::now() READONLY;

-- One line per listing per purchase. Buying more of the same cabbage is one
-- bigger line, not two — same reason as order_line, and it is what lets `sold`
-- report a purchase count that means purchases.
DEFINE INDEX OVERWRITE purchase_line_purchase_listing ON purchase_line FIELDS purchase, listing UNIQUE;
DEFINE INDEX OVERWRITE purchase_line_listing ON purchase_line FIELDS listing;

-- ---------------------------------------------------------------------------
-- sold  (view over purchase_line)
-- ---------------------------------------------------------------------------
-- How much of each shop's stock is spoken for. `listing.quantity_kg` minus this
-- is what is actually still buyable.
--
-- A VIEW, AND IT HAD TO BE. The obvious design is a `qty_committed` column on
-- `listing` that the buy endpoint increments — and it is unimplementable here,
-- because `listing` is `FOR update WHERE vendor.owner = $auth.id` and the buyer
-- is not the vendor. The write would be silently denied (an empty result, status
-- OK) and stock would never move. The app holds no service credential to do it
-- with either (docs/auth.md), which is the architecture working: there is no
-- back door, so the number has to be derived rather than maintained.
--
-- It also cannot drift, which the column could. And `qty_remaining` is therefore
-- never written by anyone — the property the original spec asked for, arrived at
-- by making it unrepresentable rather than by remembering not to.
--
-- EVERY LINE COUNTS, including delivered ones — delivered produce is gone, so it
-- is not available. Withdrawn purchases delete their lines, so they leave on
-- their own; that is why `purchase.status` has no 'cancelled' and why status is
-- NOT denormalised here. It could not be usefully anyway: this view is rebuilt
-- when a LINE is written, so filtering on `purchase.status` would mean a
-- confirmation never reached it.
DEFINE TABLE OVERWRITE sold SCHEMAFULL
    PERMISSIONS
        -- Any signed-in user: a cook has to see what is left before they buy,
        -- and this says nothing about who bought it.
        FOR select WHERE $auth.id != NONE
        FOR create, update, delete NONE
    AS SELECT
        listing,
        math::sum(qty_kg) AS qty_kg,
        count() AS purchases
    FROM purchase_line
    GROUP BY listing;

DEFINE FIELD OVERWRITE listing ON sold TYPE record<listing>;
DEFINE FIELD OVERWRITE qty_kg ON sold TYPE number;
DEFINE FIELD OVERWRITE purchases ON sold TYPE int;

DEFINE INDEX OVERWRITE sold_listing ON sold FIELDS listing;

-- ---------------------------------------------------------------------------
-- CHAT  (group, member, message, reaction)
-- ---------------------------------------------------------------------------
-- Replaces the Stream Chat backend (see docs/chat.md). A group is, everything
-- it is — membership, its cooking session, its messages — now lives here,
-- enforced by record-access permissions under each user's OWN token. Realtime
-- is a browser LIVE SELECT; permission filtering means a client is only ever
-- pushed rows it may SELECT (verified in Phase 0).
--
-- TWO ACTORS, and the split is the whole model:
--   • a user's own token — send your own message, react, open a group, edit or
--     soft-delete your own message, mark-read, leave.
--   • the Myster token (user:myster) — add/accept members, drive the cook state
--     machine, pin, rename, moderate, speak in the system/automod voice.
-- Myster is the app's system actor. The API mints its token from the same key
-- it already holds (src/server/tokens.ts) — no new credential — and browsers
-- NEVER hold it, so the API is the only path to those writes. That is the
-- SurrealDB equivalent of the owner-grants Stream stripped from the browser:
-- the cook session is authoritative precisely because a member cannot write it.

-- group: a room that cooks. `cook` is the session state machine (src/lib/cook.ts),
-- FLEXIBLE because its shape is owned by the app, and Myster-only to write so a
-- browser cannot forge a transition.
DEFINE TABLE OVERWRITE group SCHEMAFULL
    PERMISSIONS
        -- Members read the group — including someone still holding a pending
        -- invite, so the invite can be previewed before accepting. Myster (the
        -- system actor, server-only) reads all groups for its server-side logic.
        FOR select WHERE id IN (SELECT VALUE out FROM member WHERE in = $auth.id)
            OR $auth.id = user:myster
        -- Anyone signed in may open a group they host — capped at 3 joined.
        FOR create WHERE host = $auth.id
            AND count(SELECT id FROM member WHERE in = $auth.id AND status = 'joined') < 3
        -- Name and the cook session are server-authoritative: Myster only.
        FOR update, delete WHERE $auth.id = user:myster;

DEFINE FIELD OVERWRITE name ON group TYPE string
    ASSERT string::len(string::trim($value)) > 0;
DEFINE FIELD OVERWRITE host ON group TYPE record<user> READONLY;
DEFINE FIELD OVERWRITE cook ON group TYPE option<object> FLEXIBLE;
DEFINE FIELD OVERWRITE created_at ON group TYPE datetime DEFAULT time::now() READONLY;

-- member: the one edge that is both membership and invitation. A pending invite
-- is a `status: 'invited'` edge; accepting flips it to 'joined'; leaving or
-- declining deletes it. The 3-group / 8-member caps are enforced on the create
-- of a JOINED edge — invited edges don't count (verified in Phase 0). All adds
-- run via Myster after the API has verified the invite link / requester, so a
-- browser cannot self-add to a stranger's group.
DEFINE TABLE OVERWRITE member SCHEMAFULL TYPE RELATION IN user OUT group ENFORCED
    PERMISSIONS
        FOR select WHERE in = $auth.id
            OR out IN (SELECT VALUE out FROM member WHERE in = $auth.id AND status = 'joined')
            OR $auth.id = user:myster
        FOR create WHERE $auth.id = user:myster
            AND ( status = 'invited'
                OR ( status = 'joined'
                    AND count(SELECT id FROM member WHERE in = $parent.in AND status = 'joined') < 3
                    AND count(SELECT id FROM member WHERE out = $parent.out AND status = 'joined') < 8 ) )
        -- Myster accepts (flips status, see field perm); the member updates only
        -- their own last_read_at (field perm). Accept-time caps: API-enforced.
        FOR update WHERE $auth.id = user:myster OR in = $auth.id
        -- Leave / decline your own; Myster removes members on group teardown.
        FOR delete WHERE in = $auth.id OR $auth.id = user:myster;

DEFINE FIELD OVERWRITE status ON member TYPE string DEFAULT 'invited'
    ASSERT $value IN ['invited', 'joined']
    PERMISSIONS FOR update WHERE $auth.id = user:myster;
DEFINE FIELD OVERWRITE invited_by ON member TYPE option<record<user>>;
DEFINE FIELD OVERWRITE joined_at ON member TYPE option<datetime>;
-- The member's own unread cursor. Owner-writable, cheap, frequent.
DEFINE FIELD OVERWRITE last_read_at ON member TYPE option<datetime>
    PERMISSIONS FOR update WHERE in = $auth.id;
DEFINE FIELD OVERWRITE created_at ON member TYPE datetime DEFAULT time::now() READONLY;

DEFINE INDEX OVERWRITE member_user_group ON member FIELDS in, out UNIQUE;

-- message: one flat timeline per group (no threads — replying is quoting).
-- Members author their own `regular` messages; the `system`/`automod` voices
-- are Myster alone, so no browser can post as the app or as another user.
DEFINE TABLE OVERWRITE message SCHEMAFULL
    PERMISSIONS
        FOR select WHERE group IN (SELECT VALUE out FROM member WHERE in = $auth.id AND status = 'joined')
            OR $auth.id = user:myster
        FOR create WHERE
            ( sender = $auth.id AND kind = 'regular'
                AND group IN (SELECT VALUE out FROM member WHERE in = $auth.id AND status = 'joined') )
            -- Myster is the system voice: it posts to any group (server-only token).
            OR ( $auth.id = user:myster )
        -- Edit/soft-delete own; pin and moderation are Myster (per-field below).
        FOR update WHERE sender = $auth.id OR $auth.id = user:myster
        -- Never hard-deleted (quote integrity, history) — soft via deleted_at.
        FOR delete NONE;

DEFINE FIELD OVERWRITE group ON message TYPE record<group> READONLY;
DEFINE FIELD OVERWRITE sender ON message TYPE record<user> READONLY;
DEFINE FIELD OVERWRITE kind ON message TYPE string DEFAULT 'regular'
    ASSERT $value IN ['regular', 'system', 'automod'];
DEFINE FIELD OVERWRITE text ON message TYPE string DEFAULT ''
    PERMISSIONS FOR update WHERE sender = $auth.id;
DEFINE FIELD OVERWRITE rich ON message TYPE option<object> FLEXIBLE;
DEFINE FIELD OVERWRITE attachments ON message TYPE array<string> DEFAULT [];
DEFINE FIELD OVERWRITE quoted ON message TYPE option<record<message>>;
DEFINE FIELD OVERWRITE pinned ON message TYPE bool DEFAULT false
    PERMISSIONS FOR update WHERE $auth.id = user:myster;
DEFINE FIELD OVERWRITE edited_at ON message TYPE option<datetime>
    PERMISSIONS FOR update WHERE sender = $auth.id;
DEFINE FIELD OVERWRITE deleted_at ON message TYPE option<datetime>
    PERMISSIONS FOR update WHERE sender = $auth.id OR $auth.id = user:myster;
DEFINE FIELD OVERWRITE created_at ON message TYPE datetime DEFAULT time::now() READONLY;

DEFINE INDEX OVERWRITE message_group_created ON message FIELDS group, created_at;

-- reaction: one emoji from one user on one message — a user's own expression, so
-- it rides on their own token; visible to the message's group.
DEFINE TABLE OVERWRITE reaction SCHEMAFULL TYPE RELATION IN user OUT message ENFORCED
    PERMISSIONS
        FOR select WHERE out.group IN (SELECT VALUE out FROM member WHERE in = $auth.id AND status = 'joined')
            OR $auth.id = user:myster
        FOR create WHERE in = $auth.id
            AND out.group IN (SELECT VALUE out FROM member WHERE in = $auth.id AND status = 'joined')
        FOR update NONE
        FOR delete WHERE in = $auth.id;

DEFINE FIELD OVERWRITE emoji ON reaction TYPE string ASSERT string::len($value) > 0;
DEFINE FIELD OVERWRITE created_at ON reaction TYPE datetime DEFAULT time::now() READONLY;

DEFINE INDEX OVERWRITE reaction_user_message_emoji ON reaction FIELDS in, out, emoji UNIQUE;

-- ---------------------------------------------------------------------------
-- record access
-- ---------------------------------------------------------------------------
-- {{AUTH_JWT_KEY}} is substituted by scripts/migrate.ts from the
-- SURREAL_AUTH_JWT_KEY environment variable. The API shares this HS512 key to
-- mint two kinds of tokens for this same access method (see
-- src/server/tokens.ts): a short-lived "google bridge" token after the OAuth
-- code exchange, and 12h session tokens for OAuth users. Password users get
-- their session token straight from SurrealDB on signin/signup.
DEFINE ACCESS OVERWRITE user ON DATABASE TYPE RECORD
    SIGNUP (
        CREATE user CONTENT {
            username: string::lowercase($username),
            password: crypto::argon2::generate($password),
            role: $role ?? 'client'
        }
    )
    SIGNIN (
        SELECT * FROM user
        WHERE username = string::lowercase($username)
            AND crypto::argon2::compare(password, $password)
    )
    WITH JWT ALGORITHM HS512 KEY '{{AUTH_JWT_KEY}}'
    AUTHENTICATE {
        -- Tokens carrying an `id` claim: SurrealDB-issued (password
        -- signin/signup) or API-issued OAuth session tokens. `$auth.id`
        -- forces a record fetch, so tokens of since-deleted users fail.
        IF $auth.id != NONE { RETURN $auth.id };

        -- Google bridge tokens (`provider: 'google'`, no `id`): minted by the
        -- API only after Arctic validated the OAuth code exchange with Google.
        -- This clause runs with full permissions, which is what makes
        -- first-login user creation possible without any admin token.
        --
        -- `$token.role` carries the role picked on the sign-up form (the API
        -- puts it there; see src/server/tokens.ts). It can only ever apply to
        -- the CREATE below: an account that already exists returns on the line
        -- above, so re-authenticating with a `tenant` claim cannot promote a
        -- client. The field's own ASSERT rejects any value but the two roles.
        IF $token.provider = 'google' AND $token.google_sub != NONE {
            LET $existing = (SELECT * FROM user WHERE google_sub = $token.google_sub LIMIT 1)[0];
            IF $existing != NONE { RETURN $existing.id };
            LET $created = CREATE ONLY user CONTENT {
                google_sub: $token.google_sub,
                email: $token.email,
                name: $token.name,
                image: $token.picture,
                role: $token.role ?? 'client'
            };
            RETURN $created.id;
        };

        THROW "Invalid token";
    }
    DURATION FOR TOKEN 12h, FOR SESSION 12h;
