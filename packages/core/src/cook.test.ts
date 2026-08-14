// bun test src/lib
//
// The room's hard filter. `pooledPrefs` is the only thing standing between a
// member's allergy and the dish Myster hands their group, so it is pinned here
// the way expedition.ts and search.ts are — pure input, pure output, no Stream
// and no database.
import { expect, test } from "bun:test";
import {
  claimedItems,
  formatRupiah,
  IDLE_SESSION,
  isBubbleLive,
  patunganCovered,
  patunganShares,
  pooledPrefs,
  rupiahDigits,
  readSession,
  setProgress,
  type CookSession,
  type MemberConstraints,
  type Patungan,
  type RecipeSet,
  type UnlockedRecipe,
} from "./cook";
import { DEFAULT_PREFS, reject, type Prefs, type SearchIngredient } from "./search";

const session = (constraints: Record<string, MemberConstraints>): CookSession => ({
  ...IDLE_SESSION,
  state: "waiting_inputs",
  constraints,
});

const profile = (over: Partial<Pick<Prefs, "skillLevel" | "tools" | "region">> = {}) => ({
  skillLevel: DEFAULT_PREFS.skillLevel,
  tools: DEFAULT_PREFS.tools,
  ...over,
});

// --- avoid: union ----------------------------------------------------------

test("one member's allergy is the whole room's", () => {
  const pooled = pooledPrefs(
    session({
      ana: { diet: "bebas", avoid: ["KACANG_TANAH"] },
      budi: { diet: "bebas", avoid: [] },
    }),
  );
  expect(pooled.avoid).toEqual(["KACANG_TANAH"]);
});

test("avoid unions across members and dedupes", () => {
  const pooled = pooledPrefs(
    session({
      ana: { diet: "bebas", avoid: ["UDANG", "KACANG_TANAH"] },
      budi: { diet: "bebas", avoid: ["UDANG"] },
      citra: { diet: "bebas", avoid: ["SANTAN"] },
    }),
  );
  expect([...pooled.avoid].sort()).toEqual(["KACANG_TANAH", "SANTAN", "UDANG"]);
});

// --- diet: strictest -------------------------------------------------------

test("one vegan makes the room's dish vegan", () => {
  const pooled = pooledPrefs(
    session({
      ana: { diet: "vegan", avoid: [] },
      budi: { diet: "bebas", avoid: [] },
      citra: { diet: "bebas", avoid: [] },
    }),
  );
  expect(pooled.diet).toBe("vegan");
});

test("the strictest of several non-bebas diets wins", () => {
  const pooled = pooledPrefs(
    session({
      ana: { diet: "pescatarian", avoid: [] },
      budi: { diet: "vegetarian", avoid: [] },
    }),
  );
  expect(pooled.diet).toBe("vegetarian");
});

test("a member answering bebas for tonight does not impose their profile", () => {
  // The escape hatch: someone who'd rather not make three friends cook vegan
  // says so per-cook, and it never touches their stored prefs.
  expect(pooledPrefs(session({ ana: { diet: "bebas", avoid: [] } })).diet).toBe("bebas");
});

// --- silence is not a constraint -------------------------------------------

test("a room where nobody has answered filters nothing", () => {
  expect(pooledPrefs(IDLE_SESSION)).toEqual(DEFAULT_PREFS);
});

test("a session predating constraints filters nothing", () => {
  // A group mid-cook when this shipped has no `constraints` field at all.
  const old: CookSession = { state: "waiting_inputs", pantry: { ana: ["KUBIS"] }, got: [] };
  expect(pooledPrefs(old)).toEqual(DEFAULT_PREFS);
});

// --- skill: max, not min ---------------------------------------------------

test("the room cooks at its best cook's level, not its worst", () => {
  const pooled = pooledPrefs(session({}), {
    ana: profile({ skillLevel: 1 }),
    budi: profile({ skillLevel: 4 }),
  });
  expect(pooled.skillLevel).toBe(4);
});

test("a room of beginners is a beginner room", () => {
  const pooled = pooledPrefs(session({}), {
    ana: profile({ skillLevel: 1 }),
    budi: profile({ skillLevel: 1 }),
  });
  expect(pooled.skillLevel).toBe(1);
});

