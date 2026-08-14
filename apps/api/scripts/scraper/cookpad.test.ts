// bun test scripts/scraper
//
// Guards the alias matcher, which turns free-text Indonesian ingredient lines
// into catalog IDs. Short aliases inside longer words are the whole risk here:
// "kol" (kubis) is a substring of brokoli, cokelat, kolak and kembang kol, so
// a naive contains() silently mislabels a chunk of the recipe index.
import { expect, test } from "bun:test";
import {
  buildAliasIndex,
  extractRecipeIds,
  firstString,
  matchLine,
  parseInstructions,
  parseRecipeLd,
} from "./cookpad";

const index = buildAliasIndex();
const match = (line: string) => [...matchLine(line, index)].sort();

test("matches a plain ingredient line", () => {
  expect(match("100 gram wortel")).toEqual(["WORTEL"]);
  expect(match("1/2 buah kol, iris tipis")).toEqual(["KUBIS"]);
  expect(match("10 buah cabai keriting")).toEqual(["CABAI_KERITING"]);
});

test("does not fire on a short alias inside a longer word", () => {
  expect(match("100 gram brokoli")).toEqual(["BROKOLI"]);
  expect(match("50 gr cokelat masak")).toEqual([]);
  expect(match("kolak pisang")).toEqual(["PISANG"]);
});

test("prefers the most specific alias", () => {
  // "kembang kol" must not also report KUBIS via "kol".
  expect(match("1 buah kembang kol")).toEqual(["KEMBANG_KOL"]);
  // sawi / sawi putih / pakcoy are three different plants.
  expect(match("100 gr sawi putih")).toEqual(["SAWI_PUTIH"]);
  expect(match("2 ikat sawi hijau")).toEqual(["SAWI_HIJAU"]);
  expect(match("1 ikat sawi")).toEqual(["SAWI_HIJAU"]);
});

test("keeps the bawang family apart", () => {
  expect(match("3 batang daun bawang")).toEqual(["DAUN_BAWANG"]);
  expect(match("3 siung bawang putih")).toEqual(["BAWANG_PUTIH"]);
  expect(match("5 buah bawang merah")).toEqual(["BAWANG_MERAH"]);
  expect(match("1/2 bawang bombay")).toEqual(["BAWANG_BOMBAY"]);
});

test("finds several ingredients in one line", () => {
  expect(match("wortel dan buncis potong serong")).toEqual(["BUNCIS", "WORTEL"]);
});

test("resolves aliases to their canonical id", () => {
  expect(match("2 butir telur")).toEqual(["TELUR_AYAM"]);
  expect(match("secukupnya garam")).toEqual(["GARAM"]);
  expect(match("1 sdt gula pasir")).toEqual(["GULA_PASIR"]);
  expect(match("200 ml santan kental")).toEqual(["SANTAN"]);
});

test("an alias string maps to exactly one ingredient", () => {
  const owners = new Map<string, string>();
  for (const entry of index) {
    const existing = owners.get(entry.alias);
    expect(existing ?? entry.id).toBe(entry.id);
    owners.set(entry.alias, entry.id);
  }
});

// --- JSON-LD parsing -------------------------------------------------------
// Synthetic markup on purpose. The pipeline keeps method text now, but a
// fixture is still no place for a real cook's recipe: these assert on shape,
// and shape is cheaper to read invented than quoted.

const ld = (payload: unknown) =>
  `<html><head><script type="application/ld+json">${JSON.stringify(payload)}</script></head></html>`;

test("finds the Recipe node among other JSON-LD blocks", () => {
  const html =
    ld({ "@type": "WebSite", name: "Cookpad" }) +
    ld({ "@type": "Recipe", name: "Tumis Kubis", recipeIngredient: ["1/2 kol"] });
  expect(parseRecipeLd(html)?.name).toBe("Tumis Kubis");
});

test("handles Recipe inside an array and inside @graph", () => {
  expect(parseRecipeLd(ld([{ "@type": "Recipe", name: "A" }]))?.name).toBe("A");
  expect(parseRecipeLd(ld({ "@graph": [{ "@type": "Recipe", name: "B" }] }))?.name).toBe("B");
});

test("handles @type given as an array", () => {
  expect(parseRecipeLd(ld({ "@type": ["Recipe", "Thing"], name: "C" }))?.name).toBe("C");
});

test("survives a malformed block and returns null when there is no recipe", () => {
  const broken = `<script type="application/ld+json">{not json</script>`;
  expect(parseRecipeLd(broken + ld({ "@type": "Recipe", name: "D" }))?.name).toBe("D");
  expect(parseRecipeLd(ld({ "@type": "WebSite" }))).toBeNull();
});

test("firstString unwraps the shapes schema.org actually uses", () => {
  expect(firstString("https://x/a.jpg")).toBe("https://x/a.jpg");
  expect(firstString(["https://x/a.jpg", "https://x/b.jpg"])).toBe("https://x/a.jpg");
  expect(firstString({ url: "https://x/c.jpg" })).toBe("https://x/c.jpg");
  expect(firstString(undefined)).toBeNull();
  expect(firstString({})).toBeNull();
});

// --- the method ------------------------------------------------------------
// `recipeInstructions` is the loosest field in schema.org Recipe, and a shape
// this misses is a recipe that silently reveals with no method.

test("reads the HowToStep array Cookpad serves", () => {
  expect(
    parseInstructions([
      { "@type": "HowToStep", text: "Iris kol tipis-tipis." },
      { "@type": "HowToStep", text: "Tumis bawang sampai harum." },
    ]),
  ).toEqual(["Iris kol tipis-tipis.", "Tumis bawang sampai harum."]);
});

test("reads the other shapes schema.org permits", () => {
  expect(parseInstructions(["Iris kol.", "Tumis."])).toEqual(["Iris kol.", "Tumis."]);
  // One blob, the author's line breaks left in it.
  expect(parseInstructions("Iris kol.\nTumis.\n")).toEqual(["Iris kol.", "Tumis."]);
  expect(parseInstructions({ "@type": "HowToStep", text: "Iris kol." })).toEqual(["Iris kol."]);
});

test("flattens sections and drops their headings", () => {
  // "Bumbu" titles the steps under it; it is not itself a step.
  expect(
    parseInstructions([
      {
        "@type": "HowToSection",
        name: "Bumbu",
        itemListElement: [
          { "@type": "HowToStep", text: "Ulek cabai." },
          { "@type": "HowToStep", text: "Tambah garam." },
        ],
      },
      { "@type": "HowToStep", text: "Tumis sampai matang." },
    ]),
  ).toEqual(["Ulek cabai.", "Tambah garam.", "Tumis sampai matang."]);
});

test("yields nothing rather than a guess", () => {
  expect(parseInstructions(undefined)).toEqual([]);
  expect(parseInstructions({})).toEqual([]);
  expect(parseInstructions(42)).toEqual([]);
  expect(parseInstructions([{ "@type": "HowToStep", text: "   " }])).toEqual([]);
});

test("extracts and dedupes recipe ids from search markup", () => {
  const html = `<a href="/id/resep/123">x</a><a href="/id/resep/123?ref=q">y</a>
                <a href="/id/resep/456">z</a><a href="/id/pengguna/999">user</a>`;
  expect(extractRecipeIds(html).sort()).toEqual(["123", "456"]);
});
