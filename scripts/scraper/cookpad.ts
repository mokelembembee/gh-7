// Indexes Cookpad Indonesia recipes that use the target vegetables.
//
//   bun run data:recipes [--pages N]  ->  db/data/recipes.json
//
// INDEX ONLY, BY DESIGN. We record what a search engine records — canonical
// URL, title, author credit, thumbnail URL — plus the catalog ingredient IDs a
// recipe matched. Recipe steps and ingredient lines are read in order to
// compute those matches and then dropped; they are never written to disk.
// Recipes are user-generated content owned by the cooks who wrote them, and
// cookpad.com/robots.txt refuses LLM dataset crawlers (anthropic-ai, CCBot,
// PerplexityBot, Diffbot, ...) while allowing ordinary indexing under `*`.
// Consuming this file therefore means linking back to the original, not
// re-serving it. Keep it that way.
import { join } from "node:path";
import { CATALOG } from "./catalog";
import { toIngredientId } from "./slug";
import { parseAmount, parseServings, type Amount } from "../../src/lib/quantity";
import { DATA_DIR, ensureDir, fetchWithRetry, sleep, writeJson } from "./lib";

// Identify honestly rather than impersonate a browser: the paths below are
// allowed to `*`, so there is nothing to work around. If this ever starts
// getting blocked, that is an answer — not a prompt to spoof a browser UA.
const UA = "gh7-recipe-indexer/0.1 (Garuda Hacks 7.0 student project; non-commercial)";
const ORIGIN = "https://cookpad.com";
const DELAY_MS = 800; // polite serial crawl; the whole run is a few hundred GETs

// The seven ingredients from the brief. `query` is what a cook would type.
const QUERIES: { query: string; id: string }[] = [
  { query: "kubis", id: "KUBIS" },
  { query: "kol", id: "KUBIS" },
  { query: "wortel", id: "WORTEL" },
  { query: "cabai keriting", id: "CABAI_KERITING" },
  { query: "sawi", id: "SAWI_HIJAU" },
  { query: "pakcoy", id: "PAKCOY" },
  { query: "selada", id: "SELADA" },
  { query: "daun bawang", id: "DAUN_BAWANG" },
];

const pagesArg = process.argv.indexOf("--pages");
const PAGES = pagesArg !== -1 ? Number(process.argv[pagesArg + 1]) : 2;
if (!Number.isInteger(PAGES) || PAGES < 1) {
  console.error("--pages must be a positive integer");
  process.exit(1);
}

export type AliasEntry = { alias: string; id: string; pattern: RegExp };

/**
 * One entry per distinct alias string, longest first. Deduped because a
 * catalog `name` normally repeats in its own `aliases`, and two entries
 * carrying the same string would each look like the other's superstring in
 * matchLine and cancel out.
 */
