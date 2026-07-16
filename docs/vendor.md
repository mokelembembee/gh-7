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

## Trends

Regional, because a glut is regional and a shop has one location. The board is
ordered by **the same `urgencyWeights` the cooks' search uses** — reused, not
re-derived. That is what makes it worth opening: the top of the board is not our
opinion about the vendor's market, it is literally what this app is telling every
cook in the region to cook this week.

From that, three things fall out for free:

- **`gaps`** — in surplus here, and you don't sell it. The actionable half.
- **`undercut`** — someone here is cheaper than you, and by how much.
- **`elsewhere`** — the same ingredient's floor in other regions.

`position` is `only_seller` rather than `cheapest` when you are alone, because
the floor includes your own price: a sole seller is trivially the cheapest, which
is true and useless.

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

The numbers are chosen so the view reproduces the old seeded surplus *exactly*:
the market vendors list at the file's prices, so each `min` is that price, and
Bu Tini prices above them where she overlaps — so she cannot move a floor. She
exists to make `vendor_count` and the undercut half of trends real without
changing anything a cook sees. (The ranker reads price and shelf life, never
quantity, so her stock is free of consequence there.)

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
| `/api/vendor/trends` | GET | the regional board |

`PUT`/`DELETE` are only reachable because `src/app/api/[[...slugs]]/route.ts`
exports them — Next.js routes by exported handler name, so a verb missing there
is a framework 405 that Elysia never sees.

```sh
curl -c v.jar -H 'content-type: application/json' \
  -d '{"username":"tani_jakarta","password":"demo-vendor-1234"}' \
  http://localhost:3000/api/auth/signin
curl -b v.jar http://localhost:3000/api/vendor/trends
```

## Testing

`bun test src/lib` covers the judgement: `expedition.test.ts` pins the shelf-life
guard (including that unknown fails open, and that `COURIERS` still matches the
schema's literal list) and `trends.test.ts` pins the board. Both are pure, which
is the half that can be pinned down — same split as `search.ts`.

## Known gaps

- **Courier transit times are invented** (above), and modelled per-courier when
  reality is per-lane. This is the one piece of demo data that currently *denies*
  a vendor something, which makes it the first to replace — surplus prices only
  rank, a wrong transit figure refuses a listing outright.
- **Nothing buys anything.** A cook can see the glut and the shop, but there is
  no order, no cart, no payment. Listings are an availability signal, not a
  storefront.
- **`location` is stored and never used.** It is a real `geometry<point>` so
  "shops near me" is a database question when someone wants it, but nothing asks
  yet — the region is doing all the work.
- **Regions are strings.** The shop form offers the two that exist; the schema
  only asserts shape, so a third market needs no migration but also nothing stops
  a typo becoming a market of one.
- **Prices have no history.** The view is a snapshot: today's floor, with no
  memory of last week's. Charting them needs snapshots to start accumulating.
