// Ingredient photos, from Wikipedia lead images and Wikimedia Commons.
//
//   bun run data:images  ->  public/ingredients/<ID>.<ext>
//                            db/data/images.json   (credits, one row per photo)
//
// The article title per ingredient is curated in catalog.ts (ENGLISH), for the
// same reason the fdcIds are: a blind search for "Bayam" lands on amaranth and
// "Selada" on a plate of salad. This script only resolves what that map already
// decided.
//
// Every photo carries its author and licence out of Commons' extmetadata and
// into db/data/images.json, because most of them are CC-BY-SA: using them
// without the credit is a licence breach, so the credit travels with the file
// rather than being reconstructed later from memory.
import { existsSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGLISH } from "./catalog";
import { DATA_DIR, ensureDir, sleep, writeJson } from "./lib";

const IMAGE_DIR = fileURLToPath(new URL("../../public/ingredients/", import.meta.url));

/** Wide enough for a retina thumbnail in a 3-column grid, small enough to ship. */
const THUMB_WIDTH = 640;

// Not lib.ts's BROWSER_UA: Wikimedia's UA policy asks API clients to identify
// themselves rather than impersonate a browser, and answers 403 to some that
// don't. https://meta.wikimedia.org/wiki/User-Agent_policy
const WIKI_UA = "gh7-ingredient-images/1.0 (Garuda Hacks 7.0 student project) Bun/fetch";

/** Between ingredients. Politeness, and the difference between 84 photos and 34. */
const PAUSE_MS = 800;

/**
 * fetch, but it waits a rate limit out instead of spending it.
 *
 * lib.ts's fetchWithRetry gives up after ~10s of backoff, which is the right
 * call for a CSV that either downloads or doesn't. Here it was the wrong one:
 * the first run tripped Wikimedia's limit 34 photos in, and every remaining
 * ingredient then burned its four attempts inside the same cooldown and failed.
 * Fifty ingredients "missing" that were only ever throttled.
 *
 * So: honour Retry-After, and wait however long it says. The whole run is 84
 * photos and is allowed to take a few minutes.
 */
async function politeFetch(url: string): Promise<Response> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const response = await fetch(url, { headers: { "User-Agent": WIKI_UA } });
    if (response.status !== 429) return response;
    // Their number if they gave one, otherwise back off harder each time.
    const wait = Number(response.headers.get("retry-after")) || 20 * (attempt + 1);
    console.warn(`    rate-limited, waiting ${wait}s…`);
    await sleep(wait * 1000);
  }
  throw new Error(`still rate-limited after 6 attempts: ${url}`);
}

type Credit = {
  id: string;
  name_en: string;
  /** Web path, ready for <Image src>. */
  file: string;
  commons_file: string;
  artist: string;
  license: string;
  license_url: string | null;
  description_url: string;
  /** True when the article's lead image was used because `commonsFile` missed. */
  fell_back: boolean;
};

/**
 * One MediaWiki page, as much of it as either caller needs.
 *
 * Typed loosely on purpose: `formatversion: 2` guarantees `query.pages` is an
 * array, but everything under it is optional in a way that matters — a title
 * that resolves to nothing carries `missing`, an article with no picture simply
 * has no `pageimage`, and extmetadata is a bag whose keys depend on what the
 * uploader filled in. Every read below checks before it trusts.
 */
type WikiResponse = {
  query?: {
    pages?: {
      missing?: boolean;
      pageimage?: string;
      imageinfo?: {
        url?: string;
        thumburl?: string;
        descriptionurl?: string;
        extmetadata?: Record<string, { value?: string } | undefined>;
      }[];
    }[];
  };
};

async function api(host: string, params: Record<string, string>): Promise<WikiResponse> {
  const url = `https://${host}/w/api.php?${new URLSearchParams({
    format: "json",
    formatversion: "2",
    ...params,
  })}`;
  const response = await politeFetch(url);
  if (!response.ok) throw new Error(`${host} answered HTTP ${response.status}`);
  return response.json() as Promise<WikiResponse>;
}