// --- tools: union, but only once everyone has declared ----------------------

test("tools union across a shared kitchen", () => {
  const pooled = pooledPrefs(session({}), {
    ana: profile({ tools: ["OVEN"] }),
    budi: profile({ tools: ["BLENDER", "OVEN"] }),
  });
  expect([...(pooled.tools ?? [])].sort()).toEqual(["BLENDER", "OVEN"]);
});

test("one undeclared member turns the tool filter off entirely", () => {
  // null is "we haven't said", NOT "we own none" — the distinction Prefs.tools
  // exists to keep. Getting this backwards deletes every oven dish from a room
  // containing one new account.
  const pooled = pooledPrefs(session({}), {
    ana: profile({ tools: ["OVEN"] }),
    budi: profile({ tools: null }),
  });
  expect(pooled.tools).toBeNull();
});

test("a room that owns no tools is not the same as a room that hasn't said", () => {
  const pooled = pooledPrefs(session({}), {
    ana: profile({ tools: [] }),
    budi: profile({ tools: [] }),
  });
  expect(pooled.tools).toEqual([]);
});

// --- region: plurality, and a tie is nowhere -------------------------------
//
// This is what decides whether the cook ranks on the region's glut at all, so
// "no answer" and "a wrong answer" are very different failures: the first drops
// the surplus term and ranks on the pantry, the second sends a Jakarta kitchen
// Bandung's surplus.

test("a room that agrees where it is gets that region", () => {
  const pooled = pooledPrefs(session({}), {
    ana: profile({ region: "JAKARTA" }),
    budi: profile({ region: "JAKARTA" }),
  });
  expect(pooled.region).toBe("JAKARTA");
});

test("the room is where most of it is", () => {
  const pooled = pooledPrefs(session({}), {
    ana: profile({ region: "JAKARTA" }),
    budi: profile({ region: "JAKARTA" }),
    citra: profile({ region: "BANDUNG" }),
  });
  expect(pooled.region).toBe("JAKARTA");
});

test("an evenly split room is nowhere", () => {
  // Not "pick one" — there is no dish that is near both, and weighing Jakarta's
  // glut for a room half in Bandung would be inventing a nearby nobody has.
  const pooled = pooledPrefs(session({}), {
    ana: profile({ region: "JAKARTA" }),
    budi: profile({ region: "BANDUNG" }),
  });
  expect(pooled.region).toBeUndefined();
});

test("a later region overtaking a tie still wins", () => {
  const pooled = pooledPrefs(session({}), {
    ana: profile({ region: "JAKARTA" }),
    budi: profile({ region: "BANDUNG" }),
    citra: profile({ region: "SURABAYA" }),
    dewi: profile({ region: "SURABAYA" }),
  });
  expect(pooled.region).toBe("SURABAYA");
});

test("members who haven't set a region abstain rather than block", () => {
  const pooled = pooledPrefs(session({}), {
    ana: profile({ region: "JAKARTA" }),
    budi: profile(),
    citra: profile(),
  });
  expect(pooled.region).toBe("JAKARTA");
});

test("a room nobody has placed is nowhere", () => {
  const pooled = pooledPrefs(session({}), { ana: profile(), budi: profile() });
  expect(pooled.region).toBeUndefined();
});

// --- the point of all of it ------------------------------------------------

const ingredients = new Map<string, SearchIngredient>([
  ["KUBIS", { id: "KUBIS", diet: "nabati" }],
  ["TAHU", { id: "TAHU", diet: "nabati" }],
  ["KACANG_TANAH", { id: "KACANG_TANAH", diet: "nabati" }],
  ["DADA_AYAM", { id: "DADA_AYAM", diet: "daging" }],
]);

const dish = (id: string, list: string[]) => ({
  id,
  title: id,
  difficulty: 2,
  ingredients: list,
  tools: [],
});

