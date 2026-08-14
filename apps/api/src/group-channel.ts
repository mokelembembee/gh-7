// Session → current user, the one helper the non-chat routes share (market,
// vendor, search, pantry, prefs). The chat modules have their own copy in
// src/server/chat/context.ts; this stays for everything else. (Everything
// Stream-specific that used to live here left with the Stream backend.)
import { requireUser, type CurrentUser } from "./current-user";
import { unauthorized } from "./errors";
import { SESSION_COOKIE } from "./session";

type CookieJar = Record<string, { value: string | undefined }>;

export async function currentUser(cookie: unknown): Promise<{ user: CurrentUser; token: string }> {
  const token = (cookie as CookieJar)[SESSION_COOKIE]?.value;
  if (!token) throw unauthorized("Not signed in.");
  const user = await requireUser(token);
  return { user, token };
}