/** The `File:…` an article leads with, or null if it has no lead image. */
async function leadImage(title: string): Promise<string | null> {
  const json = await api("en.wikipedia.org", {
    action: "query",
    prop: "pageimages",
    piprop: "name",
    titles: title,
    redirects: "1",
  });
  const page = json?.query?.pages?.[0];
  if (!page || page.missing) return null;
  return page.pageimage ? `File:${page.pageimage}` : null;
}

type FileInfo = {
  url: string;
  artist: string;
  license: string;
  licenseUrl: string | null;
  page: string;
};

/** Thumbnail URL + attribution for a Commons file, or null if it doesn't exist. */
async function fileInfo(file: string): Promise<FileInfo | null> {
  const json = await api("commons.wikimedia.org", {
    action: "query",
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: String(THUMB_WIDTH),
    titles: file,
    redirects: "1",
  });
  const page = json?.query?.pages?.[0];
  if (!page || page.missing) return null;
  const info = page.imageinfo?.[0];
  if (!info) return null;

  // thumburl is absent when the original is already narrower than the requested
  // width — then the original IS the thumbnail. Neither means there is nothing
  // to download: treat it as "no photo" rather than fetching undefined, which is
  // what this did while the response was typed `any`.
  const url = info.thumburl ?? info.url;
  if (!url) return null;

  const meta = info.extmetadata ?? {};
  return {
    url,
    artist: plain(meta.Artist?.value) || "Unknown",
    license: plain(meta.LicenseShortName?.value) || "See Commons",
    licenseUrl: meta.LicenseUrl?.value ?? null,
    page: info.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(file)}`,
  };
}

/** Commons' extmetadata is HTML — a linked author name, sometimes a whole table. */
function plain(html: string | undefined): string {
  if (!html) return "";
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extensionOf(url: string): string {
  const match = new URL(url).pathname.match(/\.([a-z0-9]+)$/i);
  // Commons renders SVG thumbnails as PNG, so trust the thumb URL over the
  // original's extension.
  return match ? `.${match[1]!.toLowerCase()}` : ".jpg";
}

ensureDir(IMAGE_DIR);
ensureDir(DATA_DIR);

const creditsFile = join(DATA_DIR, "images.json");

/**
 * What a previous run already got.
 *
 * Resumable because a rate limit is not a verdict: the run that stopped 34 in
 * had nothing wrong with the other fifty, and re-downloading the 34 to find out
 * is how you get rate-limited again. A credit only counts if its file is still
 * on disk — the manifest describes public/ingredients/, so a row whose photo
 * was deleted is a row that lies.
 */
const done = new Map<string, Credit>();
if (existsSync(creditsFile)) {
  const parsed = (await Bun.file(creditsFile).json()) as { images?: Credit[] };
  for (const row of parsed.images ?? []) {
    if (existsSync(join(IMAGE_DIR, basename(row.file)))) done.set(row.id, row);
  }
}

// Having A photo is not the same as having the RIGHT one. When an entry names a
// `commonsFile` and the one on disk isn't it, the catalog has been corrected
// since — re-fetch rather than skip.
//
// This is not hypothetical: the first four overrides written here were guessed
// filenames that did not exist, so each fell back to its article's lead image
// and all three chicken cuts ended up sharing one photo of a market stall. Once
// the real names were found, a resume that only asked "is there a file?" would
// have kept every one of those wrong photos forever.
for (const [id, entry] of Object.entries(ENGLISH)) {
  const row = done.get(id);
  if (row && entry.commonsFile && row.commons_file !== entry.commonsFile) {
    console.log(`  ~ ${id}: override changed (${row.commons_file} -> ${entry.commonsFile})`);
    done.delete(id);
    // The old file goes with its credit. Dropping only the row leaves the
    // superseded photo on disk with nothing to say who took it — and if the
    // re-fetch then fails (a rate limit is enough), that orphan is what gets
    // committed: an uncredited CC image, of the wrong thing, that the build
    // correctly refuses to use. Nothing should outlive its licence.
    rmSync(join(IMAGE_DIR, basename(row.file)), { force: true });
  }
}

const failures: string[] = [];
const fresh: Credit[] = [];
const entries = Object.entries(ENGLISH);
const todo = entries.filter(([id]) => !done.has(id));

/**
 * The manifest, as it stands.
 *
 * Written after every photo rather than once at the end, and that is not
 * belt-and-braces: this run takes minutes, and the first version wrote the file
 * last — so when it was killed 25 photos in, those 25 sat in public/ with no
 * record of who took them. Uncredited is worse than absent. A photo whose
 * licence we can't name is one we may not ship, and the build reads this file to
 * decide, so an interrupted run left work that had to be thrown away and done
 * again. Now the credit lands with the file.
 */
async function writeCredits(): Promise<void> {
  const rows = [...done.values(), ...fresh].sort((a, b) => a.id.localeCompare(b.id));
  await writeJson(creditsFile, {
    schema_version: 1,
    generated_at: STAMP,
    source: {
      dataset: "Wikimedia Commons, via English Wikipedia lead images",
      url: "https://commons.wikimedia.org/",
      license:
        "Per-file — see `license` on each row. Most are CC BY-SA and REQUIRE the author credit to be shown wherever the photo is.",
    },
    count: rows.length,
    images: rows,
  });
}

const STAMP = new Date().toISOString();

console.log(
  `${entries.length} ingredients: ${done.size} already have a photo, resolving ${todo.length}…\n`,
);

for (const [id, entry] of todo) {
  try {
    let file = entry.commonsFile ?? null;
    let fellBack = false;
    let info = file ? await fileInfo(file) : null;

    // A curated override that no longer exists is worth saying out loud rather
    // than silently shipping the article's lead image under it: the override
    // exists precisely because the lead image was wrong.
    if (file && !info) {
      console.warn(
        `  ! ${id}: ${file} does not exist on Commons — falling back to "${entry.wikipedia}"`,
      );
      file = null;
      fellBack = true;
    }

    if (!info) {
      file = await leadImage(entry.wikipedia);
      if (!file) {
        failures.push(`${id}: "${entry.wikipedia}" has no lead image`);
        continue;
      }
      info = await fileInfo(file);
      if (!info) {
        failures.push(`${id}: ${file} unresolvable on Commons`);
        continue;
      }
    }

    const name = `${id}${extensionOf(info.url)}`;
    const image = await politeFetch(info.url);
    if (!image.ok) {
      failures.push(`${id}: download of ${info.url} answered HTTP ${image.status}`);
      continue;
    }
    const bytes = await image.arrayBuffer();
    await Bun.write(join(IMAGE_DIR, name), bytes);

    fresh.push({
      id,
      name_en: entry.nameEn,
      file: `/ingredients/${name}`,
      commons_file: file!,
      artist: info.artist,
      license: info.license,
      license_url: info.licenseUrl,
      description_url: info.page,
      fell_back: fellBack,
    });

    await writeCredits();

    const kb = Math.round(bytes.byteLength / 1024);
    console.log(
      `  ${id.padEnd(20)} ${entry.nameEn.padEnd(22)} ${String(kb).padStart(4)}kB  ${info.license}`,
    );
  } catch (error) {
    failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
  }
  await sleep(PAUSE_MS);
}

await writeCredits();
const credits = [...done.values(), ...fresh];

console.log(`\n${credits.length}/${entries.length} photos -> ${IMAGE_DIR} (${fresh.length} new)`);
console.log(`Credits -> ${creditsFile}`);

const licences = new Map<string, number>();
for (const credit of credits) licences.set(credit.license, (licences.get(credit.license) ?? 0) + 1);
console.log(`\nLicences: ${[...licences].map(([l, n]) => `${l} (${n})`).join(", ")}`);

const fellBack = credits.filter((c) => c.fell_back);
if (fellBack.length) {
  console.log(`\nOverrides that missed and fell back: ${fellBack.map((c) => c.id).join(", ")}`);
}
if (failures.length) {
  console.log(`\n${failures.length} WITHOUT A PHOTO:\n  - ${failures.join("\n  - ")}`);
}