test("a pooled room feeds reject() and keeps rendang away from the vegan", () => {
  const pooled = pooledPrefs(
    session({
      ana: { diet: "vegan", avoid: [] },
      budi: { diet: "bebas", avoid: [] },
    }),
  );
  expect(reject(dish("AYAM", ["DADA_AYAM", "KUBIS"]), ingredients, pooled)).toBe("diet");
  expect(reject(dish("TUMIS", ["TAHU", "KUBIS"]), ingredients, pooled)).toBeNull();
});

test("a pooled room feeds reject() and keeps peanuts away from the allergy", () => {
  const pooled = pooledPrefs(
    session({
      ana: { diet: "bebas", avoid: ["KACANG_TANAH"] },
      budi: { diet: "bebas", avoid: [] },
    }),
  );
  expect(reject(dish("GADO", ["KACANG_TANAH", "TAHU"]), ingredients, pooled)).toBe("avoided");
  expect(reject(dish("TUMIS", ["TAHU", "KUBIS"]), ingredients, pooled)).toBeNull();
});

// --- Stream's null-for-empty-array quirk, one level deeper ------------------

test("readSession normalizes a nulled-out avoid list", () => {
  // Stream stores `[]` as null (see the note in cook.ts). `avoid: []` is the
  // common case here — most people have no allergies — so this is the path
  // nearly every session takes, and an un-normalized null throws on the first
  // spread in pooledPrefs.
  const raw = {
    cook: {
      state: "waiting_inputs",
      pantry: { ana: ["KUBIS"] },
      got: null,
      constraints: { ana: { diet: "vegan", avoid: null } },
    },
  } as unknown as { cook: CookSession };

  const normalized = readSession(raw);
  expect(normalized.constraints?.ana).toEqual({ diet: "vegan", avoid: [] });
  expect(() => pooledPrefs(normalized)).not.toThrow();
  expect(pooledPrefs(normalized)).toMatchObject({ diet: "vegan", avoid: [] });
});

test("readSession stays reference-stable so useSyncExternalStore doesn't spin", () => {
  const raw = {
    cook: { state: "waiting_inputs", pantry: {}, got: [], constraints: {} },
  } as unknown as { cook: CookSession };
  expect(readSession(raw)).toBe(readSession(raw));
});

// ---------------------------------------------------------------------------
// patungan
// ---------------------------------------------------------------------------
// `patunganShares` is the only thing that knows what a split *means*, and its
// answers are what the room reads back to each other — so the property worth
// pinning is not any single share but that the column adds up to what was
// actually paid, whatever the arithmetic had to do to get there.

const bill = (over: Partial<Patungan> = {}): Patungan => ({
  at: "2026-07-17T10:00:00.000Z",
  by: "budi",
  items: ["AYAM"],
  split: "equal",
  total: 60_000,
  in: { budi: 0 },
  ...over,
});

const patunganSession = (bills: Patungan[]): CookSession => ({
  ...IDLE_SESSION,
  state: "waiting_ingredients",
  patungan: Object.fromEntries(bills.map((one) => [one.by, one])),
});

// --- equal: the room does the arithmetic -----------------------------------

test("an equal split divides between whoever's in, not the whole room", () => {
  const shares = patunganShares(bill({ in: { budi: 0, ana: 0, citra: 0 } }));
  expect(shares).toEqual({ budi: 20_000, ana: 20_000, citra: 20_000 });
});

test("a buyer nobody joined pays for it themselves", () => {
  expect(patunganShares(bill())).toEqual({ budi: 60_000 });
});

test("joining an equal split makes it cheaper for everyone already in", () => {
  const two = patunganShares(bill({ in: { budi: 0, ana: 0 } }));
  const three = patunganShares(bill({ in: { budi: 0, ana: 0, citra: 0 } }));
  expect(two.ana).toBe(30_000);
  expect(three.ana).toBe(20_000);
});

// --- equal: the remainder --------------------------------------------------

test("an equal split that doesn't divide puts the odd rupiah on the buyer", () => {
  // 50.000 between three is 16.666,67 — and rupiah has no sen, so someone has
  // to carry the extra 2. It's the one holding the receipt.
  const shares = patunganShares(bill({ total: 50_000, in: { budi: 0, ana: 0, citra: 0 } }));
  expect(shares).toEqual({ budi: 16_668, ana: 16_666, citra: 16_666 });
});

