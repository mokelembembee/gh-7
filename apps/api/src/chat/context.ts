// Shared context for the SurrealDB-native chat server modules.
//
// The two-actor model (db/schema.surql "CHAT"):
//   • asUser  — runs under the caller's own record-access token. Used for a
//     user's own expressions: opening a group, sending/editing their message,
//     reacting, leaving.
//   • asMyster — runs under the minted token of Myster, the chat system actor.
//     Used for writes the schema reserves to it: adding/accepting members,
//     driving the cook session, pinning, moderation, and the system/automod
//     voice. Its token is minted from the key the app already holds (no new
//     credential) and is NEVER sent to a browser — so the API is the only path
//     to those writes, the SurrealDB analogue of Stream's stripped grants.
import type { Surreal } from "surrealdb";
import { RecordId } from "surrealdb";
import { withDb } from "../db";
import { requireUser, type CurrentUser } from "../current-user";
import { SESSION_COOKIE } from "../session";
import { forbidden, unauthorized } from "../errors";
import { mintSessionToken } from "../tokens";

export const MYSTER_RID = "user:myster";

type CookieJar = Record<string, { value: string | undefined }>;

/** Resolve the signed-in user and their token from the request cookie jar. */
export async function currentUser(cookie: unknown): Promise<{ user: CurrentUser; token: string }> {
  const token = (cookie as CookieJar)[SESSION_COOKIE]?.value;
  if (!token) throw unauthorized("Not signed in.");
  const user = await requireUser(token);
  return { user, token };
}

/** Run a query under the caller's own token (their permissions apply). */
export function asUser<T>(token: string, fn: (db: Surreal) => Promise<T>): Promise<T> {
  return withDb(fn, token);
}

/** Run a query as Myster, the chat system actor. */
export async function asMyster<T>(fn: (db: Surreal) => Promise<T>): Promise<T> {
  return withDb(fn, await mintSessionToken(MYSTER_RID));
}

/** SurrealDB denies a write with an empty result (not an error); treat that as forbidden. */
export function assertWrote<T>(result: T | undefined | null, message: string): T {
  if (result === undefined || result === null || (Array.isArray(result) && result.length === 0)) {
    throw forbidden(message);
  }
  return result;
}

/** First row of a query result, or undefined. */
export function firstRow<T = Record<string, unknown>>(res: unknown): T | undefined {
  const arr = Array.isArray(res) ? (res as unknown[]) : [];
  const rows = Array.isArray(arr[0]) ? (arr[0] as unknown[]) : arr;
  return rows[0] as T | undefined;
}

export const userRid = (uid: string): RecordId => new RecordId("user", uid);
export const groupRid = (id: string): RecordId =>
  new RecordId("group", id.includes(":") ? id.slice(id.indexOf(":") + 1) : id);
