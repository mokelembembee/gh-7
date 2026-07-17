import { decodeIdToken, generateCodeVerifier, generateState, Google } from "arctic";
import { Elysia, t } from "elysia";
import { mapDbError, serializeUser, withDb, type UserRecord } from "./db";
import { env, googleEnv } from "./env";
import { conflict, unauthorized } from "./errors";
import { mintGoogleBridgeToken, mintSessionToken } from "./tokens";

import { SESSION_COOKIE, SESSION_TTL_SECONDS as SESSION_MAX_AGE } from "./session";

const OAUTH_COOKIE_MAX_AGE = 60 * 10;

const STATE_COOKIE = "google_oauth_state";
const VERIFIER_COOKIE = "google_code_verifier";
// The role picked on the sign-up form, parked across the trip to Google. Google
// redirects the browser back to a fixed callback URL, so a cookie is the only
// way the intent survives; it shares the 10-minute life of the two above.
const ROLE_COOKIE = "google_signup_role";

const baseCookie = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
} as const;

// Elysia's reactive cookie jar, kept loose here so helpers work on any key.
type CookieJar = Record<
  string,
  { value: string | undefined; set: (opts: Record<string, unknown>) => unknown }
>;

const setCookie = (jar: CookieJar, name: string, value: string, maxAge: number) =>
  jar[name].set({ ...baseCookie, value, maxAge });
const clearCookie = (jar: CookieJar, name: string) =>
  jar[name].set({ ...baseCookie, value: "", maxAge: 0 });

const credentialsBody = t.Object({
  username: t.String({ pattern: "^[a-zA-Z0-9_]{3,32}$" }),
  password: t.String({ minLength: 8, maxLength: 256 }),
});

const signupBody = t.Object({
  ...credentialsBody.properties,
  // RBAC is decorative for now, so letting sign-ups pick a role is fine; the
  // schema ASSERT restricts the values either way.
  role: t.Optional(t.Union([t.Literal("client"), t.Literal("tenant")])),
});

const googleClient = () => {
  const config = googleEnv();
  if (!config) return null;
  return new Google(config.clientId, config.clientSecret, config.redirectUri);
};

type GoogleIdClaims = { sub: string; email?: string; name?: string; picture?: string };

