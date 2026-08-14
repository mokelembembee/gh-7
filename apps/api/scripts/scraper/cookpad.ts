// Indexes Cookpad Indonesia recipes that use the target vegetables.
//
//   bun run data:recipes [--pages N]  ->  db/data/recipes.json
//
// We record what a search engine records — canonical URL, title, author
// credit, thumbnail URL — plus the catalog ingredient IDs a recipe matched,
// plus `steps`: the method, in the author's own words.
//
// `steps` IS A COPY. Everything else in this file is a fact derived from
// someone's recipe; that field is the recipe. It is held under two conditions,
// and they are conditions, not preferences:
//
//   • The cooks own what they wrote. Whatever renders `steps` renders
//     `author.name` and links to `url` — the credit travels with the text or
//     the text does not go. See docs/data.md.
//   • cookpad.com/robots.txt refuses LLM dataset crawlers (anthropic-ai,
//     CCBot, PerplexityBot, Diffbot, ...) while allowing ordinary indexing
//     under `*`. This crawler is the latter: it identifies honestly, stays on
//     paths `*` permits, and runs serially. It is not a corpus builder and
//     must not become one.
//
// Ingredient *lines* are still read only to resolve catalog IDs and amounts,
// and are still dropped.
import { join } from "node:path";
import { CATALOG } from "./catalog";
import { toIngredientId } from "./slug";
import { parseAmount, parseServings, type Amount } from "@gh7/core/quantity";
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
    (entry) =>
      !hits.some((other) => other.alias !== entry.alias && other.alias.includes(entry.alias)),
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
   * — the same rule as every other derived field here.
   */
  amounts: RecipeAmount[];
  /**
   * The method, in order, verbatim. The one field on this record that is the
   * author's writing rather than a fact about it — `author` and `url` are what
   * make holding it legitimate, so they travel with it wherever it is shown.
   *
   * Empty when the page's markup carried no readable method. That is a normal
   * outcome, not a failure: the recipe is still indexed and still links out.
   */
  steps: string[];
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
  recipeInstructions?: unknown;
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

/**
 * The method, one entry per step, in order.
 *
 * `recipeInstructions` is the loosest field in schema.org Recipe and this is
 * third-party markup, so every shape it permits turns up: one blob of text
 * with the breaks left in, an array of plain strings, HowToStep nodes, or
 * HowToSections wrapping more of the same. A section's own heading ("Bumbu")
 * is dropped — it titles the steps, it isn't one.
 *
 * Anything unrecognised contributes nothing rather than a guess. Half a method
 * is worse than none: a recipe that stops after step 3 reads as complete and
 * `url` is right there.
 */
export function parseInstructions(value: unknown): string[] {
  const steps: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === "string") {
      for (const line of node.split("\n")) {
        const text = line.trim();
        if (text) steps.push(text);
      }
    } else if (Array.isArray(node)) {
      for (const item of node) walk(item);
    } else if (isRecord(node)) {
      // A section — or a step someone wrote as one — nests the real steps.
      if ("itemListElement" in node) walk(node.itemListElement);
      else walk(node.text ?? node.name);
    }
  };
  walk(value);
  return steps;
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
      steps: parseInstructions(ld.recipeInstructions),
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
    // 2: added `steps`. A consumer written against 1 may assume no method text
    // is here, which is exactly the assumption that no longer holds.
    schema_version: 2,
    generated_at: new Date().toISOString(),
    source: {
      site: "Cookpad Indonesia",
      url: `${ORIGIN}/id`,
      scope:
        "Titles, author credit, thumbnail URL, derived ingredient IDs and amounts, and `steps` — the method as the author wrote it. Ingredient lines are read for matching and not kept.",
      attribution:
        "Each recipe is owned by its author. `steps` is their writing: show `author.name` and link to `url` anywhere it is displayed.",
    },
    queries: QUERIES.map((q) => q.query),
    pages_per_query: PAGES,
    count: recipes.length,
    recipes,
  });

  const withMatch = recipes.filter((r) => r.matched_count > 0).length;
  const withSteps = recipes.filter((r) => r.steps.length > 0).length;
  const scalable = recipes.filter((r) => r.base_servings !== null).length;
  const allAmounts = recipes.flatMap((r) => r.amounts);
  const numeric = allAmounts.filter((a) => a.qty !== null).length;
  const toTaste = allAmounts.filter((a) => a.toTaste).length;
  console.log(
    `\nWrote ${recipes.length} recipes -> ${out}` +
      `\n  matched >=1 catalog ingredient: ${withMatch}/${recipes.length}` +
      // How much of the index can actually show a method, rather than leaving
      // that to be discovered one reveal at a time.
      `\n  method captured:                ${withSteps}/${recipes.length}` +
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
