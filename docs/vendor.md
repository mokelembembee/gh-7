# The vendor side

A vendor (`user.role = 'tenant'`) owns a **shop**, and a shop holds **stock**:
one ingredient, a price, a quantity, a region. That is the whole model, and it
is load-bearing — **the region's surplus is nothing more than its shops' stock,
grouped**.

```
listing (vendor's stock) ──group by region+ingredient──> surplus (view)
                                                             │
                                                             ▼
                                            src/lib/search.ts ranks recipes
                                                             │
                                                             ▼
                                                    what cooks are shown
```

So a vendor dropping their kubis price, or pausing their daun bawang, changes
what every cook in that region is told to cook. That is not a side effect; it is
the point.

## Why surplus stopped being a table

`db/data/surplus.json` used to seed `surplus` directly, and every file that
touched it said the same thing: *wire it to a market feed before anyone relies on
the ranking.* There was never going to be such a feed. USDA and FoodKeeper
describe food in general; nothing publishes what Pasar Induk has a glut of this
week, because a glut is not a published fact — **it is what it looks like when
many shops in one region are all sitting on the same vegetable.** The people
holding the stock were always the only possible source.

`surplus` is therefore a SurrealDB computed view (`DEFINE TABLE ... AS SELECT`)
over `listing`. SurrealDB maintains it incrementally — a price edit updates the
region, the last listing going away removes the row — and backfills at definition
time, so migrate/seed order does not matter. Nothing writes to it; writes go to
`listing`.

The aggregate is `math::min(price)`, `math::sum(quantity)`, `count()`:

- **MIN price, not average.** It is the price a cook would actually pay, and the
  ranker reads cheap as the signal of a glut. An average describes a market
  nobody can buy in. One vendor undercutting cannot manufacture a glut on its
  own, because `quantity` and `vendor_count` are what say how much glut exists.
- **`vendor_count`** — one shop with 900kg is not the same story as nine with
  100kg each.

## The three rules that keep the view honest

**One row per (region, ingredient).** Guaranteed structurally by grouping on
exactly those two, which is what the old `surplus_region_ingredient UNIQUE` index
used to assert. This matters more than it looks: `urgencyWeights`
(`src/lib/search.ts`) keys a Map by ingredient, so a duplicate row would
overwrite while still inflating the divisor — every weight in the region silently
wrong, with nothing to notice it.

**Shelf life hangs off `ingredient`, not `listing`.** FoodKeeper describes
cabbage, not this vendor's cabbage. Putting it on the listing would let two
vendors disagree and split the group in two, breaking the rule above. It is also
why the view does not aggregate it: `math::min` **raises** on the ingredients
that legitimately have none (tomat, in the demo data), and because a view's error
propagates back to the source write, that would reject a vendor's `CREATE` with a
message naming a function they never called.

**`region` is copied onto the listing.** The view is maintained when a *listing*
changes, so it would not notice a vendor editing their region either way — a
write to every listing is needed regardless. `setVendor` owns that fan-out.

## Expedition

A shop declares couriers (`src/lib/expedition.ts`); a listing carries the subset
that can reach a buyer **before the food dies**. `transitDays < shelfLifeDays`,
strictly — produce that spends its last day in transit arrives on the day it
expires, which is not a delivery anyone wants.

| | transit | |
|---|---|---|
| Ambil sendiri / Instan | 0 | pickup, or an ojek across town |
| Sameday | 1 | |
| JNE / J&T / SiCepat Reguler | 3 | |
| Kargo | 7 | cheap per kg, days on the road |

> **The names are real; the transit column is not.** Those figures are
> hand-written estimates — no rate card was read and no courier API is called —
> exactly like the prices in `db/data/surplus.json`. Since shelf life *is* real
> (FoodKeeper), the guard multiplies a measured number by an invented one, and
> only the invented one decides the verdict. Get them from the couriers before a
> vendor is told their pakcoy cannot ship.
>
> They are also wrong in a way a better number would not fix: **real transit is
> per-lane, not per-courier.** JNE Reguler within Jakarta is about a day; Jakarta
> to Makassar is three to five. A scalar per courier is pessimistic on short lanes
> (blocking a delivery that would have been fine) and optimistic on long ones —
> the dangerous direction. `vendor.region` and `vendor.location` are already
> stored, so the honest model is a lane table keyed origin→destination; that is
> the same lookup that would make "shops near me" work.