export const authRoutes = new Elysia({ prefix: "/auth" })
  // ------------------------------------------------------------------
  // username / password (SurrealDB SIGNUP / SIGNIN clauses do the work)
  // ------------------------------------------------------------------
  .post(
    "/signup",
    async ({ body, cookie }) => {
      try {
        const { token, user } = await withDb(async (db) => {
          const tokens = await db.signup({
            access: "user",
            variables: {
              username: body.username,
              password: body.password,
              ...(body.role ? { role: body.role } : {}),
            },
          });
          return { token: tokens.access, user: (await db.auth<UserRecord>())! };
        });
        setCookie(cookie as CookieJar, SESSION_COOKIE, token, SESSION_MAX_AGE);
        return { user: serializeUser(user) };
      } catch (error) {
        // The API validates username/password/role shape ahead of the SIGNUP
        // clause, so the unique username index is the one rejection left.
        throw mapDbError(error, conflict("That username is already taken."));
      }
    },
    { body: signupBody },
  )
  .post(
    "/signin",
    async ({ body, cookie }) => {
      try {
        const { token, user } = await withDb(async (db) => {
          const tokens = await db.signin({
            access: "user",
            variables: { username: body.username, password: body.password },
          });
          return { token: tokens.access, user: (await db.auth<UserRecord>())! };
        });
        setCookie(cookie as CookieJar, SESSION_COOKIE, token, SESSION_MAX_AGE);
        return { user: serializeUser(user) };
      } catch (error) {
        throw mapDbError(error, unauthorized("Invalid username or password."));
      }
    },
    { body: credentialsBody },
  )
  // ------------------------------------------------------------------
  // session
  // ------------------------------------------------------------------
  .get("/me", async ({ cookie, status }) => {
    const jar = cookie as CookieJar;
    const token = jar[SESSION_COOKIE].value;
    if (!token) return status(401, { error: "Not signed in." });
    let user: UserRecord | undefined;
    try {
      user = await withDb(async (db) => await db.auth<UserRecord>(), token);
    } catch (error) {
      // Only a database-side rejection means the session is bad; an
      // unreachable database says nothing about it, so keep the cookie.
      const mapped = mapDbError(error, unauthorized("Session expired or invalid."));
      if (mapped.status === 401) clearCookie(jar, SESSION_COOKIE);
      throw mapped;
    }
    if (!user) {
      clearCookie(jar, SESSION_COOKIE);
      return status(401, { error: "Session expired or invalid." });
    }
    return { user: serializeUser(user) };
  })
  .post("/logout", ({ cookie }) => {
    // Stateless record-access tokens: clearing the cookie ends the browser
    // session; the token itself stays valid until its 12h exp.
    clearCookie(cookie as CookieJar, SESSION_COOKIE);
    return { ok: true };
  })
  // ------------------------------------------------------------------
  // Google OAuth 2.0 (Arctic)
  // ------------------------------------------------------------------
  .get("/google", ({ query, cookie, redirect, status }) => {
    const google = googleClient();
    if (!google) {
      return status(503, {
        error: "Google OAuth is not configured (set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).",
      });
    }
    const jar = cookie as CookieJar;
    const state = generateState();
    const codeVerifier = generateCodeVerifier();
    setCookie(jar, STATE_COOKIE, state, OAUTH_COOKIE_MAX_AGE);
    setCookie(jar, VERIFIER_COOKIE, codeVerifier, OAUTH_COOKIE_MAX_AGE);
    // Sign-in sends no role and must not inherit one an abandoned sign-up left
    // behind, so the miss clears rather than falls through.
    if (query.role === "client" || query.role === "tenant") {
      setCookie(jar, ROLE_COOKIE, query.role, OAUTH_COOKIE_MAX_AGE);
    } else {
      clearCookie(jar, ROLE_COOKIE);
    }
    const url = google.createAuthorizationURL(state, codeVerifier, ["openid", "email", "profile"]);
    return redirect(url.toString(), 302);
  })
  .get("/google/callback", async ({ query, cookie, redirect }) => {
    const jar = cookie as CookieJar;
    const storedState = jar[STATE_COOKIE].value;
    const codeVerifier = jar[VERIFIER_COOKIE].value;
    const storedRole = jar[ROLE_COOKIE].value;
    clearCookie(jar, STATE_COOKIE);
    clearCookie(jar, VERIFIER_COOKIE);
    clearCookie(jar, ROLE_COOKIE);

    // Browser-facing endpoint: report failures on the login form instead of in
    // a JSON body. Both exits name a real screen rather than leaving `/` to work
    // it out, because `/` is the landing (src/app/page.tsx) — it is the pitch,
    // not a router. It has nowhere to show an OAuth error, and forwarding a
    // signed-in reader off it would cost everyone else the page. /login already
    // reads `auth_error` and has the wording for each reason.
    //
    // Elysia's redirect() is Response.redirect(), which only accepts absolute
    // URLs.
    const at = (path: string) => new URL(path, env().appUrl).toString();
    const fail = (reason: string) =>
      redirect(at(`/login?auth_error=${encodeURIComponent(reason)}`), 302);

    const google = googleClient();
    if (!google) return fail("google_not_configured");
    if (query.error) return fail(query.error);
    const { code, state } = query;
    if (!code || !state || !storedState || !codeVerifier || state !== storedState) {
      return fail("invalid_oauth_state");
    }

    try {
      const tokens = await google.validateAuthorizationCode(code, codeVerifier);
      const claims = decodeIdToken(tokens.idToken()) as GoogleIdClaims;

      // Bridge the verified Google identity into SurrealDB: the `user` record
      // access verifies this token's signature and its AUTHENTICATE clause
      // creates or resolves the user record — no admin credentials involved.
      const bridge = await mintGoogleBridgeToken(
        {
          google_sub: claims.sub,
          email: claims.email,
          name: claims.name,
          picture: claims.picture,
        },
        storedRole === "client" || storedRole === "tenant" ? storedRole : undefined,
      );
      const user = await withDb(async (db) => (await db.auth<UserRecord>())!, bridge);

      const session = await mintSessionToken(user.id.toString());
      setCookie(jar, SESSION_COOKIE, session, SESSION_MAX_AGE);
      // Same fork as the login form: a tenant belongs in their shop, and nothing
      // in the app links to /vendor. `user.role` is what the database actually
      // stored, which is the requested role only on a first login — a returning
      // client stays a client however this round trip started.
      return redirect(at(user.role === "tenant" ? "/vendor" : "/chat"), 302);
    } catch (error) {
      console.error("Google OAuth callback failed:", error);
      return fail("oauth_failed");
    }
  });