export function buildAliasIndex(): AliasEntry[] {
  const byAlias = new Map<string, AliasEntry>();
  for (const item of CATALOG) {
    const id = toIngredientId(item.name);
    for (const alias of [item.name, ...item.aliases]) {
      const normalized = alias.toLowerCase().trim();
      if (byAlias.has(normalized)) continue;
      byAlias.set(normalized, {
        alias: normalized,
        id,
        // Word-boundary match: "kol" must not fire on "brokoli" or "cokelat".
        // \b is no good here — it is ASCII-only and would still split on those.
        pattern: new RegExp(`(?<![\\p{L}])${escapeRegex(normalized)}(?![\\p{L}])`, "iu"),
      });
    }
  }
  return [...byAlias.values()].sort((a, b) => b.alias.length - a.alias.length);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Ingredient IDs mentioned in one free-text line. An alias that is a proper
 * substring of another matched alias is dropped, so "kembang kol" reports
 * KEMBANG_KOL rather than also KUBIS via "kol". Compared by string, not object
 * identity: equal aliases must not cancel each other out.
 */
export function matchLine(line: string, index: AliasEntry[]): Set<string> {
  const hits = index.filter((entry) => entry.pattern.test(line));
  const kept = hits.filter(
    (entry) => !hits.some((other) => other.alias !== entry.alias && other.alias.includes(entry.alias)),
  );
  return new Set(kept.map((entry) => entry.id));
}

/** A catalog ingredient and how much of it, normalised off one line. */
type RecipeAmount = Amount & { ingredient: string };

type Recipe = {
  id: string;
  url: string;
  title: string;
  author: { name: string; url: string | null } | null;
  image: string | null;
  published: string | null;
  /** The author's own words, e.g. "4 porsi", "35 pcs". Display only. */
  servings: string | null;
  /**
   * How many people it feeds as written, read out of `servings`. Null when it
   * says nothing usable ("35 pcs" is a batch count) — scaling needs a base and
   * must not invent one.
   */
  base_servings: number | null;
  /** Catalog ingredients this recipe uses. Derived; no source text retained. */
  ingredient_ids: string[];
  /**
   * How much of each, for scaling to the number of people eating.
   *
   * Numbers, not prose: "2 butir telur" is kept as {qty: 2, unit: butir} and
   * the line's own wording, qualifiers ("cincang halus") and order are dropped
   * — the same rule as the rest of this index. Still useless without the
   * method, which we do not hold and link out for instead.
   */
  amounts: RecipeAmount[];
  ingredient_count: number;
  matched_count: number;
  matched_queries: string[];
};

export function extractRecipeIds(html: string): string[] {
  const ids = new Set<string>();
  for (const match of html.matchAll(/href="\/id\/resep\/(\d+)/g)) ids.add(match[1]);
  return [...ids];
}

/** The subset of schema.org Recipe we read. Values stay `unknown`: this is
 *  third-party markup, so every field is narrowed at the point of use. */
type JsonLdRecipe = {
  name?: unknown;
  author?: unknown;
  image?: unknown;
  datePublished?: unknown;
  recipeYield?: unknown;
  recipeIngredient?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Pulls the schema.org Recipe out of the page's JSON-LD blocks. */
export function parseRecipeLd(html: string): JsonLdRecipe | null {
  const blocks = html.matchAll(
    /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g,
  );
  for (const [, body] of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      continue; // a malformed block shouldn't abort the page
    }
    const graph = isRecord(parsed) && Array.isArray(parsed["@graph"]) ? parsed["@graph"] : [];
    const candidates: unknown[] = Array.isArray(parsed) ? parsed : [parsed, ...graph];
    for (const node of candidates) {
      if (!isRecord(node)) continue;
      const type = node["@type"];
      const types = Array.isArray(type) ? type : [type];
      if (types.includes("Recipe")) return node as JsonLdRecipe;
    }
  }
  return null;
}

/** schema.org fields are routinely a string, an array, or a node with `url`. */
export function firstString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return firstString(value[0]);
  if (isRecord(value) && "url" in value) return firstString(value.url);
  return null;
}

async function getText(url: string): Promise<string | null> {
  const response = await fetchWithRetry(url, { headers: { "User-Agent": UA } });
  if (!response.ok) {
    console.warn(`  ! ${url} -> HTTP ${response.status}`);
    return null;
  }
  return response.text();
}

async function main(): Promise<void> {
const aliasIndex = buildAliasIndex();

// ---- 1. Collect candidate recipe ids from search -------------------------
const candidates = new Map<string, Set<string>>(); // recipe id -> query ids
for (const { query, id } of QUERIES) {
  let found = 0;
  for (let page = 1; page <= PAGES; page++) {
    const url = `${ORIGIN}/id/cari/${encodeURIComponent(query)}?page=${page}`;
    const html = await getText(url);
    await sleep(DELAY_MS);
    if (!html) continue;
    const ids = extractRecipeIds(html);
    if (ids.length === 0) break; // ran past the last page
    for (const recipeId of ids) {
      const queries = candidates.get(recipeId) ?? new Set<string>();
      queries.add(id);
      candidates.set(recipeId, queries);
    }
    found += ids.length;
  }
  console.log(`search "${query}" -> ${found} hits`);
}
console.log(`\n${candidates.size} unique recipes to index\n`);

// ---- 2. Index each recipe ------------------------------------------------
const recipes: Recipe[] = [];
let skipped = 0;
let done = 0;
for (const [recipeId, queries] of candidates) {
  const url = `${ORIGIN}/id/resep/${recipeId}`;
  const html = await getText(url);
  await sleep(DELAY_MS);
  done++;
  if (!html) {
    skipped++;
    continue;
  }

  const ld = parseRecipeLd(html);
  if (!ld?.name) {
    skipped++;
    continue;
  }

  // Read the ingredient lines to resolve catalog IDs and amounts, then discard
  // the lines themselves.
  const lines: string[] = Array.isArray(ld.recipeIngredient) ? ld.recipeIngredient : [];
  const matched = new Set<string>();
  const amounts = new Map<string, RecipeAmount>();
  for (const line of lines) {
    if (typeof line !== "string") continue;
    const amount = parseAmount(line);
    for (const id of matchLine(line, aliasIndex)) {
      matched.add(id);
      // One entry per ingredient. An ingredient can appear on several lines
      // ("1 sdt garam" in the bumbu, "secukupnya garam" at the end), so prefer
      // whichever line actually carries a number — summing across lines would
      // mean adding sdt to gram, and showing the last mention would lose the
      // measured one.
      const existing = amounts.get(id);
      if (!existing || (existing.qty === null && amount.qty !== null)) {
        amounts.set(id, { ingredient: id, ...amount });
      }
    }
  }

  const authorNode = isRecord(ld.author) ? ld.author : null;
  const authorName = typeof authorNode?.name === "string" ? authorNode.name.trim() : "";
  const author = authorName ? { name: authorName, url: firstString(authorNode?.url) } : null;

  recipes.push({
    id: recipeId,
    url,
    title: String(ld.name).trim(),
    author,
    image: firstString(ld.image),
    published: typeof ld.datePublished === "string" ? ld.datePublished : null,
    servings: typeof ld.recipeYield === "string" ? ld.recipeYield : null,
    base_servings: parseServings(typeof ld.recipeYield === "string" ? ld.recipeYield : null),
    ingredient_ids: [...matched].sort(),
    amounts: [...amounts.values()].sort((a, b) => a.ingredient.localeCompare(b.ingredient)),
    ingredient_count: lines.length,
    matched_count: matched.size,
    matched_queries: [...queries].sort(),
  });

  if (done % 25 === 0) console.log(`  indexed ${done}/${candidates.size}`);
}

recipes.sort((a, b) => Number(a.id) - Number(b.id));

ensureDir(DATA_DIR);
const out = join(DATA_DIR, "recipes.json");
await writeJson(out, {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  source: {
    site: "Cookpad Indonesia",
    url: `${ORIGIN}/id`,
    scope:
      "Index only. Titles, author credit, thumbnail URL and derived ingredient IDs. Recipe steps and ingredient text are NOT stored — link to `url` for the recipe itself.",
    attribution: "Each recipe is owned by its author; display `author.name` and link to `url`.",
  },
  queries: QUERIES.map((q) => q.query),
  pages_per_query: PAGES,
  count: recipes.length,
  recipes,
});

const withMatch = recipes.filter((r) => r.matched_count > 0).length;
const scalable = recipes.filter((r) => r.base_servings !== null).length;
const allAmounts = recipes.flatMap((r) => r.amounts);
const numeric = allAmounts.filter((a) => a.qty !== null).length;
const toTaste = allAmounts.filter((a) => a.toTaste).length;
console.log(
  `\nWrote ${recipes.length} recipes -> ${out}` +
    `\n  matched >=1 catalog ingredient: ${withMatch}/${recipes.length}` +
    // Says how much of the index can actually be scaled to a headcount, rather
    // than leaving that to be discovered in the UI.
    `\n  readable servings (scalable):   ${scalable}/${recipes.length}` +
    `\n  amounts: ${numeric} numeric, ${toTaste} secukupnya, ` +
    `${allAmounts.length - numeric - toTaste} with no amount stated` +
    (skipped ? `\n  skipped (no parseable recipe): ${skipped}` : ""),
);
}

// Importing this module (see cookpad.test.ts) must not start a crawl.
if (import.meta.main) await main();