The rule earns its keep on real data: Pasar Induk declares JNE Reguler and it
appears on their kubis (14 days) but **not** their pakcoy (3 days). Bu Tini, a
warung with no courier contract, ships only pickup and instan — which is exactly
why she can still sell pakcoy at all.

Two consequences worth knowing:

- **A listing with no viable courier is refused** (`ASSERT array::len > 0`), by
  the API with a reason and by the schema as a backstop. Stock nobody can receive
  is not stock.
- **Narrowing your couriers can be refused too.** Dropping Instan when your
  pakcoy can only go by Instan would strand it, so `setVendor` refuses and names
  the stock rather than silently pausing someone's inventory.

**Unknown shelf life fails OPEN**, and this is deliberately the opposite of the
unknown-*diet* rule in `search.ts`, which fails closed. The difference is what
being wrong costs and who knows better: a missing FoodKeeper row is a gap in a US
dataset, not a claim that the food is fragile — and the ingredients it misses are
mostly hardy aromatics that ship fine. Blocking a lemongrass seller from using
kargo on the strength of a dataset that never covered lemongrass would be
inventing a rule. The UI says so on the listing rather than pretending to know.

## Drops, and the demand board

Surplus tells cooks what to cook. A **drop** (`offer`) is where that advice turns
into a quantity someone can harvest against — one region, one date, one pickup
point. Cooks claim a share (`order` + `order_line`), and the vendor reads the
total.

```
order_line ──group by offer+ingredient──> demand (view) ─┐
order      ──group by offer────────────> offer_headline ─┴─> GET /vendor/demand
```

That closes the loop `listing → surplus → search` opens: 200 people each wanting
300g is not a customer, it is 200 problems. Pooled against one date it is 60kg
and one trip.

### The aggregate is public; the orders are not

`order` and `order_line` are `WHERE user = $auth.id` — **a vendor cannot read a
single one of them.** What a named person is cooking on Saturday is nobody's
business, least of all a stranger who sells cabbage.

So the obvious implementation is a trap. `SELECT ... FROM order WHERE offer = $x`,
run as the vendor, does not error and does not return a small answer — it returns
**zero, with status OK, forever.**

`demand` and `offer_headline` are what make the screen possible at all: a view's
rows are materialised by the engine as part of the source write, so reading one
checks only the **view's** permissions. Verified rather than assumed — a vendor
reads `[]` from `order_line` and the full aggregate from `demand` in the same
session. The farmer learns 47 people are cooking their kubis without learning the
name of one of them.

### Lines are rows, not an array on the order

The tempting shape is `order.box = [{ingredient, qty, price}, ...]`. Aggregating
an array field means flattening it in **every** query, and nothing stops you
forgetting:

```surql
-- Returns status:OK. And `total: 0`, and one row per distinct box SHAPE.
SELECT ingredient, math::sum(qty) AS total
FROM (SELECT VALUE box FROM order WHERE offer = $offer) GROUP BY ingredient;
```

Confirmed on 3.2.1. No error, no warning, a plausible-looking answer — the kind
of bug that ships. As rows, the problem does not exist: `demand` aggregates them
the way `surplus` aggregates `listing`, natively and incrementally.

### `count()` means people, and only because of two indexes

`order_user_offer UNIQUE` (one order per person per drop) and
`order_line_order_ingredient UNIQUE` (one line per ingredient per order) are what
make `count()` a headcount rather than a row count. Drop either and the number is
the same integer right up until someone orders twice, at which point it is quietly
a lie on the one screen this app exists to show. Re-ordering **updates**; the ids
are derived from those same pairs (`src/server/offers.ts`), so a double tap is one
claim.

### The harvest clock is a `max`, and it is not in the view

Two independent reasons it lives in `src/lib/harvest.ts` and not in SurrealQL:

**It would raise.** Offsets derive from `shelf_life_days`, which is legitimately
`NONE` for part of the catalog (tomat), and `math::min`/`max` raise on `NONE` —
and a view's error propagates back to the *source* write. The clock would reject a
cook's order with a message naming a function they never called. Same trap the
surplus view documents above.

**The sign is a trap.** "The most fragile item sets the harvest time" is true and
it means `max`, because offsets are **negative**: kubis at `-26` may be pulled the
day before and keeps; pakcoy at `-3` must not leave the ground until the morning.
Each is the *earliest* that item may be cut, so one harvest cannot start before
the tightest constraint — and `-3` is **later** than `-26`, so the tightest is the
greatest.

`min` is the natural thing to write and wrong in the worst available way:
`min(-26, -3) = -26` picks the most *durable* item, schedules the box a day early,
and wilts the pakcoy it was meant to protect. It never raises, and every box
holding anything durable returns that same `-26` — so the fragile case, the only
case the rule exists for, is exactly the one that silently stops mattering.

On the demo drop it earns itself: 1.25kg of pakcoy moves a 57kg cabbage harvest
from *Jumat 06.00* to **Sabtu 05.00**. The card says why, because otherwise it
reads as a bug.

> **The bands are ours; the shelf life is FoodKeeper's.** `harvestOffsetHours`
> maps days→hours in three coarse bands — a judgement, not a measurement, and
> coarse on purpose because the source has no finer precision to offer. Same class
> of invented number as the transit column above. The ethylene lists are the same:
> short and conservative, because a wrong pair costs the card's credibility, and
> the card is the only thing on the screen telling someone how to do their job.
>
> Note the folklore trap this avoids: **selada reads as fragile and is 14 days** in
> FoodKeeper, same as kubis. Any rule that hardcodes a guess per ingredient rather
> than reading `shelf_life_days` gets it backwards. The genuinely fragile one here
> is pakcoy, at 3.

### Polled, not live

`GET /vendor/demand?offer=:id`, every 4s. `LIVE SELECT` is unavailable over the
HTTP `/sql` endpoint the SDK talks (`src/server/db.ts`), and `demand` is
incrementally maintained, so a poll is one indexed read of a handful of rows.
Nobody watching can tell.

> **Check the numbers, not the status.** Every failure mode in this subsystem
> returns `OK`. `bun scripts/demo-drop.ts` exists partly to print the view's
> answer next to a total counted a different way — that arithmetic check is what
> caught a `LET` statement silently eating the demand rows, while the headline
> above it kept rendering 47 orang and the screen looked alive.

## Buying from a shop

`/market` — pick a region's shop, fill a basket, choose a courier, buy. This is
the half that used to be a Known gap: *"listings are an availability signal, not
a storefront."*

```
purchase_line ──group by listing──> sold (view)
                                      │
listing.quantity_kg ──── minus ───────┴──> what is actually buyable
```

**One shop per purchase**, because a courier and a pickup point belong to a shop.
A basket spanning two shops is two deliveries wearing one coat.

### The opposite trade-off to a drop

|  | drop (`offer`/`order`) | purchase |
| --- | --- | --- |
| against | a **region** | one **shop** |
| who reads it | nobody — only the `demand` aggregate | **both parties** |
| whose stock | undecidable — two shops sell kubis | exact — it names the listing |

A purchase has to name a buyer: somebody hands somebody else a bag. So `purchase`
is the one table where a vendor may read a row about a cook, and `FOR select
WHERE user = $auth.id OR vendor.owner = $auth.id` says so out loud.

### `qty_committed` had to be a view, not a column

The obvious design is a counter on `listing` that the buy endpoint increments.
**It is unimplementable here.** `listing` is `FOR update WHERE vendor.owner =
$auth.id` and the buyer is not the vendor; the write is silently denied (empty
result, status OK) and stock never moves. There is no service credential to do it
with either ([auth.md](auth.md)) — which is the architecture working. So `sold`
is a view over `purchase_line`, `qty_remaining` is `quantity_kg` minus it, and
**nothing ever writes it** — the property the original spec asked for, reached by
making it unrepresentable rather than by remembering not to.