test("an equal split always sums to exactly what was paid", () => {
  // The property the whole construction exists for: no total, at any size of
  // room, may leave the column adding up to something other than the bill.
  for (const total of [1, 7, 100, 33_333, 50_000, 60_000, 99_999_999]) {
    for (const size of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const members = Object.fromEntries(
        ["budi", "ana", "citra", "dewi", "eka", "fajar", "gita", "hana"]
          .slice(0, size)
          .map((uid) => [uid, 0]),
      );
      const shares = patunganShares(bill({ total, in: members }));
      expect(Object.values(shares).reduce((sum, n) => sum + n, 0)).toBe(total);
    }
  }
});

test("the buyer carries the remainder but is never out of pocket by more than the room's size", () => {
  const shares = patunganShares(bill({ total: 50_000, in: { budi: 0, ana: 0, citra: 0 } }));
  expect(shares.budi - shares.ana).toBeLessThan(3);
});

// --- free: the member does the arithmetic ----------------------------------

test("an as-you-want split is whatever people said, untouched", () => {
  const shares = patunganShares(
    bill({ split: "free", in: { budi: 25_000, ana: 20_000, citra: 5_000 } }),
  );
  expect(shares).toEqual({ budi: 25_000, ana: 20_000, citra: 5_000 });
});

test("an as-you-want split can fall short, and says so", () => {
  const short = bill({ split: "free", total: 60_000, in: { budi: 25_000, ana: 20_000 } });
  expect(patunganCovered(short)).toBe(45_000);
  expect(short.total - patunganCovered(short)).toBe(15_000);
});

test("an equal split always covers itself exactly — only free has a gap", () => {
  expect(patunganCovered(bill({ total: 50_000, in: { budi: 0, ana: 0, citra: 0 } }))).toBe(50_000);
});

test("friends who round up overshoot rather than break", () => {
  const over = bill({ split: "free", total: 60_000, in: { budi: 30_000, ana: 40_000 } });
  expect(over.total - patunganCovered(over)).toBe(-10_000);
});

// --- one item, one buyer ---------------------------------------------------

test("an item another member is covering is claimed", () => {
  const session = patunganSession([bill({ by: "budi", items: ["AYAM", "BERAS"] })]);
  expect(claimedItems(session)).toEqual(
    new Map([
      ["AYAM", "budi"],
      ["BERAS", "budi"],
    ]),
  );
});

test("your own items aren't a conflict with yourself — opening replaces", () => {
  const session = patunganSession([
    bill({ by: "budi", items: ["AYAM"] }),
    bill({ by: "ana", items: ["BERAS"] }),
  ]);
  expect(claimedItems(session, "budi")).toEqual(new Map([["BERAS", "ana"]]));
});

// --- the bubble outlives its step ------------------------------------------

test("a patungan bubble stays live once the room has stopped shopping", () => {
  // The point of it having no `run` and no moment: people settle up after
  // dinner, which is exactly when a state check would have retired the bill.
  const open = bill();
  const bubble = {
    kind: "patungan",
    by: "budi",
    at: open.at,
    items: open.items,
    split: open.split,
    total: open.total,
  } as const;
  for (const state of ["waiting_ingredients", "cooking", "finished"] as const) {
    expect(isBubbleLive({ ...patunganSession([open]), state }, bubble)).toBe(true);
  }
});

test("a called-off patungan's bubble goes quiet", () => {
  const open = bill();
  const bubble = {
    kind: "patungan",
    by: "budi",
    at: open.at,
    items: open.items,
    split: open.split,
    total: open.total,
  } as const;
  expect(isBubbleLive(patunganSession([]), bubble)).toBe(false);
});

test("re-opening retires the old bubble rather than letting it collect for the new bill", () => {
  const first = bill({ at: "2026-07-17T10:00:00.000Z" });
  const second = bill({ at: "2026-07-17T11:00:00.000Z", total: 80_000 });
  const bubble = {
    kind: "patungan",
    by: "budi",
    at: first.at,
    items: first.items,
    split: first.split,
    total: first.total,
  } as const;
  expect(isBubbleLive(patunganSession([second]), bubble)).toBe(false);
});

