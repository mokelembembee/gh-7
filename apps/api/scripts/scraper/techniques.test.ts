// bun test scripts/scraper
//
// Skills are inferred from recipe titles, so the risk is the opposite of the
// ingredient matcher's: not missing a match, but confidently asserting a
// method the recipe never used. The negative cases below are all real titles
// from db/data/recipes.json that earlier pattern sets got wrong.
import { expect, test } from "bun:test";
import {
  DIFFICULTY_LABELS,
  SKILLS,
  TOOLS,
  deriveSkills,
  deriveTools,
  difficultyForSkills,
} from "./techniques";
import { toIngredientId } from "./slug";

test("derives the obvious method from a title", () => {
  expect(deriveSkills("Tumis Kubis")).toEqual(["MENUMIS"]);
  expect(deriveSkills("Sambal Kol Goreng")).toEqual(["MENGGORENG", "MENGULEK"]);
  expect(deriveSkills("Sup Selada Udang")).toEqual(["MEREBUS"]);
  expect(deriveSkills("Cah Sawi Hijau Tauge")).toEqual(["MENUMIS"]);
  expect(deriveSkills("Sawi Putih Isi Tahu Bakso Kukus")).toEqual(["MENGUKUS"]);
});

test("does not invent a method that isn't in the title", () => {
  expect(deriveSkills("Selada Bumbu Kacang")).toEqual([]);
  expect(deriveSkills("Ayam Saus Tiram Daun Bawang")).toEqual([]);
});

test("ignores words that look like methods but aren't", () => {
  // `sayur` means "vegetable", not "boiled".
  expect(deriveSkills("Bakwan Sayur (Kol–Wortel–Daun Bawang)")).toEqual([]);
  expect(deriveSkills("Tumis Sayur Kubis dengan Ayam Saus Tiram")).toEqual(["MENUMIS"]);
  // `bakso` is a meatball — an ingredient.
  expect(deriveSkills("Tumis Pakcoy Bakso")).toEqual(["MENUMIS"]);
  // `soto` here is a spice blend on fried rice, not a soup.
  expect(deriveSkills("Nasi Goreng Pakcoy Bumbu Soto")).toEqual(["MENGGORENG"]);
});

test("is word-boundary anchored", () => {
  expect(deriveSkills("Belanja di Supermarket")).toEqual([]);
  expect(deriveSkills("Cahaya Dapur")).toEqual([]);
});

test("resolves dish names to the technique that defines them", () => {
  // Balado and rica are dishes, but both are a ground-chilli paste.
  expect(deriveSkills("Terong balado cabe kriting")).toEqual(["MENGULEK"]);
  expect(deriveSkills("Ayam Rica Cabe Ijo Kriting Simpel")).toEqual(["MENGULEK"]);
  // Semur is a slow kecap braise; gulai is simmered in spiced coconut milk.
  expect(deriveSkills("Semur Ayam Daun Bawang")).toEqual(["MENGUNGKEP"]);
  expect(deriveSkills("Gulai Sarden Daun Selada")).toEqual(["MEREBUS"]);
});

// --- difficulty ------------------------------------------------------------

test("every skill has a difficulty in 1-5 with a label; no tool has one", () => {
  for (const skill of SKILLS) {
    expect(skill.difficulty).toBeGreaterThanOrEqual(1);
    expect(skill.difficulty).toBeLessThanOrEqual(5);
    expect(DIFFICULTY_LABELS[skill.difficulty]).toBeTruthy();
  }
  // Skills and tools are separate types now; a tool has no difficulty to have.
  for (const tool of TOOLS) {
    expect("difficulty" in tool).toBe(false);
  }
});

test("the 1-5 scale is actually populated", () => {
  const used = new Set(SKILLS.map((s) => s.difficulty));
  for (const level of [1, 2, 3, 4, 5] as const) expect(used).toContain(level);
});