Every line counts, delivered ones included: delivered produce is gone, so it is
not available. A withdrawn purchase deletes its lines, so it leaves on its own —
which is why `status` has no `'cancelled'`, and why status is not denormalised
onto the line (the view rebuilds on a LINE write, so a confirmation would never
reach it).

### The price is an ASSERT, not a check

The API computes the price too, and that is a courtesy. The user's own token
talks to the database, so anyone holding one can POST straight past
`src/server/market.ts` — without the schema, *100kg of kubis for Rp1* is a valid
write.

```surql
DEFINE FIELD price_idr ON purchase_line TYPE int READONLY
    ASSERT $value = math::round(qty_kg * listing.price_idr_per_kg);
```

It traverses to the listing and recomputes. Verified on 3.2.1: the honest line
lands, the Rp1 line is **rejected by the database**, and — because the field is
READONLY and an ASSERT only runs on write — a vendor raising their price
afterwards does **not** rewrite what someone already paid. A sale is what it was
on the day. The courier is asserted the same way (`purchase.courier IN
listing.couriers`), so the shelf-life guard now applies to the *buy*: pakcoy by
JNE Reguler is refused by the schema, not by a code path someone can skip.

### The fragile item decides the delivery, too

One purchase, one courier, so the courier must beat **every** line's shelf life —
the intersection of the lines' courier sets, which is the set belonging to the
most fragile thing in the bag. Exactly the harvest clock's rule, one table over.

It cannot come back empty, and that is structural rather than lucky: each line's
set is the vendor's own couriers filtered by shelf life, so the sets are *nested*,
not merely overlapping — the shortest-lived line's set is a subset of every
other's. Verified in the UI: one 0.25kg pakcoy in a kubis basket removes JNE
Reguler and says why (*"Cuma pengiriman cepat — pakcoy tidak tahan lama"*).

> **UPSERT CHECKS THE `update` PERMISSION, EVEN WHEN CREATING.** `purchase_line`
> is `FOR update NONE` (a sale is immutable), and every `db.upsert()` came back
> `undefined` — denied, no error, status OK. The purchase landed and its lines
> silently did not: a receipt for nothing, and stock never committed. `create()`
> is fine with the identical body. Only `wrote()` turned it into a 403 instead of
> a cheerful 200. Idempotency therefore keys on a client uuid and returns the
> existing purchase, rather than leaning on upsert.

> **The stock check is advisory, not a lock.** `remainingKg` is read before the
> write, so two cooks racing for the last 5kg can both be told yes. The honest
> fixes are a transaction around check-and-write, or accepting oversell and
> letting the vendor decline. Fine for a demo; know it before it is not one.

## Who may open a shop

**By default, anyone signed in.** `VENDOR_REQUIRE_TENANT_ROLE=true` narrows it to
accounts that signed up as a `tenant`:

```surql
FOR create WHERE ({{VENDOR_ROLE_GATE}}) AND owner = $auth.id
--                 $auth.id != NONE       (default)
--                 $auth.role = 'tenant'  (VENDOR_REQUIRE_TENANT_ROLE=true)
```

Open is the default because the strict gate is close to unusable today: a Google
account is hardcoded to `client` by the `AUTHENTICATE` clause and `user.role` is
`FOR update NONE` forever after, so with the role required, **no Google user can
ever sell** and password signup is the only door. Turn it on when there is real
onboarding to gate it behind.

`owner = $auth.id` is **not** part of the toggle and never relaxes. It is what
stops anyone opening a shop in a stranger's name and then selling in it via the
listing permissions. The role gate asks *who may sell*; this asks *whose shop it
is*, and only the first is a policy question. Likewise `listing` gates on
`vendor.owner = $auth.id` — nobody prices another shop's stock in either mode.

### The gate lives in the database, and that is not incidental

`{{VENDOR_ROLE_GATE}}` is substituted into the schema by `scripts/migrate.ts`, so
**changing the env means re-running `bun run db:migrate`.** Flipping it alone
changes only the wording of the refusal.

