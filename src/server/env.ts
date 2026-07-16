// Server-only environment access. Validated lazily and cached so that
// `next build` succeeds without a configured environment.

export type ServerEnv = {
  surrealUrl: string;
  namespace: string;
  database: string;
  authJwtKey: string;
  appUrl: string;
};

export type GoogleEnv = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type StreamEnv = {
  apiKey: string;
  apiSecret: string;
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

  const next: ServerEnv = {
    surrealUrl: read("SURREAL_URL"),
    namespace: read("SURREAL_NAMESPACE"),
    database: read("SURREAL_DATABASE"),
    authJwtKey: read("SURREAL_AUTH_JWT_KEY"),
    appUrl: process.env.APP_URL ?? "http://localhost:3000",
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

// Stream Chat (getstream.io) is optional at boot, like Google OAuth: chat
// routes return a clear 503 until both keys are set.
export function streamEnv(): StreamEnv | null {
  const apiKey = process.env.STREAM_API_KEY;
  const apiSecret = process.env.STREAM_API_SECRET;
  if (!apiKey || !apiSecret) return null;
  return { apiKey, apiSecret };
}

// Si Mas's brain (src/server/si-mas.ts). Optional, and the one integration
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

// Google OAuth is optional at boot: routes depending on it return a clear
// error when it is not configured.
export function googleEnv(): GoogleEnv | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    redirectUri: new URL("/api/auth/google/callback", env().appUrl).toString(),
  };
}
