import { hkdfSync } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import type { UserRole } from "./db";
import { env } from "./env";

// Both token kinds below are record-access tokens for the `user` access
// method defined in db/schema.surql — SurrealDB verifies them with the same
// HS512 key and routes them through the access method's AUTHENTICATE clause.
// This is SurrealDB's documented "issue your own tokens" pattern; it is not an
// admin/service credential.

const SESSION_TTL = "12h"; // keep in sync with DURATION FOR TOKEN in db/schema.surql

async function mintAccessToken(
  claims: Record<string, unknown>,
  ttl: string,
): Promise<string> {
  const { namespace, database, authJwtKey, appUrl } = env();
  return new SignJWT({ ns: namespace, db: database, ac: "user", ...claims })
    .setProtectedHeader({ alg: "HS512", typ: "JWT" })
    .setIssuedAt()
    .setIssuer(appUrl)
    .setExpirationTime(ttl)
    .sign(new TextEncoder().encode(authJwtKey));
}

// Session token for a known user record. Used for OAuth sessions; password
// sessions use the token SurrealDB itself issues on signin/signup.
export function mintSessionToken(userId: string): Promise<string> {
  return mintAccessToken({ id: userId }, SESSION_TTL);
}

// Short-lived bridge token handed to SurrealDB right after Arctic completes
// the Google code exchange. The AUTHENTICATE clause creates the user on first
// login and resolves the existing record afterwards.
//
// `role` is kept apart from `identity` because it is not Google's to tell us:
// the identity fields come from a verified Google ID token, while the role is
// what this person clicked on our own sign-up form. The AUTHENTICATE clause
// only reads it when creating the account, so passing it on a returning user's
// login is a no-op rather than a promotion.
export function mintGoogleBridgeToken(
  identity: {
    google_sub: string;
    email?: string;
    name?: string;
    picture?: string;
  },
  role?: UserRole,
): Promise<string> {
  return mintAccessToken({ provider: "google", ...identity, ...(role ? { role } : {}) }, "5m");
}

// ---------------------------------------------------------------------------
// Group invite links
// ---------------------------------------------------------------------------
// An invite link is a bearer token: whoever holds it may join the group it
// names. That is a different job from the record-access tokens above, so it
// gets its own key rather than reusing the SurrealDB one directly — HKDF
// derives an independent secret from the same env var, so a token minted for
// one purpose can never verify for the other even though setup stays a single
// key. The audience claim below is belt-and-braces on top of that.

const INVITE_AUDIENCE = "gh7:group-invite";
const INVITE_TTL = "7d";

// Fixed salt: HKDF needs a domain separator, not a per-token secret, and the
// input key material is already high-entropy.
const INVITE_KEY_SALT = "gh7-invite-link";

let cachedInviteKey: Uint8Array | null = null;

function inviteKey(): Uint8Array {
  cachedInviteKey ??= new Uint8Array(
    hkdfSync("sha512", env().authJwtKey, INVITE_KEY_SALT, INVITE_AUDIENCE, 64),
  );
  return cachedInviteKey;
}

export type InviteToken = { token: string; expiresAt: string };

export async function mintGroupInviteToken(
  channelId: string,
  invitedBy: string,
): Promise<InviteToken> {
  const { appUrl } = env();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const token = await new SignJWT({ gid: channelId, by: invitedBy })
    .setProtectedHeader({ alg: "HS512", typ: "JWT" })
    .setIssuedAt()
    .setIssuer(appUrl)
    .setAudience(INVITE_AUDIENCE)
    .setExpirationTime(INVITE_TTL)
    .sign(inviteKey());
  return { token, expiresAt: expiresAt.toISOString() };
}

// Returns the group id the token admits its holder to, or null when the token
// is forged, tampered with, expired, or meant for something else.
export async function readGroupInviteToken(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, inviteKey(), {
      issuer: env().appUrl,
      audience: INVITE_AUDIENCE,
      algorithms: ["HS512"],
    });
    return typeof payload.gid === "string" ? payload.gid : null;
  } catch {
    return null;
  }
}