This is not ceremony. Per [auth.md](auth.md) the app holds no standing
credentials — the user's own record-access token is what talks to SurrealDB — so
the database is the only place a rule is *enforced*, and `mayOpenShop` in
`src/server/vendor.ts` is a courtesy that turns a silent denial into a sentence.
Verified by letting the two disagree: with the schema strict and the server's env
still open, the API waved a client through and **the database refused anyway**.
That is the property worth having, and it is why the drift is survivable rather
than a hole.

Existing shops survive a lockdown: `FOR update, delete` checks ownership only, so
turning the gate on stops new shops without orphaning the ones already open.

> `user.role` is now a **hint, not a permission**, in the default mode. It still
> decides where sign-in lands you (a tenant goes to their shop, a cook to the
> chat), but it gates nothing.

> **A SurrealDB permission denial is a silent no-op.** It returns an empty result
> with status OK — it does not raise. Service code that does not check will report
> success for a write that never happened. Every mutation in `src/server/vendor.ts`
> routes through `wrote()` for exactly this reason; the type checker cannot catch
> it, because "denied" and "fine" have the same static shape.

## Demo shops

`bun run db:seed` creates three, from `db/data/surplus.json`. They exist so
`bun dev` has a vendor you can log into:

| | | |
|---|---|---|
| `tani_jakarta` | Pasar Induk Kramat Jati | JAKARTA — all 8 rows, at the file's prices |
| `tani_bandung` | Pasar Induk Caringin | BANDUNG — all 4 rows |
| `bu_tini` | Sayur Segar Bu Tini | JAKARTA — 3 rows at +20%, pickup/instan only |

Password `demo-vendor-1234` (override with `DEMO_VENDOR_PASSWORD`). **These are
real tenant accounts with a known password — do not seed them anywhere public.**

## The demo drop

`bun scripts/demo-drop.ts [--orders 47] [--region JAKARTA]` stages
`offer:sabtu_kubis` with a room already in it, so `bun dev` has a harvest board
worth looking at. Re-runnable (derived ids, and it prunes a previous larger run),
fixed-seed random so the number on screen is the same number every time.

It reads prices from the `surplus` view rather than hardcoding them, so a demo
order's rupiah agrees with what `src/server/offers.ts` would have charged — and
it prints the views' answer next to a hand-counted total, because everything here
fails with status `OK`.

The box mix is chosen to exercise the three cases that break naive
implementations, all from real catalog data:

- **pakcoy** (3 days) — drags the clock to `-3h` against kubis's `-26h`
- **tomat** (`shelf_life_days` = `NONE`) — the case that raises inside a view
- **tomat + leaves** — a real ethylene pair, so Bu Tini's card gets a real warning

The two Jakarta shops read the same drop differently, which is the vendor-scoping
working: Pasar Induk supplies all 7 lines; Bu Tini sees only kubis, pakcoy and
tomat, because `WHERE ingredient IN $mine` is the *shop's own listings*. A Bandung
shop asking for a Jakarta drop is refused outright — `IN $mine` is an ingredient
filter and was never a regional one.

Demo cooks are seeded as `user:demo_cook_NNN` with **no password** — they exist to
be counted, not to log in.

The numbers are chosen so the view reproduces the old seeded surplus *exactly*:
the market vendors list at the file's prices, so each `min` is that price, and
Bu Tini prices above them where she overlaps — so she cannot move a floor. She
exists to make `vendor_count` real, and to give Jakarta a second seller of the
same ingredient, without changing anything a cook sees. (The ranker reads price
and shelf life, never quantity, so her stock is free of consequence there.)

That second seller is not decoration: she is why "who commits this stock?" is a
real question rather than a rhetorical one — see Known gaps.

Re-seeding prunes **only within the demo shops** — scoped by owner, not a
`NOT IN $keep` over the whole table. This table holds real users' inventory, and
a prune that reached a live vendor's stock would delete their shop for the crime
of not being in a JSON file.

## API

