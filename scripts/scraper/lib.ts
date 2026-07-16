// Shared helpers for the data pipeline in scripts/scraper/.
//
// Raw downloads live in scripts/scraper/.cache/ (gitignored); generated
// outputs are committed under db/data/.
import { existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const CACHE_DIR = fileURLToPath(new URL("./.cache/", import.meta.url));
export const DATA_DIR = fileURLToPath(new URL("../../db/data/", import.meta.url));

// fsis.usda.gov and cookpad.com both reject default fetch/curl agents, so we
// send a plain desktop browser identity. Volume is tiny and rate-limited.
export const BROWSER_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  retries = 3,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1500 * 2 ** (attempt - 1));
    try {
      const response = await fetch(url, {
        ...init,
        headers: { "User-Agent": BROWSER_UA, ...(init.headers ?? {}) },
      });
      // Retry only transient statuses; other 4xx are the caller's problem.
      if (response.ok || (response.status < 500 && response.status !== 429)) {
        return response;
      }
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`GET ${url} failed after ${retries + 1} attempts: ${lastError}`);
}

// Minimal RFC 4180 CSV reader (quoted fields, escaped quotes, newlines in
// fields). Callback style so the 36MB food_nutrient.csv never materializes
// as one giant array.
export function csvEach(text: string, onRow: (row: string[]) => void): void {
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      onRow(row);
      field = "";
      row = [];
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    onRow(row);
  }
}

export async function writeJson(path: string, data: unknown): Promise<void> {
  await Bun.write(path, `${JSON.stringify(data, null, 2)}\n`);
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