// --- Stream's null-for-empty-array quirk, once more -------------------------

test("readSession normalizes a nulled-out patungan item list", () => {
  const raw = {
    cook: {
      state: "waiting_ingredients",
      pantry: {},
      got: null,
      patungan: { budi: { ...bill(), items: null, in: null } },
    },
  } as unknown as { cook: CookSession };

  const normalized = readSession(raw);
  expect(normalized.patungan?.budi.items).toEqual([]);
  expect(() => patunganShares(normalized.patungan!.budi)).not.toThrow();
});

test("a session predating patungan has none rather than throwing", () => {
  const raw = {
    cook: { state: "waiting_ingredients", pantry: {}, got: [], constraints: {} },
  } as unknown as { cook: CookSession };
  expect(readSession(raw).patungan).toEqual({});
  expect(claimedItems(readSession(raw))).toEqual(new Map());
});

// --- rupiah -----------------------------------------------------------------

test("rupiah is grouped the way Indonesia writes it, on every runtime", () => {
  // Dots, not commas — and by hand rather than through Intl, which falls back to
  // en-US on a trimmed-ICU build and would print this correctly here and wrongly
  // on the server.
  expect(formatRupiah(60_000)).toBe("Rp 60.000");
  expect(formatRupiah(1_500_000)).toBe("Rp 1.500.000");
  expect(formatRupiah(500)).toBe("Rp 500");
  expect(formatRupiah(0)).toBe("Rp 0");
});

test("a rupiah field reads what people actually type into it", () => {
  // The buyer's field is pre-filled with 0, so this is the ordinary path, not an
  // edge one: typing over it must not leave a leading zero behind.
  expect(rupiahDigits("025000")).toBe("25000");
  expect(rupiahDigits("0")).toBe("0");
  expect(rupiahDigits("")).toBe("");
  expect(rupiahDigits("Rp 60.000")).toBe("60000");
  expect(rupiahDigits("12e9")).toBe("129");
  expect(rupiahDigits("1".repeat(30))).toBe("111111111");
});

// --- sets ------------------------------------------------------------------
// A set is a label, not a rule (db/schema.surql) — so all there is to get wrong
// is the count, and the count is what the shelf shows.

const SET: RecipeSet = {
  id: "nusantara",
  label: "Set Makanan Lokal Nusantara",
  blurb: "...",
  recipes: [
    { id: "cookpad_1", image: "https://img/1.jpg" },
    { id: "cookpad_2" },
    { id: "cookpad_3", image: "https://img/3.jpg" },
  ],
};

const unlocked = (...ids: string[]): UnlockedRecipe[] =>
  ids.map((id, i) => ({
    recipe: { id, title: id, ingredients: [] },
    unlockedAt: `2026-07-1${i}T00:00:00.000Z`,
    groupName: "anak kontrakan",
  }));

test("counts only a set's own members", () => {
  const p = setProgress(SET, unlocked("cookpad_1", "cookpad_99"));
  expect(p.have).toEqual(["cookpad_1"]);
  expect(p.total).toBe(3);
  expect(p.done).toBe(false);
});

test("cooking one dish twice does not fill two slots", () => {
  // Two groups can cook their way to the same dish, and one group can cook it
  // twice — three edges, one slot. Counting edges would report 3 of 3 and call
  // a set finished that is two dishes short.
  const p = setProgress(SET, unlocked("cookpad_1", "cookpad_1", "cookpad_1"));
  expect(p.have).toEqual(["cookpad_1"]);
  expect(p.done).toBe(false);
});

test("a set is done only when every dish is made", () => {
  expect(setProgress(SET, unlocked("cookpad_1", "cookpad_2")).done).toBe(false);
  expect(setProgress(SET, unlocked("cookpad_3", "cookpad_1", "cookpad_2")).done).toBe(true);
});

test("an empty shelf finishes nothing", () => {
  const p = setProgress(SET, []);
  expect(p.have).toEqual([]);
  expect(p.done).toBe(false);
});
