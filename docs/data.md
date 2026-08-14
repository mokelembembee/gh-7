# Ingredient data pipeline

Builds `db/data/ingredients.json` — Indonesian ingredient names with an
LLM-addressable ID, nutrition per 100 g, and storage life — plus
`db/data/recipes.json`, an index of Cookpad recipes keyed by those IDs.

```bash
bun run data:download   # raw sources -> scripts/scraper/.cache/ (gitignored)
bun run data:build      # merge + clean  -> db/data/ingredients.json (committed)
bun run data:recipes    # index cookpad  -> db/data/recipes.json     (committed)
bun run db:migrate      # apply db/schema.surql
bun run db:seed         # load db/data/*.json into SurrealDB (--recipes N, default 10)
bun test scripts/scraper
```

`data:download` is cached; pass `--force` to refetch. `data:build` is offline
and deterministic, so the committed JSON is reviewable in diffs.
`data:recipes` hits the network and is the only step that does.

## Sources

| Source | Provides | Licence |
| --- | --- | --- |
| [USDA FoodData Central — SR Legacy](https://fdc.nal.usda.gov/download-datasets.html) (2018-04) | nutrition | Public domain (US federal work) |
| [USDA FSIS FoodKeeper](https://catalog.data.gov/dataset/fsis-foodkeeper-data) (data version 128) | storage life | Public domain (US federal work) |

Two notes on fetching:

- **Nutrition is SR Legacy, not the Kaggle mirror.** The Kaggle dataset
  originally specced is a re-upload of this same USDA release but needs an
  account and API token. Pulling from USDA directly keeps `data:download`
  credential-free and cites the primary source.
- **FoodKeeper falls back to the Internet Archive.** `fsis.usda.gov` sits
  behind a bot filter that returns 403 to any non-interactive client
  regardless of User-Agent. `download.ts` tries the canonical URL first and
  only then the archived copy, so we notice if it opens back up.

## IDs

`id` is SCREAMING_SNAKE_CASE derived from the Indonesian `name` (`Cabai
keriting` → `CABAI_KERITING`, and the naming example from the brief, `Blue
cheese` → `BLUE_CHEESE`). It is ASCII-only and stable, so it works as both a
SurrealDB key and a token an LLM can emit verbatim to refer to an ingredient.

The build fails on a duplicate ID or a duplicate alias — two entries claiming
`kol` would make recipe matching depend on catalog order.

## Why the catalog is hand-written

`scripts/scraper/catalog.ts` maps each Indonesian ingredient to an
`fdcId` (nutrition) and a `foodkeeperId` (storage). It is curated, not
automated, because the two sources cannot be joined mechanically:

- They share no key, and their taxonomies disagree. FoodKeeper is US-retail
  shaped (`Greens`, `Peppers`); SR Legacy is botanical and verbose
  (`Cabbage, common (danish, domestic, and pointed types), stored, raw`).
- Neither is Indonesian, and name-matching across the language boundary is
  where a fuzzy join would quietly produce wrong food entirely — `sawi`,
  `sawi putih`, and `pakcoy` are three different plants that all fuzzy-match
  "cabbage".

So every ID is looked up against the real files, and `build.ts` re-resolves
all of them on each run: an unknown `fdcId` or `foodkeeperId` is a hard build
error rather than a silently empty panel.

Scope is Indonesian home cooking, so most of the 7,800 SR Legacy foods and 661
FoodKeeper products are deliberately not represented. Adding an ingredient
means adding a catalog row.

## Fidelity rules

- `nutrition: null` / `storage: null` means the source genuinely has no
  equivalent — several Indonesian aromatics (serai, lengkuas, daun salam,
  kemiri, kangkung) are simply absent from SR Legacy. The build requires a
  `note` explaining any null, so a real gap stays distinguishable from an
  ingredient nobody got around to mapping.
- `note` also flags approximations, where the mapped row is close but not the
  same food (kemangi → basil; saus sambal → US bottled chili sauce; tempe,
  where FoodKeeper only covers the frozen product).
- Free-text storage tips stay in the source English as `tips_en`. Names and
  labels are translated; prose is not machine-translated, because a wrong
  Indonesian food-safety instruction is worse than an English one.

## Shape

```jsonc
{
  "schema_version": 1,
  "sources": [ /* dataset, release, url, licence */ ],
  "ingredients": [
    {
      "id": "KUBIS",
      "name": "Kubis",
      "name_en": "Cabbage",
      "aliases": ["kubis", "kol", "kubis putih", "kobis", "kol putih"],
      "category": "SAYURAN",
      "category_label": "Sayuran",
      "category_label_en": "Vegetables",
      "image": "/ingredients/KUBIS.jpg",
      "image_credit": {
        "artist": "Fir0002",
        "license": "GFDL 1.2",
        "license_url": "http://www.gnu.org/licenses/old-licenses/fdl-1.2.html",
        "source": "https://commons.wikimedia.org/wiki/File:Cabbage_and_cross_section_on_white.jpg"
      },
      "nutrition": {
        "basis": "per 100 g",
        "values": { "energy_kcal": 25, "vitamin_c_mg": 36.6 /* ...14 nutrients */ },
        "labels": { "energy_kcal": "Energi (kkal)" },
        "source": { "fdc_id": 169975, "description_en": "Cabbage, raw" }
      },
      "storage": {
        "slots": {
          "refrigerate_from_purchase": {
            "min": 1, "max": 2, "metric": "Weeks",
            "label": "Kulkas sejak dibeli", "text": "1-2 minggu",
            "min_days": 7, "max_days": 14
          }
        },
        "source": { "product_id": 278, "name_en": "Cabbage" }
      }
    }
  ]
}
```

Keys are English (they are code identifiers). Values come in two languages, and
which is which matters:

- **Indonesian is the key language.** `name` derives `id` (see above) and is what
  the Cookpad matcher reads recipe lines against, so renaming a row rekeys the
  database and breaks recipe matching in one move. `aliases` repeats `name` for
  that reason, and stays Indonesian: someone at an open fridge types "wortel".
- **English is the display language.** `name_en` / `category_label_en` are what
  the app shows, because the UI is English. The server projects them as `name` /
  `category_label` (`src/server/recipes.ts`), so no screen chooses — which is
  also why `ingredient:KUBIS` shows up as "Cabbage".

`min_days` / `max_days` are normalised for date arithmetic. `text` is the
Indonesian rendering. FoodKeeper also uses non-numeric metrics, which have no
day count and carry the rule in `text` instead: `Indefinitely` → "Tidak
terbatas", `Not Recommended` → "Tidak disarankan", `When Ripe` → "Sampai
matang", `Package use-by date` → "Ikuti tanggal kedaluwarsa kemasan".

Storage is split into slots because FoodKeeper measures products differently —
from purchase (`*_from_purchase`, DOP in the source), after opening, or after
thawing. An expiry tracker needs that distinction: "2 hari" after opening is
not the same claim as "2 hari" from purchase.

# Recipe index (`db/data/recipes.json`)

`bun run data:recipes [--pages N]` searches Cookpad Indonesia for the seven
vegetables in the brief (kubis/kol, wortel, cabai keriting, sawi, pakcoy,
selada, daun bawang) and records which catalog ingredients each recipe uses.

## `steps` is a copy — everything else here is a fact

Most of this file is what a search engine stores: canonical URL, title, author
credit, thumbnail URL, and the ingredient IDs matched. Ingredient **lines** are
still read to compute those matches and then discarded — they are never written
to disk.

`steps` is the exception, and it is not a derived fact — it is the recipe. It
is held so a room can read the method at the reveal without leaving the app.
That was a decision, taken on purpose, and it came with conditions:

- **The credit travels with the text, or the text doesn't go.** Cookpad recipes
  are user-generated content owned by the home cooks who wrote them. Anything
  rendering `steps` renders `author.name` and links to `url` — `RevealBubble`
  (`src/components/chat/cook-bubble.tsx`) does both, and they are not
  decoration to be tidied away.
- **Only where a room earned it.** The method reaches a member at the reveal,
  and on the shelf of whoever cooked it. It is deliberately not on the browse
  path: `search` (`src/server/search.ts`) selects `id, title, difficulty,
  ingredients, tools` and nothing else, and `matchRecipes` leaves `steps` out
  of `RECIPE_FIELDS` for the same reason. This app is somewhere you cook a
  dish, not a mirror of Cookpad's index.
- **The crawler stays an ordinary crawler.** `cookpad.com/robots.txt` refuses
  LLM/dataset crawlers by name — `anthropic-ai`, `ClaudeBot`, `CCBot`,
  `PerplexityBot`, `Diffbot` are all `Disallow: /` — while allowing ordinary
  indexing under `User-agent: *`. So it identifies itself honestly, stays on
  paths `*` permits, and runs serially with an 800 ms delay. If you find
  yourself adding a browser User-Agent to get past a block, stop: that is the
  site saying no. Watch for this one: `fetchWithRetry` in
  `scripts/scraper/lib.ts` **defaults** to a browser UA because the USDA hosts
  need it, so every Cookpad fetch has to pass its own — `cookpad.ts` does, and
  a new one that forgets would silently start impersonating Chrome.

This is a student project at a hackathon, and that is the frame the trade was
made in — not a licence that survives contact with an audience. If it grows
one, the honest paths are asking Cookpad or using a source that licenses full
text.

## Matching

`ingredient_ids` comes from matching each ingredient line against catalog
`name` + `aliases`. The subtlety is that short Indonesian aliases hide inside
longer words — `kol` is a substring of **brokoli**, **cokelat**, **kolak** and
**kembang kol** — so matching is word-boundary anchored (Unicode-aware; `\b`
is ASCII-only and would still split those), and the most specific alias wins:
`sawi putih` reports SAWI_PUTIH, not also SAWI_HIJAU.

That logic is covered by `cookpad.test.ts`; run `bun test scripts/scraper`
after touching aliases.

```jsonc
{
  "id": "26021888",
  "url": "https://cookpad.com/id/resep/26021888",
  "title": "Orak Arik Buncis Wortel",
  "author": { "name": "...", "url": "https://cookpad.com/id/pengguna/..." },
  "image": "https://img-global.cpcdn.com/...",
  "servings": "3 porsi",
  "ingredient_ids": ["BAWANG_MERAH", "BAWANG_PUTIH", "BUNCIS", "TELUR_AYAM", "WORTEL"],
  "steps": ["Kocok telur, sisihkan.", "..."],  // the author's, verbatim
  "ingredient_count": 8,   // lines in the original
  "matched_count": 5,      // of which resolved to the catalog
  "matched_queries": ["WORTEL"]
}
```

`ingredient_count` vs `matched_count` lets the app say "5 of 8 ingredients"
without holding the ingredient lines. A recipe with `matched_count: 0` matched
only via the search term (Cookpad also matches on title and method).

## Amounts, and scaling to the room

`amounts` carries how much of each catalog ingredient a recipe calls for, so a
dish can be scaled to the number of people actually eating. Parsing and scaling
both live in `src/lib/quantity.ts` (pure — `bun test src/lib`).

**Amounts are still numbers, not prose.** `2 butir telur` is kept as
`{qty: 2, unit: 'butir', ingredient: TELUR_AYAM}` and the line's wording, its
qualifiers (`cincang halus`, `untuk menumis`) and its order are dropped. That
is what makes them scalable to a headcount, and it is why they are a fact about
the recipe where `steps` is the recipe — the two are held on different terms.

Indonesian recipe lines are not `<number> <gram> <thing>`. Across the index:
**78% carry a number, 13% say `secukupnya`, 9% state no amount at all**
(`Garam` on its own line, `untuk menumis`, or a `Bahan pelengkap:` header).
The parser is built against real lines and the tests quote them.

Three rules that matter more than the parsing:

- **`secukupnya` is not a quantity.** It is tracked as `to_taste` and never
  scaled — salt to taste is correct at any headcount, and "5× secukupnya" is
  nonsense printed with confidence. An unreadable line is tracked separately
  again, because "we couldn't read it" and "the author said to taste" are
  different facts.
- **Only portion words are a headcount.** `base_servings` reads `6 porsi` and
  `4 orang` as people, and refuses `35 pcs` (a batch of otak-otak) and
  `1 piring` (a plate). Reading a batch count as eaters would scale a tray of
  35 fritters by five. NONE means **do not scale** — show the author's amounts
  and say nothing. 291 of 408 recipes are scalable; the rest genuinely never
  said.
- **A range takes its lower bound.** `3 - 4 orang` is a base of 3: cooking
  short is recoverable at the table, buying for people who aren't coming is not.

Counted units (`siung`, `butir`, `papan`, `lembar`) round to a half — a fifth
of an egg is not an instruction — and never to zero. Measures round to
something a kitchen can read (`380 ml`, `¾ sdt`).

`amounts` is parallel to `ingredients` rather than folded into it: that field
is the `array<record>` carrying the `recipe_ingredients` index every "what can
I cook?" query runs through, and making it objects would cost the index and
break `matchRecipes`.

The eater count is the room's joined members **minus Myster** — he is in every
group so he can be `@`-ed, and he eats nothing (`src/lib/myster.ts`). The
reveal card scales against `joined.length`, the same list every other gate in
the room counts.

# In the database

`bun run db:seed` loads the JSON into three SurrealDB tables. Like
`db:migrate` it is deploy tooling and one of only two places root credentials
are used; the tables are `create/update/delete NONE` at runtime, so nothing
holding a user token can mutate reference data.

Re-running makes the tables *match* db/data: records are written by explicit id
(overwrite, never duplicate) and anything no longer in the source is pruned.
The prune is load-bearing, not tidying — the 10 seeded recipes are a *ranked*
selection, so changing the catalog or the skill rules changes which ones win,
and without pruning the losers linger indefinitely carrying whatever shape they
had when they were written. Only `origin = 'cookpad_index'` recipes are pruned;
an app-authored recipe has no row in db/data and must survive a re-seed.

```
ingredient:KUBIS ──┐
                   ├─< recipe:cookpad_16489638 >─┬── skills ──> technique:MENGGORENG ─┐
ingredient:GARAM ──┘                             │              technique:MENGULEK   ─┤
                                                 └── tools ───> technique:WAJAN <─────┘
                                                                (via implies_tools)
```

- **`ingredient`** — `id` is the LLM-readable slug (`ingredient:CABAI_KERITING`).
  Carries the nutrition panel (flattened to typed fields so you can sort and
  filter on them) and `storage.slots` as an array of shelf lives.
- **`technique`** — skills *and* tools in one table, split by `kind`.
  `technique:MENUMIS` is a skill; `technique:WAJAN` is a tool. A skill's
  `essential_tools` is the domain rule that menumis needs a wajan.
- **`recipe`** — links to both. `origin` separates `cookpad_index` (steps
  empty, links out) from `user` (app-native, brings its own steps).

## Skills, tools and difficulty

`skill` and `tool` are separate tables. They were one `technique` table split
by a `kind` field, which was a mistake: they answer different questions and are
constrained differently — a skill is graded 1-5 and matched against the cook, a
tool is owned or not and gates the recipe outright. Merging them forced every
field to `option<>` plus a cross-field assert to re-impose the distinction.

**A skill is a technique, not a dish.** Balado, gulai, semur and rica are
dishes. They appear only as title patterns pointing at the technique that
*defines* them (balado is a ground-chilli paste → `MENGULEK`; semur is a slow
kecap braise → `MENGUNGKEP`), never as skills of their own.

**`tool` holds only what a recipe is genuinely blocked without** — currently
oven, panci presto, panggangan, kukusan, blender. The bar is *"a typical
Indonesian home kitchen would not have this, and there is no workable
substitute"*, which excludes wajan, panci, pisau, talenan, cobek and everything
else in daily use. Listing those buried the one fact that matters ("this needs
an oven") under things nobody needs telling — a stir-fry used to report five
tools and now reports none. Every tool carries `why_required`; that field is
the bar, and writing it down is what stops the list creeping back toward "you
will need a knife". **Most recipes need no tool, and empty is the useful
answer**: only 1 of the 10 seeded recipes (Siomay → Kukusan) requires anything.

`difficulty` is 1-5 on every skill, and the axis is *"how likely is a
first-timer to get an acceptable result unaided?"* — not how long the cook
takes, and not how impressive the dish is.

| | | |
|---|---|---|
| 1 | Pemula | Mencampur, Memblender |
| 2 | Mudah | Merebus, Mengukus, Mengorak-arik, Memanggang, **Menumis** |
| 3 | Menengah | Menggoreng, Mengulek, Menyangrai |
| 4 | Mahir | Membakar, Mengungkep |
| 5 | Ahli | Merendang |

Calibration worth keeping: `menumis` is a **2**, not a 3. It is the single most
common technique in the index (139 of 408 titles) and the first thing most
cooks here learn — rating the ordinary weeknight stir-fry "intermediate" says
more about the scale than about the food. Deep-frying stays at 3 because oil
temperature genuinely punishes a beginner, and `memanggang` (oven, forgiving)
is split from `membakar` (coals, not) because Indonesian uses two words for
them and they are not equally hard.

A recipe is as hard as its hardest technique. `recipe.difficulty` is NONE when
no skill could be derived — **unknown, which is not the same as easy**, so the
UI must not render a missing difficulty as "Pemula". Roughly a third of the
index is unknown; that is the honest cost of not holding method text.

Some skills (`Merendang`, `Menyangrai`) never fire on the current index —
nothing here is a rendang. The taxonomy describes Indonesian cooking, not just
these 408 titles, so they stay.

# Recipe search

`src/lib/search.ts` ranks; `src/server/search.ts` loads the rows and calls it.
The ranking is pure and has no database in it, which is why it can be tested
directly (`bun test src/lib`).

The brief orders the inputs most to least important, but they are not all the
same *kind* of input:

**Preferences filter — they are not a heavy weight.** A dish someone cannot
cook, will not eat, or has no oven for is not a worse match, it is a wrong one.
Sliding a hard constraint into a weighted sum is how a vegan gets shown rendang
because it scored well on everything else. So skill level, diet, allergies and
equipment reject; surplus and pantry rank.

**Surplus and pantry rank**, at `W_SURPLUS = 0.7` / `W_PANTRY = 0.3` — shifting
a glut before it rots is the point of the app, pantry coverage is a
convenience. Both are 0..1 so the weights are directly comparable, and they are
the entire editorial policy of the feature: tune them there.

Urgency within the surplus is **ranked, not computed**: days and rupiah have no
common unit, and any formula multiplying them would be inventing an exchange
rate. Rows sort by shelf life then price — exactly the brief's order, and both
directions are meaningful (most perishable is nearest to becoming waste; cheap
is what a glut looks like) — and the weight is positional, `1.0` down to `1/n`.

Three judgement calls worth keeping:

- **Unknown difficulty does not mean too hard.** A third of the index yields no
  skill from its title. That is a gap in our data, not a claim about the dish,
  so those recipes survive the skill filter and are flagged `difficultyUnknown`
  for the UI to caveat. Hiding a third of the catalogue from beginners would be
  the worse error.
- **Unknown diet fails closed.** An ingredient we cannot classify is rejected,
  not waved through. On a vegan filter, "we're not sure" must not resolve to
  "fine".
- **Silence is not a constraint.** `DEFAULT_PREFS` is uniformly permissive
  (`skillLevel: 5`, `diet: 'bebas'`). Reading a new user's silence as
  "beginner" would hide most of the catalogue behind a filter they never set
  and cannot see. `prefs.tools` is the subtle one: `null` means "hasn't told
  us" and skips the filter, `[]` means "owns none of them" and correctly
  excludes every steamed and oven dish. Defaulting it to `[]` made silence mean
  "owns nothing" and quietly deleted Siomay from every new account.

`recipes.ts` has its own `matchRecipes` for the cooking session — a narrower
"what can this pooled pantry make right now?". They still rank differently (that
one has no surplus in it), but **they now share `reject`**, which is the half
that mattered: until they did, the cook flow filtered on nothing at all, and the
"a vegan gets shown rendang" failure two paragraphs up was not a hypothetical
about weighted sums — it was what the app did. See
[chat.md](chat.md#what-the-room-can-eat).

## Who fills these in

Nobody could, until there was an onboarding screen. `user.prefs` has been
described in `db/schema.surql` and filtered on by `search.ts` since long before
anything could write it, so every account sat permanently on `DEFAULT_PREFS` —
the preference system was inert at both ends.

`src/server/prefs.ts` is the middle: `GET/PUT /api/me/prefs` plus
`POST /api/me/prefs/skip`. Two things about it are less obvious than they look:

- **`prefs.onboarded_at` is not derivable from the answers.** Every default here
  is the permissive end, so a cook who finished onboarding and genuinely eats
  anything writes back a `prefs` byte-identical to one never touched. "We asked
  and they have no constraints" and "we never asked" are different facts and
  only this field separates them. It is stamped on *skip* too — skipping is an
  answer to being asked — and stamped once, so a settings screen editing a diet
  next year doesn't rewrite when we first asked.
- **The PUT replaces every field.** A patch cannot express clearing an
  `option<>`: "region omitted" and "region set to nothing" arrive identically,
  and one of them is a user unsetting their region.

Onboarding is **skippable, and that is deliberate** — it is a convenience that
pre-fills the real gate rather than being one. The gate is the reconfirm inside
the cook picker, which is inline in a step you cannot skip and still cook. A
wall in front of a new account buys nothing: the person who clicks through it at
random is worse than the one who skipped honestly, because now there is a wrong
diet on file and nobody knows it is wrong.

## Seeding for search

`db:seed` picks its recipes **round-robin across difficulty buckets**, not
top-N by coverage. Straight top-N sorts multi-technique dishes to the front and
every one lands at difficulty 2-3, so a ten-row seed contained no Pemula recipe
at all and `skillLevel: 1` returned nothing — which reads as a broken filter
rather than a thin sample. Stratifying lets even ten rows exercise the whole
search.

`surplus` is **no longer a table, and no longer seeded**. It is a computed view
over `listing` — vendors' stock, grouped by region and ingredient — so a region's
glut is whatever its shops are actually holding. The market feed this file used
to ask for turned out to be the vendors themselves; see
[vendor.md](vendor.md). `db/data/surplus.json` survives as the demo shops' opening
inventory, and its prices are still illustrative, but the ranking now moves when
somebody changes a price.

Two things moved with it, both worth knowing before touching the view:

- **`shelf_life_days` now hangs off `ingredient`**, not off the surplus row. It
  was denormalised to avoid a join; it is now on the ingredient because that is
  whose property it is, and because carrying it per-listing would let two vendors
  disagree and split one (region, ingredient) into two rows — which
  `urgencyWeights` would silently mis-weight.
- **`math::min` raises on NONE.** Several ingredients have no numeric shelf life
  (tomat, in the demo data), so aggregating it in the view fails — and since a
  view's error propagates back to the source write, it fails as a rejected
  `CREATE listing` naming a function the caller never used.

The core query is a plain array match, which is why `ingredients` is a
`array<record<ingredient>>` with an index rather than a graph edge:

```surql
SELECT title, matched_count, ingredient_count
FROM recipe WHERE ingredients CONTAINSANY [ingredient:KUBIS, ingredient:WORTEL]
ORDER BY matched_count DESC;

SELECT title, ingredients.*.name AS bahan, skills.*.name AS keahlian, tools.*.name AS alat
FROM recipe:cookpad_16489638;
```

Two things to know before extending this:

- **Skills are inferred, tools are inferred from skills.** Neither is read from
  the recipe's method, even though `steps` now holds one — the inference runs
  off the title, which is the better signal. Indonesian titles are
  method-forward enough to make this work for ~2/3 of recipes (`tumis` alone
  appears in 117 of 408); the rest legitimately resolve to zero skills, and
  that is preferable to guessing. `techniques.test.ts` pins the words that
  look like methods but aren't — `sayur` ("vegetable", not boiled), `bakso`
  (a meatball), `soto` (a spice blend on fried rice).
- **`ASSERT` does not run on an absent `option<>` field.** This is the trap
  behind the cross-field check on `technique.kind`: an assert on
  `difficulty` catches a tool that wrongly has one and a value outside 1-5,
  but silently admits a *skill with no difficulty at all*. Put invariants
  about an optional field on a field that is always present, and define it
  after the one it reads — fields evaluate in definition order.
- **`DEFINE ... OVERWRITE` is additive.** Deleting a field from
  `schema.surql` does not delete it from the database; the SCHEMAFULL leftover
  then rejects writes that omit it. Renames need an explicit
  `REMOVE FIELD IF EXISTS`, and a dropped table a `REMOVE TABLE IF EXISTS`.
- **A field `DEFAULT` fires on create, not on a CONTENT replace.** `UPSERT ...
  CONTENT` rewrites the whole record, so a field the writer omits is NONE on
  the second run even though it defaulted happily on the first. This fails
  *only on re-seed*, which is a nasty shape: `surplus.recorded_at` has
  `DEFAULT time::now()` and seeded fine, then every later run died on
  "Expected `datetime` but found `NONE`". Set defaulted fields explicitly, or
  do not rely on the default.
- **…unless it is READONLY, where the rule inverts.** A `DEFAULT ... READONLY`
  field (`vendor.created_at`, `listing.created_at`) is *preserved* through a
  CONTENT replace that omits it — and **setting** it is what fails, with "Found
  changed value for field `created_at` ... but field is readonly". So the two
  kinds of defaulted field want opposite treatment in the same payload: restate
  a plain one, omit a readonly one. Restating a readonly field with an
  *unchanged* value is tolerated, which is what lets `vendor.owner` stay in the
  payload for the create-time permission check.
- **`upsert()` is a builder — the data goes in `.content()`.** `db.upsert(id,
  data)` looks like it should work and type-checks loosely, but the SDK takes
  one argument: the second is silently discarded, the record is written empty,
  and SCHEMAFULL then rejects it with a thoroughly misleading "Expected
  `string` but found `NONE`" naming a field that was right there in your
  object. Write `db.upsert(new RecordId(t, id)).content(data)`. The same shape
  applies to `insert`/`update`/`merge`.
- **`null` is not `NONE`.** SurrealDB's `option<number>` means `number | NONE`
  and rejects `NULL`, so `seed.ts` strips nulls out of the payload — our JSON
  uses `null` for "the source has no value", which is NONE's meaning.
- **Leave the SDK version check on.** It is on by default and costs ~0.1 ms
  per connect (measured), and the SDK supports `>= 2.1.0 < 4.0.0`, which
  covers the server we run — so there is nothing to suppress. Every
  `connect()` here used to pass `versionCheck: false`, which bought nothing
  and would have hidden a genuinely unsupported server. If one ever appears,
  `mapDbError` reports it as a version problem rather than "is SurrealDB
  running?".
- **v3 renamed `type::thing` to `type::record`.** Nothing here uses it, but
  older SurrealQL snippets you copy in will.