test("difficulty ordering reflects the documented axis", () => {
  const of = (name: string) => SKILLS.find((s) => s.name === name)!.difficulty;
  // No heat is easier than heat.
  expect(of("Mencampur")).toBeLessThan(of("Merebus"));
  // The everyday stir-fry is not "intermediate".
  expect(of("Menumis")).toBe(2);
  // Hot oil punishes beginners more than a stir-fry does.
  expect(of("Menggoreng")).toBeGreaterThan(of("Menumis"));
  // Coals are harder than an oven.
  expect(of("Membakar")).toBeGreaterThan(of("Memanggang"));
  // Rendang is the ceiling.
  expect(of("Merendang")).toBe(5);
});

test("a recipe is as hard as its hardest technique; unknown stays null", () => {
  expect(difficultyForSkills(["MENUMIS"])).toBe(2);
  expect(difficultyForSkills(["MENUMIS", "MENGGORENG"])).toBe(3);
  expect(difficultyForSkills(["MENCAMPUR", "MERENDANG"])).toBe(5);
  // No skill derived => unknown, NOT easy.
  expect(difficultyForSkills([])).toBeNull();
  expect(difficultyForSkills(["NOT_A_SKILL"])).toBeNull();
});

// --- tools -----------------------------------------------------------------

test("tools list only what a recipe is genuinely blocked without", () => {
  const names = TOOLS.map((t) => t.name).sort();
  expect(names).toEqual(["Blender", "Kukusan", "Oven", "Panci presto", "Panggangan"]);
  // The things every kitchen has must NOT be back.
  for (const everyday of [
    "Wajan",
    "Panci",
    "Pisau",
    "Talenan",
    "Spatula",
    "Kompor",
    "Ulekan",
    "Mangkuk",
  ]) {
    expect(names).not.toContain(everyday);
  }
});

test("every tool states why it is a real constraint", () => {
  // The bar for being in this table; writing it down is what keeps the list short.
  for (const tool of TOOLS) expect(tool.whyRequired.length).toBeGreaterThan(20);
});

test("most recipes need no tool at all", () => {
  expect(deriveTools("Tumis Kubis", ["MENUMIS"])).toEqual([]);
  expect(deriveTools("Sambal Kol Goreng", ["MENGGORENG", "MENGULEK"])).toEqual([]);
  expect(deriveTools("Sup Selada Udang", ["MEREBUS"])).toEqual([]);
});

test("gating tools come from the technique that needs them", () => {
  expect(deriveTools("Siomay Bandung", ["MENGUKUS"])).toEqual(["KUKUSAN"]);
  expect(deriveTools("Kentang Wortel panggang", ["MEMANGGANG"])).toEqual(["OVEN"]);
  expect(deriveTools("Otak-Otak Bakar", ["MEMBAKAR"])).toEqual(["PANGGANGAN"]);
  expect(deriveTools("Jus Wortel", ["MEMBLENDER"])).toEqual(["BLENDER"]);
});

test("a tool named in the title is picked up even with no skill for it", () => {
  // Nothing implies a pressure cooker — the title is the only signal.
  expect(deriveTools("Ayam Presto Bandeng", [])).toEqual(["PANCI_PRESTO"]);
  expect(deriveTools("Bandeng Presto Kukus", ["MENGUKUS"])).toEqual(["KUKUSAN", "PANCI_PRESTO"]);
});

test("required tools union without duplicating", () => {
  const both = deriveTools("Kukus lalu panggang", ["MENGUKUS", "MEMANGGANG"]);
  expect(both).toEqual([...new Set(both)].sort());
  expect(both).toEqual(["KUKUSAN", "OVEN"]);
});

test("every required tool names a real tool record", () => {
  const toolIds = new Set(TOOLS.map((t) => toIngredientId(t.name)));
  for (const skill of SKILLS) {
    for (const tool of skill.requiredTools) {
      expect(toolIds).toContain(toIngredientId(tool));
    }
  }
});

test("skill and tool ids are unique and well-formed", () => {
  const ids = [...SKILLS, ...TOOLS].map((t) => toIngredientId(t.name));
  expect(ids.length).toBe(new Set(ids).size);
  for (const id of ids) expect(id).toMatch(/^[A-Z0-9]+(_[A-Z0-9]+)*$/);
});
