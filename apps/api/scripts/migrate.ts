// Applies db/schema.surql to SurrealDB. Run with: bun run db:migrate
//
// This script is deploy/dev tooling and is the ONLY place root credentials are
// used. The application runtime (src/server/*) authenticates exclusively
// through the `user` record access — it never sees these credentials.
import { readFileSync } from "node:fs";
import { Surreal } from "surrealdb";

function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing environment variable ${name} (see .env.example)`);
    process.exit(1);
  }
  return value;
}

const url = need("SURREAL_URL");
const namespace = need("SURREAL_NAMESPACE");
const database = need("SURREAL_DATABASE");
const key = need("SURREAL_AUTH_JWT_KEY");
const rootUser = need("SURREAL_ROOT_USER");
const rootPass = need("SURREAL_ROOT_PASS");

// These values are interpolated into SurrealQL below — keep them boring.
for (const [name, value] of [
  ["SURREAL_NAMESPACE", namespace],
  ["SURREAL_DATABASE", database],
] as const) {
  if (!/^[a-zA-Z0-9_]+$/.test(value)) {
    console.error(`${name} must match [a-zA-Z0-9_]+, got: ${value}`);
    process.exit(1);
  }
}
if (!/^[A-Za-z0-9+/=_-]{64,}$/.test(key)) {
  console.error(
    "SURREAL_AUTH_JWT_KEY must be at least 64 chars (HS512). Generate one with: openssl rand -hex 64",
  );
  process.exit(1);
}

// Who may open a shop. Both branches are a boolean SurrealQL expression dropped
// into the `vendor` table's create permission, so the schema reads the same
// either way — only the rule changes.
//
// Default: anyone signed in. Requiring the role locks vendors to accounts that
// asked to sell at signup — either door can, Google included, but `role` is
// immutable after (see the AUTHENTICATE clause), so a cook who changes their
// mind needs a second account. This is the ONLY place the rule is real — the
// check in src/server/vendor.ts just makes the refusal readable, so changing the
// env without re-running this does nothing.
const requireTenantRole = /^(1|true|yes)$/i.test(process.env.VENDOR_REQUIRE_TENANT_ROLE ?? "");
const vendorRoleGate = requireTenantRole ? "$auth.role = 'tenant'" : "$auth.id != NONE";

const schema = readFileSync(new URL("../db/schema.surql", import.meta.url), "utf8")
  .replaceAll("{{AUTH_JWT_KEY}}", key)
  .replaceAll("{{VENDOR_ROLE_GATE}}", vendorRoleGate);

const db = new Surreal();
try {
  await db.connect(url, {
    authentication: { username: rootUser, password: rootPass },
  });
  await db.query(`DEFINE NAMESPACE IF NOT EXISTS ${namespace};`);
  await db.use({ namespace, database });
  await db.query(`DEFINE DATABASE IF NOT EXISTS ${database};`);
  await db.query(schema);
  // Myster, the chat system actor (db/schema.surql "CHAT"): the API mints its
  // record-access token to add members, drive the cook session, and speak the
  // system/automod voice. The `user` table is `FOR create NONE`, so only this
  // root-context tooling can materialise it. Idempotent.
  await db.query("UPSERT user:myster CONTENT { name: 'Myster', role: 'client' };");
  console.log(`Schema applied to ${namespace}/${database} at ${url}`);
} finally {
  await db.close().catch(() => {});
}