| Route | Method | |
| --- | --- | --- |
| `/api/vendor/me` | GET | `{vendor, role}` — vendor is null before they open one |
| `/api/vendor/me` | PUT | create/update the shop; fans out region + couriers |
| `/api/vendor/listings` | GET | this shop's stock |
| `/api/vendor/listings/:ingredient` | PUT | upsert one line (idempotent) |
| `/api/vendor/listings/:ingredient` | DELETE | |
| `/api/vendor/demand` | GET | `?offer=:id` — the harvest board for one drop |
| `/api/offers` | GET | `?region=X` — open drops |
| `/api/offers/:id/order` | GET/PUT/DELETE | a cook's own claim on a drop |
| `/api/market` | GET | `?region=X` — shops and what they have left |
| `/api/market/purchases` | GET/POST | this cook's purchases; buy a basket |
| `/api/market/purchases/:id` | DELETE | withdraw, while still pending |
| `/api/vendor/sales` | GET | the shop's worklist, pending first |
| `/api/vendor/sales/:id` | PATCH | confirm / deliver |

`PUT`/`PATCH`/`DELETE` are only reachable because `src/app/api/[[...slugs]]/route.ts`
exports them — Next.js routes by exported handler name, so a verb missing there
is a framework 405 that Elysia never sees. `PATCH` was added for
`/vendor/sales/:id` and cost exactly one line there; the symptom without it is an
empty body and no error anywhere.

```sh
curl -c v.jar -H 'content-type: application/json' \
  -d '{"username":"tani_jakarta","password":"demo-vendor-1234"}' \
  http://localhost:3000/api/auth/signin
curl -b v.jar 'http://localhost:3000/api/vendor/demand?offer=sabtu_kubis'
```

## Testing

`bun test src/lib` covers the judgement: `expedition.test.ts` pins the shelf-life
guard (including that unknown fails open, and that `COURIERS` still matches the
schema's literal list) and `harvest.test.ts` pins the drop clock — most usefully
that one fragile item drags an otherwise durable box to `-3h`, which is the case
`math::min` silently gets backwards. Both are pure, which is the half that can be
pinned down — same split as `search.ts`.

## Known gaps

- **Courier transit times are invented** (above), and modelled per-courier when
  reality is per-lane. This is the one piece of demo data that currently *denies*
  a vendor something, which makes it the first to replace — surplus prices only
  rank, a wrong transit figure refuses a listing outright.
- **Nothing takes money.** A purchase is a claim, not a payment: there is no
  gateway, no invoice, no settlement. `status` walks pending -> confirmed ->
  delivered on the vendor's say-so, and the rupiah changes hands off-app, exactly
  as it does at a warung today. That is a deliberate stopping point, not an
  oversight — but nothing here should be described to anyone as a checkout.
- **`surplus.quantity_kg` is gross.** It sums `listing.quantity_kg` and so counts
  stock that is already sold, because a computed view cannot join to another one
  (`sold` groups `purchase_line`, `surplus` groups `listing`). Nothing ranks on
  quantity, so it misleads nobody today; it would the moment anything did.
- **Oversell is possible.** The stock check is a read before a write, not a lock —
  see the note above.
- **Nothing cascades off a deleted user.** `order.user` and `purchase.user` are
  record links with no cleanup behind them, so a deleted account's orders linger
  and keep counting as a person in `offer_headline.orang` — the one number this
  whole screen rests on. Unreachable today (there is no account deletion), but
  the `AUTHENTICATE` clause does contemplate deleted users, and `SELECT ... FROM
  order WHERE user.username = $x` cannot find them afterwards to clean up:
  the link resolves to NONE and the `WHERE` matches nothing. The sweep that works
  is `DELETE order WHERE user.id = NONE`. Whatever adds account deletion owns
  this.
- **`location` is stored and never used.** It is a real `geometry<point>` so
  "shops near me" is a database question when someone wants it, but nothing asks
  yet — the region is doing all the work.
- **Regions are strings.** The shop form offers the two that exist; the schema
  only asserts shape, so a third market needs no migration but also nothing stops
  a typo becoming a market of one.
- **Prices have no history.** The view is a snapshot: today's floor, with no
  memory of last week's. Charting them needs snapshots to start accumulating.
