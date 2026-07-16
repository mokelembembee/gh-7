// Fetches the two upstream datasets into .cache/ (gitignored).
//
// Both are US federal government works in the public domain:
//   - FSIS FoodKeeper       https://catalog.data.gov/dataset/fsis-foodkeeper-data
//   - USDA FoodData Central https://fdc.nal.usda.gov/download-datasets.html
//
// Re-run with --force to refresh; otherwise existing files are kept so the
// build stays offline and reproducible.
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { CACHE_DIR, ensureDir, fetchWithRetry } from "./lib";

const FOODKEEPER_URL = "https://www.fsis.usda.gov/shared/data/EN/foodkeeper.json";
// fsis.usda.gov sits behind a bot filter that 403s non-interactive clients
// regardless of User-Agent, so we fall back to the Internet Archive's copy of
// the same file. Kept as a fallback (not the default) so we notice if the
// canonical endpoint opens back up.
const FOODKEEPER_MIRROR =
  "https://web.archive.org/web/20250702182320id_/https://www.fsis.usda.gov/shared/data/EN/foodkeeper.json";

const SR_LEGACY_URL =
  "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip";

const force = process.argv.includes("--force");

async function download(url: string): Promise<ArrayBuffer> {
  const response = await fetchWithRetry(url);
  if (!response.ok) throw new Error(`GET ${url} -> HTTP ${response.status}`);
  const buffer = await response.arrayBuffer();
  console.log(`  fetched ${(buffer.byteLength / 1e6).toFixed(1)} MB from ${new URL(url).host}`);
  return buffer;
}

async function fetchFoodkeeper(dest: string): Promise<void> {
  let buffer: ArrayBuffer;
  try {
    buffer = await download(FOODKEEPER_URL);
  } catch (error) {
    console.warn(`  fsis.usda.gov refused (${error}); falling back to web.archive.org mirror`);
    buffer = await download(FOODKEEPER_MIRROR);
  }

  // The archived copy is served with its original gzip encoding intact.
  let bytes = new Uint8Array(buffer);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    bytes = new Uint8Array(gunzipSync(bytes));
  }

  const text = new TextDecoder().decode(bytes);
  const parsed = JSON.parse(text) as { sheets?: unknown[] };
  if (!Array.isArray(parsed.sheets)) {
    throw new Error("FoodKeeper payload has no `sheets` array — upstream format changed.");
  }
  await Bun.write(dest, text);
}

async function fetchSrLegacy(zipPath: string, dir: string): Promise<void> {
  const buffer = await download(SR_LEGACY_URL);
  await Bun.write(zipPath, buffer);

  // Only the tables the build reads; food_nutrient.csv alone is ~36 MB.
  const wanted = ["food.csv", "food_nutrient.csv", "nutrient.csv", "food_category.csv"];
  // -j (junk paths) must sit with the other flags before the archive: unzip
  // silently ignores it after `-d` and recreates the archive's nested folder.
  const proc = Bun.spawnSync(["unzip", "-oqj", zipPath, ...wanted.map((f) => `*/${f}`), "-d", dir]);
  if (proc.exitCode !== 0) {
    throw new Error(
      `unzip failed (exit ${proc.exitCode}): ${proc.stderr.toString() || "is `unzip` installed?"}`,
    );
  }
  // unzip exits 0 when a pattern matches nothing, so confirm rather than trust.
  for (const name of wanted) {
    if (!(await Bun.file(join(dir, name)).exists())) {
      throw new Error(`unzip reported success but ${name} is missing from ${dir}`);
    }
  }
}

ensureDir(CACHE_DIR);
const srDir = join(CACHE_DIR, "sr_legacy");

const foodkeeperPath = join(CACHE_DIR, "foodkeeper.json");
if (force || !(await Bun.file(foodkeeperPath).exists())) {
  console.log("FoodKeeper (FSIS):");
  await fetchFoodkeeper(foodkeeperPath);
} else {
  console.log("FoodKeeper (FSIS): cached");
}

if (force || !(await Bun.file(join(srDir, "food_nutrient.csv")).exists())) {
  console.log("SR Legacy (USDA FoodData Central):");
  ensureDir(srDir);
  await fetchSrLegacy(join(CACHE_DIR, "sr_legacy.zip"), srDir);
} else {
  console.log("SR Legacy (USDA FoodData Central): cached");
}

console.log(`\nRaw sources in ${CACHE_DIR}`);
