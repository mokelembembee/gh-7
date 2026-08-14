// The gate is the whole of Myster's judgement — whether he speaks at all, and
// therefore whether he reads as a companion or a pest. It's pure, so it's the
// part that can actually be pinned down; the reply it guards is a model call and
// can't be.
import { describe, expect, test } from "bun:test";
import type { CatalogIngredient, CookSession } from "@gh7/core/cook";
import {
  bareAddress,
  LISTENING_MS,
  matchIngredients,
  shouldChimeIn,
  type GateInput,
} from "./chat/nimbrung";

// `diet` and `image` are required on a CatalogIngredient but irrelevant to the
// gate, which matches names against what people type and never asks what a food
// is made of or what it looks like.
//
// The names here are Indonesian where the real catalog now hands the app
// English, and that is the point: the gate reads what someone TYPED, and the
// people in these rooms type "sawi". Aliases are the app's Indonesian too
// (db/schema.surql), so this fixture is still the shape it guards.
const catalog: CatalogIngredient[] = [
  {
    id: "TELUR",
    name: "Telur",
    aliases: ["endog"],
    category: "PROTEIN_HEWANI",
    categoryLabel: "",
    image: null,
    diet: "telur",
  },
  {
    id: "SAWI",
    name: "Sawi",
    aliases: [],
    category: "SAYURAN",
    categoryLabel: "",
    image: null,
    diet: "nabati",
  },
  {
    id: "ALPUKAT",
    name: "Alpukat",
    aliases: ["avokad", "apukat"],
    category: "BUAH",
    categoryLabel: "",
    image: null,
    diet: "nabati",
  },
  {
    id: "CABAI_KERITING",
    name: "Cabai keriting",
    aliases: ["lombok"],
    category: "BUMBU_REMPAH",
    categoryLabel: "",
    image: null,
    diet: "nabati",
  },
];

const session = (over: Partial<CookSession> = {}): CookSession => ({
  state: "idle",
  pantry: {},
  got: [],
  ...over,
});

const T0 = 1_700_000_000_000;

// Defaults describe the quiet case: nobody has pinged him, he has never spoken
// here, and he isn't listening. Each test names only what it's about.
const gate = (over: Partial<GateInput> = {}) =>
  shouldChimeIn({
    text: "",
    pinged: false,
    session: session(),
    catalog,
    now: T0,
    ...over,
  });

describe("gazetteer", () => {
  test("matches names and aliases, case-insensitively", () => {
    expect(matchIngredients("ada telur", catalog)).toEqual(["TELUR"]);
    expect(matchIngredients("gw punya ENDOG", catalog)).toEqual(["TELUR"]);
    expect(matchIngredients("avokad nya matang", catalog)).toEqual(["ALPUKAT"]);
  });

  test("matches multi-word terms", () => {
    expect(matchIngredients("beli cabai keriting dong", catalog)).toEqual(["CABAI_KERITING"]);
  });

  test("respects word boundaries", () => {
    // The bug this is really guarding: "sawi" inside "sawit" (palm oil).
    expect(matchIngredients("minyak sawit", catalog)).toEqual([]);
    expect(matchIngredients("ada sawi", catalog)).toEqual(["SAWI"]);
  });
});

