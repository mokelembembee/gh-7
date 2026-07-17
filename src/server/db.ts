import {
  MAXIMUM_VERSION,
  MINIMUM_VERSION,
  RecordId,
  ServerError,
  Surreal,
  UnsupportedVersionError,
} from "surrealdb";
import { env } from "./env";
import { serviceUnavailable, type HttpError } from "./errors";

/**
 * What an account may do: `client` cooks and buys, `tenant` sells.
 *
 * Chosen at sign-up and fixed there — `role` is `PERMISSIONS FOR update NONE`
 * in db/schema.surql, so nothing here or in the UI can change it afterwards.
 */
export type UserRole = "client" | "tenant";

// The user record as stored in SurrealDB (password is never returned — field
// permission `FOR select NONE`).
export type UserRecord = {
  id: RecordId;
  username?: string;
  email?: string;
  name?: string;
  /** Profile picture URL — Google accounts only; see db/schema.surql. */
  image?: string;
  role: UserRole;
  created_at: Date;
};

// The JSON-safe shape returned by the API.
export type SessionUser = {
  id: string;
  username: string | null;
  email: string | null;
  name: string | null;
  image: string | null;
  role: UserRole;
  createdAt: string;
};

export function serializeUser(record: UserRecord): SessionUser {
  return {
    id: record.id.toString(),
    username: record.username ?? null,
    email: record.email ?? null,
    name: record.name ?? null,
    image: record.image ?? null,
    role: record.role,
    createdAt: record.created_at.toISOString(),
  };
}

// Distinguishes "SurrealDB evaluated the request and said no" (ServerError:
// duplicate username, bad credentials, invalid token, ...) from "SurrealDB
// could not be reached at all" (connection refused, timeout). Conflating the
// two is how a stopped database once surfaced as "username already taken" on
// every signup: callers pass the 4xx for a genuine rejection and get a 503
// back for anything infrastructural.
export function mapDbError(error: unknown, rejection: HttpError): HttpError {
  if (error instanceof ServerError) return rejection;
  // Same reasoning one level down: the database answering with a version the
  // SDK cannot drive is not "unreachable", and saying so sends whoever is
  // on call to restart a database that is already running.
  if (error instanceof UnsupportedVersionError) {
    console.error("SurrealDB version unsupported by the client SDK:", error);
    return serviceUnavailable(
      `Database version is unsupported by the client — needs >= ${MINIMUM_VERSION} < ${MAXIMUM_VERSION}`,
    );
  }
  console.error("SurrealDB unreachable:", error);
  return serviceUnavailable("Database is unreachable — is SurrealDB running?");
}

// Opens a per-request connection. The app deliberately holds no standing
// database credentials: a connection is either anonymous (signup/signin,
// gated by the `user` record access) or authenticated with the requesting
// user's own record-access token.
//
// The SDK's version check is left ON. It supports >= 2.1.0 < 4.0.0, which
// covers the server we run, and it costs ~0.1ms on connect — cheap insurance
// against silently talking to a server the SDK cannot drive correctly.
export async function withDb<T>(
  fn: (db: Surreal) => Promise<T>,
  token?: string,
): Promise<T> {
  const { surrealUrl, namespace, database } = env();
  const db = new Surreal();
  await db.connect(surrealUrl, { namespace, database });
  try {
    if (token) await db.authenticate(token);
    return await fn(db);
  } finally {
    await db.close().catch(() => {});
  }
}
