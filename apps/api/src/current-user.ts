import { mapDbError, serializeUser, withDb, type SessionUser, type UserRecord } from "./db";
import { unauthorized } from "./errors";

// SessionUser plus the raw record-id part, which doubles as the user's
// Stream Chat id (Stream ids allow [a-z0-9@_-]; SurrealDB's ":" does not fly).
export type CurrentUser = SessionUser & { uid: string };

function toCurrentUser(record: UserRecord): CurrentUser {
  return { ...serializeUser(record), uid: String(record.id.id) };
}

// Resolves a session cookie token to its user or throws 401. Hits the
// database each call, so deleted users fail immediately (the AUTHENTICATE
// clause in db/schema.surql re-fetches the record).
export async function requireUser(token: string | undefined): Promise<CurrentUser> {
  if (!token) throw unauthorized("Not signed in.");
  let record: UserRecord | undefined;
  try {
    record = await withDb(async (db) => await db.auth<UserRecord>(), token);
  } catch (error) {
    throw mapDbError(error, unauthorized("Session expired or invalid."));
  }
  if (!record) throw unauthorized("Session expired or invalid.");
  return toCurrentUser(record);
}

// Directory lookup for group invites, run as the requesting user — the user
// table lets any signed-in user read public profile fields (email and
// google_sub stay owner-only via field permissions).
export async function findUserByUsername(
  token: string,
  username: string,
): Promise<CurrentUser | null> {
  const record = await withDb(async (db) => {
    const [rows] = await db.query<[UserRecord[]]>(
      "SELECT * FROM user WHERE username = $username LIMIT 1",
      { username },
    );
    return rows?.[0];
  }, token);
  return record ? toCurrentUser(record) : null;
}