describe("the room decides what is worth answering", () => {
  test("stays out of an idle room, even when ingredients are named", () => {
    expect(gate({ text: "gw punya telur" }).speak).toBe(false);
  });

  test("stays out after they've eaten", () => {
    expect(gate({ text: "telur nya enak", session: session({ state: "finished" }) }).speak).toBe(
      false,
    );
  });

  test("catches ingredients typed into chat while fridges are being collected", () => {
    expect(
      gate({
        text: "kulkas gw ada telur sama sawi",
        session: session({ state: "waiting_inputs" }),
      }),
    ).toMatchObject({ speak: true, reason: "pantry" });
  });

  test("ignores chatter with no ingredients in it", () => {
    expect(gate({ text: "wkwkwk otw", session: session({ state: "waiting_inputs" }) }).speak).toBe(
      false,
    );
  });

  test("reads ingredient talk as shopping once the dish is picked", () => {
    expect(
      gate({ text: "udah beli telur", session: session({ state: "waiting_ingredients" }) }),
    ).toMatchObject({ speak: true, reason: "shopping" });
  });

  test("at the stove, answers questions and nothing else", () => {
    const cooking = session({ state: "cooking" });
    expect(gate({ text: "berapa lama ngukusnya", session: cooking })).toMatchObject({
      speak: true,
      reason: "asked",
    });
    expect(gate({ text: "wangi banget", session: cooking }).speak).toBe(false);
  });

  test("catches a room trying to split the bill by hand", () => {
    for (const text of [
      "patungan yuk",
      "urunan aja gimana",
      "kita bagi rata ya",
      "split bill dong",
    ]) {
      expect(gate({ text, session: session({ state: "waiting_ingredients" }) })).toMatchObject({
        speak: true,
        reason: "patungan",
      });
    }
  });

  test("splitting outranks the ingredient in the same sentence", () => {
    // "patungan buat telur dong" is both, and the useful answer is the one about
    // the thing they can't work out — the button, not the checklist.
    expect(
      gate({
        text: "patungan buat telur dong",
        session: session({ state: "waiting_ingredients" }),
      }),
    ).toMatchObject({ speak: true, reason: "patungan" });
  });

  test("money talk that isn't about splitting stays quiet", () => {
    // The gate is narrow on purpose: a group shopping talks about prices
    // constantly, and a bot that answers all of it is the pest restraint exists
    // to prevent.
    for (const text of ["ayamnya mahal banget", "gw bayar pake qris", "duitnya abis wkwk"]) {
      expect(gate({ text, session: session({ state: "waiting_ingredients" }) }).speak).toBe(false);
    }
  });

  test("splitting talk is still ignored when there's nothing to buy", () => {
    // The button he'd point at only exists on the shopping list.
    expect(gate({ text: "patungan yuk", session: session({ state: "idle" }) }).speak).toBe(false);
    expect(gate({ text: "patungan yuk", session: session({ state: "cooking" }) }).speak).toBe(
      false,
    );
  });
});

describe("being called", () => {
  test("a real @-mention reaches him even with no name in the text", () => {
    expect(gate({ text: "tolong dong", pinged: true })).toMatchObject({
      speak: true,
      reason: "addressed",
    });
  });

  test("typing his name works too, and outranks the room", () => {
    expect(gate({ text: "mas, kita masak apa?" })).toMatchObject({
      speak: true,
      reason: "addressed",
    });
  });

  test("does not fire on 'mas' inside another word", () => {
    expect(gate({ text: "masalahnya apa" }).speak).toBe(false);
  });

  test("called with nothing else is a summons, not a question", () => {
    for (const text of ["mas", "Mas?", "@Myster", "si mas!", "simas"]) {
      expect(gate({ text })).toMatchObject({ speak: true, reason: "summoned" });
    }
  });

  test("called with something is an ordinary answer", () => {
    expect(gate({ text: "mas ada ide?" })).toMatchObject({ speak: true, reason: "addressed" });
  });

  test("bareAddress splits the two", () => {
    expect(bareAddress("mas")).toBe(true);
    expect(bareAddress("@simas ??")).toBe(true);
    expect(bareAddress("mas ada ide?")).toBe(false);
  });
});

describe("the listening window", () => {
  const listening = { listeningUntil: T0 + LISTENING_MS };

  test("takes the next message without needing his name", () => {
    expect(gate({ text: "enaknya masak apa ya", ...listening, now: T0 + 5_000 })).toMatchObject({
      speak: true,
      reason: "listening",
    });
  });

  test("answers even in an idle room — he was invited into this one", () => {
    // Same sentence, same idle room as the very first test, which was silent.
    expect(gate({ text: "gw punya telur", ...listening, now: T0 + 5_000 })).toMatchObject({
      speak: true,
      reason: "listening",
    });
  });

  test("closes when his attention runs out", () => {
    expect(
      gate({ text: "enaknya masak apa ya", ...listening, now: T0 + LISTENING_MS + 1 }).speak,
    ).toBe(false);
  });

  test("still doesn't answer eight people at once", () => {
    expect(
      gate({ text: "enaknya masak apa ya", ...listening, spokeAt: T0 + 4_000, now: T0 + 5_000 })
        .speak,
    ).toBe(false);
  });
});

describe("cooldown", () => {
  const inputs = session({ state: "waiting_inputs" });

  test("one comment per burst of fridge talk, not one per message", () => {
    expect(
      gate({ text: "ada sawi juga", session: inputs, spokeAt: T0, now: T0 + 1_000 }).speak,
    ).toBe(false);
  });

  test("lifts once the burst is over", () => {
    expect(
      gate({ text: "ada sawi juga", session: inputs, spokeAt: T0, now: T0 + 60_000 }).speak,
    ).toBe(true);
  });

  test("never gags him when he's called directly", () => {
    expect(
      gate({ text: "mas gimana?", session: inputs, spokeAt: T0, now: T0 + 1_000 }),
    ).toMatchObject({ speak: true, reason: "addressed" });
  });
});
