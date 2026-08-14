// Server-only environment access. Validated lazily and cached so that
// `next build` succeeds without a configured environment.

export type ServerEnv = {
  surrealUrl: string;
  // Browser-facing SurrealDB WebSocket URL for the client's own live-query
  // connection (see src/lib/surreal-live.ts). Defaults to SURREAL_URL with
  // http→ws + /rpc; override with SURREAL_WS_URL when the DB is reachable at a
  // different address from the browser than from the server (e.g. behind a proxy).
  surrealWsUrl: string;
  namespace: string;
  database: string;
  authJwtKey: string;
  // Public origin of the WEB app (apps/web). Where the browser is sent after
  // login and the CORS allow-origin. Distinct from apiUrl since the two now run
  // on separate origins (no proxy).
  appUrl: string;
  // Public origin of THIS API. Used to build the OAuth redirect URI, because
  // Google redirects back to a route this server owns — not the web app.
  apiUrl: string;
};

export type GoogleEnv = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type S3Env = {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint?: string; // MinIO / Cloudflare R2 / other S3-compatible host
  forcePathStyle: boolean; // MinIO needs path-style URLs
  publicUrl: string; // base URL objects are served from (…/{key})
};

let cachedEnv: ServerEnv | null = null;

export function env(): ServerEnv {
  if (cachedEnv) return cachedEnv;

  const missing: string[] = [];
  const read = (name: string): string => {
    const value = process.env[name];
    if (!value) missing.push(name);
    return value ?? "";
  };

  const surrealUrl = read("SURREAL_URL");
  const next: ServerEnv = {
    surrealUrl,
    surrealWsUrl:
      process.env.SURREAL_WS_URL || surrealUrl.replace(/^http/, "ws").replace(/\/$/, "") + "/rpc",
    namespace: read("SURREAL_NAMESPACE"),
    database: read("SURREAL_DATABASE"),
    authJwtKey: read("SURREAL_AUTH_JWT_KEY"),
    appUrl: process.env.APP_URL ?? "http://localhost:3000",
    apiUrl: process.env.API_URL ?? "http://localhost:3300",
  };
  if (missing.length > 0) {
    throw new Error(`Missing environment variables: ${missing.join(", ")} (see .env.example)`);
  }
  if (next.authJwtKey.length < 64) {
    throw new Error("SURREAL_AUTH_JWT_KEY must be at least 64 chars (openssl rand -hex 64)");
  }

  cachedEnv = next;
  return next;
}

// Myster's brain (src/server/myster.ts). Optional, and the one integration
// whose absence is silent rather than a 503: without a key he still narrates
// every room transition — he just doesn't chime in on the conversation.
//
// The model is configurable because the right one changes faster than this
// codebase will, and because the default is chosen for the job rather than for
// being the best available: he writes one short chat line while a room waits,
// so small and fast beats clever. Override with OPENAI_MODEL.
export function openaiEnv(): { apiKey: string; model: string } | null {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  return { apiKey, model: process.env.OPENAI_MODEL || "gpt-4o-mini" };
}

/**
 * Whether opening a shop requires having signed up as a `tenant`.
 *
 * Default FALSE: any signed-in user may sell. That is not laziness — a Google
 * account is hardcoded to 'client' at first login and `user.role` is immutable
 * after (db/schema.surql), so requiring the role means no Google user can ever
 * be a vendor. Turn it on when there is real onboarding to gate it behind.
 *
 * THE DATABASE IS WHERE THIS IS ENFORCED. scripts/migrate.ts reads the same
 * variable to substitute `{{VENDOR_ROLE_GATE}}` into the `vendor` table's create
 * permission, so **changing it means re-running `bun run db:migrate`** — flipping
 * the env alone changes only the error message, not the rule. The check in
 * src/server/vendor.ts exists to say something readable before SurrealDB says
 * nothing at all (a denial there is a silent no-op).
 */
export const vendorRequiresTenantRole = (): boolean =>
  /^(1|true|yes)$/i.test(process.env.VENDOR_REQUIRE_TENANT_ROLE ?? "");

// S3-compatible media storage (chat image uploads), optional at boot like the
// integrations above: the upload endpoint returns a clear 503 until it's set.
// SurrealDB isn't a blob store, so uploaded photos live here and messages carry
// their URL. Works with AWS S3, MinIO (self-hosted), Cloudflare R2, etc.
export function s3Env(): S3Env | null {
  const bucket = process.env.S3_BUCKET;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  const publicUrl = process.env.S3_PUBLIC_URL;
  if (!bucket || !accessKeyId || !secretAccessKey || !publicUrl) return null;
  const endpoint = process.env.S3_ENDPOINT || undefined;
  return {
    bucket,
    region: process.env.S3_REGION || "us-east-1",
    accessKeyId,
    secretAccessKey,
    endpoint,
    // A custom endpoint (MinIO) almost always needs path-style; allow an override.
    forcePathStyle:
      /^(1|true|yes)$/i.test(process.env.S3_FORCE_PATH_STYLE ?? "") || Boolean(endpoint),
    publicUrl,
  };
}

// Google OAuth is optional at boot: routes depending on it return a clear
// error when it is not configured.
export function googleEnv(): GoogleEnv | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    redirectUri: new URL("/api/auth/google/callback", env().apiUrl).toString(),
  };
}
