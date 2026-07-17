// Stages a drop with a room full of cooks already in it, so `bun dev` has the
// one screen this app is actually for.
//
//   bun scripts/demo-drop.ts [--orders 47] [--region JAKARTA]
//
// Deploy/dev tooling, like scripts/seed.ts and scripts/migrate.ts, and one of
// the only places root credentials are used. Root is required twice here and
// both are deliberate:
//
//   • `offer` is create/update/delete NONE for every user token (db/schema.surql
//     — who may open a drop is an unanswered product question). Root is the only
//     thing that can write one.
//   • The demo cooks' orders are written directly rather than by signing each
//     account in and POSTing. Root bypasses the `user = $auth.id` permission, so
//     47 orders is 47 upserts instead of 47 signups and 47 token exchanges.
//
// RE-RUNNABLE. Every record is written by a derived id — the same ids
// src/server/offers.ts derives — so a second run updates rather than stacking a
// second claim on the same drop. That is not a convenience: `count() AS orang`
// on the headline means PEOPLE only because (user, offer) is unique, and a seed
// that could double-write would be the first thing to make that number a lie.
import { RecordId, Surreal } from "surrealdb";

function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing environment variable ${name} (see .env.example)`);
    process.exit(1);
  }
  return value;
}

const url = need("SURREAL_URL");
const namespace = need("SURREAL_NAMESPACE");
const database = need("SURREAL_DATABASE");
const rootUser = need("SURREAL_ROOT_USER");
const rootPass = need("SURREAL_ROOT_PASS");

const arg = (flag: string, fallback: string): string => {
  const at = process.argv.indexOf(flag);
  return at !== -1 ? (process.argv[at + 1] ?? fallback) : fallback;
};

const ORDERS = Number(arg("--orders", "47"));
const REGION = arg("--region", "JAKARTA");
if (!Number.isInteger(ORDERS) || ORDERS < 1 || ORDERS > 500) {
  console.error("--orders must be an integer 1..500");
  process.exit(1);
}

const OFFER = "sabtu_kubis";

/**
 * A fixed-seed PRNG, so the demo is the same demo every time.
 *
 * Math.random() here would mean the number on the screen changed on every
 * re-seed, which is exactly the sort of thing that gets noticed from the front
 * row. mulberry32 — small, and its only requirement is repeatability.
 */
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = rng(20260718);
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
const between = (min: number, max: number, step = 0.05) =>
  Math.round((min + random() * (max - min)) / step) * step;

// The hero of the drop, and the reason it exists: JAKARTA is sitting on 1800kg
// of it (db/data/surplus.json). Everyone's box has some.
const HERO = "KUBIS";

// What else people put in. PAKCOY is in here on purpose and is the most
// interesting row in the whole demo: 3 days of shelf life against kubis's 14, so
// the moment one cook wants it the harvest clock jumps from -26h to -3h for any
// vendor who supplies it. That is the per-class scheduling rule falling out of
// FoodKeeper data rather than a rule anyone wrote. TOMAT earns its place too —
// its shelf life is NONE, which is the case that raises inside a view, and it is
// an ethylene producer, so Bu Tini's card gets a real packing warning.
const EXTRAS = ["WORTEL", "CABAI_KERITING", "SELADA", "PAKCOY", "TOMAT", "DAUN_BAWANG"] as const;

const NAMES = [
  "Siti", "Budi", "Dewi", "Agus", "Rina", "Joko", "Ayu", "Eko", "Fitri", "Hadi",
  "Indah", "Yusuf", "Lestari", "Bambang", "Nur", "Rizki", "Sari", "Tono", "Wati", "Zainal",
] as const;

const db = new Surreal();
try {
  await db.connect(url, { authentication: { username: rootUser, password: rootPass } });
  await db.use({ namespace, database });

  // What this region actually sells, and at what. Read rather than hardcoded:
  // the order's rupiah must agree with the price src/server/offers.ts would have
  // charged, or the farmer's total is fiction. Same `surplus` view, same floor.
  const [priceRows] = await db.query<[{ ingredient: RecordId; price_idr_per_kg: number }[]]>(
    "SELECT ingredient, price_idr_per_kg FROM surplus WHERE region = $region",
    { region: REGION },
  );
  const prices = new Map(
    (priceRows ?? []).map((row) => [String(row.ingredient.id), row.price_idr_per_kg]),
  );
  if (!prices.has(HERO)) {
    console.error(
      `${REGION} has no ${HERO} in the surplus view — run \`bun run db:seed\` first, ` +
        `or pass a --region that has stock.`,
    );
    process.exit(1);
  }
  const extras = EXTRAS.filter((id) => prices.has(id));

  // Saturday 08:00 local (WIB = UTC+7), the drop everything is scheduled against.
  const dropAt = new Date("2026-07-18T01:00:00Z");

  await db.upsert(new RecordId("offer", OFFER)).content({
    title: "Masak kubis bareng",
    region: REGION,
    drop_at: dropAt,
    pickup_point: "Titik Kumpul Dago",
    status: "open",
    // created_at omitted: READONLY, preserved across a CONTENT replace, and
    // setting it is what raises. Same as vendor/listing — see src/server/vendor.ts.
  });

  let totalKubis = 0;
  let totalRupiah = 0;
  const keepOrders: RecordId[] = [];
  const keepLines: RecordId[] = [];

  for (let i = 0; i < ORDERS; i++) {
    const uid = `demo_cook_${String(i + 1).padStart(3, "0")}`;
    await db.upsert(new RecordId("user", uid)).merge({
      name: `${pick(NAMES)} ${String.fromCharCode(65 + (i % 26))}.`,
      role: "client",
    });

    // Everyone takes cabbage; about a third take one other thing, a few take two.
    const box: { ingredient: string; qtyKg: number }[] = [
      { ingredient: HERO, qtyKg: between(0.5, 2.0) },
    ];
    const extraCount = random() < 0.33 ? 1 : random() < 0.12 ? 2 : 0;
    for (let n = 0; n < extraCount; n++) {
      const ingredient = pick(extras);
      if (box.some((line) => line.ingredient === ingredient)) continue;
      box.push({ ingredient, qtyKg: between(0.1, 0.5) });
    }

    const priced = box.map((line) => ({
      ...line,
      // Round exactly where src/server/offers.ts rounds. Rupiah is an int all the
      // way down and 0.3 × 4000 is not 1200 in binary floating point.
      priceIdr: Math.round(line.qtyKg * prices.get(line.ingredient)!),
    }));
    const totalPrice = priced.reduce((sum, line) => sum + line.priceIdr, 0);
    const servings = 2 + Math.floor(random() * 5);

    // The same derived ids src/server/offers.ts uses — get these wrong and the
    // demo cooks' orders are invisible to the app that is supposed to own them.
    const order = new RecordId("order", `${uid}_${OFFER}`);
    keepOrders.push(order);
    await db.upsert(order).content({
      user: new RecordId("user", uid),
      offer: new RecordId("offer", OFFER),
      servings,
      total_price: totalPrice,
    });

    for (const line of priced) {
      const id = new RecordId("order_line", `${uid}_${OFFER}_${line.ingredient}`);
      keepLines.push(id);
      await db.upsert(id).content({
        order,
        user: new RecordId("user", uid),
        offer: new RecordId("offer", OFFER),
        ingredient: new RecordId("ingredient", line.ingredient),
        qty_kg: line.qtyKg,
        price_idr: line.priceIdr,
      });
    }

    totalKubis += priced.find((line) => line.ingredient === HERO)!.qtyKg;
    totalRupiah += totalPrice;
  }

  // Prune a previous, larger run. Without this, dropping --orders from 47 to 10
  // leaves 37 ghosts in the aggregate and the headline never goes down — the
  // failure mode being that the number only ever looks right.
  const [prunedLines] = await db.query<[unknown[]]>(
    "DELETE order_line WHERE offer = $offer AND id NOT IN $keep RETURN BEFORE",
    { offer: new RecordId("offer", OFFER), keep: keepLines },
  );
  const [prunedOrders] = await db.query<[unknown[]]>(
    "DELETE order WHERE offer = $offer AND id NOT IN $keep RETURN BEFORE",
    { offer: new RecordId("offer", OFFER), keep: keepOrders },
  );

  // Read the answer back out of the views rather than trusting the arithmetic
  // above. These are the exact rows the vendor dashboard renders, so if this
  // disagrees with what was written, the demo is broken now and not at 09:00.
  const [headline, demand] = await db.query<
    [
      { orang: number; porsi: number; rupiah: number }[],
      { ingredient: RecordId; qty_kg: number; orang: number }[],
    ]
  >(
    `SELECT orang, porsi, rupiah FROM offer_headline WHERE offer = $offer;
     SELECT ingredient, qty_kg, orang FROM demand WHERE offer = $offer ORDER BY qty_kg DESC;`,
    { offer: new RecordId("offer", OFFER) },
  );

  const head = headline?.[0];
  console.log(`\noffer:${OFFER} — "Masak kubis bareng" — ${REGION}`);
  console.log(`  drop ${dropAt.toISOString()} (Sabtu 08:00 WIB) — Titik Kumpul Dago`);
  if (prunedOrders.length || prunedLines.length) {
    console.log(`  pruned ${prunedOrders.length} order, ${prunedLines.length} line from a prior run`);
  }
  console.log(`\nheadline (from offer_headline):`);
  console.log(`  ${head?.orang} orang · ${head?.porsi} porsi · Rp${head?.rupiah?.toLocaleString("id-ID")}`);
  console.log(`\ndemand (from demand):`);
  for (const row of demand ?? []) {
    console.log(
      `  ${String(row.ingredient.id).padEnd(16)} ${row.qty_kg.toFixed(2).padStart(7)} kg   ${row.orang} orang`,
    );
  }

  // Arithmetic, checked — not the status. The whole reason this file prints
  // anything: an aggregation bug here returns OK with a plausible number, and
  // the only way to catch it is to compare against a total counted a different
  // way. (This is exactly how the un-flattened GROUP BY would have been caught.)
  const kubisRow = (demand ?? []).find((row) => String(row.ingredient.id) === HERO);
  const drift = Math.abs((kubisRow?.qty_kg ?? 0) - totalKubis);
  console.log(
    `\ncheck: ${HERO} view=${kubisRow?.qty_kg.toFixed(3)} written=${totalKubis.toFixed(3)} ` +
      `drift=${drift.toExponential(1)} ${drift < 1e-6 ? "OK" : "*** MISMATCH ***"}`,
  );
  console.log(
    `check: headline rupiah=${head?.rupiah} written=${totalRupiah} ` +
      `${head?.rupiah === totalRupiah ? "OK" : "*** MISMATCH ***"}`,
  );
  console.log(`check: headline orang=${head?.orang} expected=${ORDERS} ${head?.orang === ORDERS ? "OK" : "*** MISMATCH ***"}`);
} finally {
  await db.close().catch(() => {});
}
