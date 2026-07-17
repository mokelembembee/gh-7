# Authentication

Authentication is built entirely on SurrealDB's native [`DEFINE ACCESS ... TYPE RECORD`](https://surrealdb.com/docs/surrealql/statements/define/access/record)
mechanics. The application runtime holds **no root/admin/service credentials**:
every request reaches the database either anonymously (signup/signin, which
SurrealDB itself gates through the access method) or authenticated as the end
user's own record via a record-access token. Root credentials exist only in
`scripts/migrate.ts`, which is dev/deploy tooling for applying
[`db/schema.surql`](../db/schema.surql).

The HTTP layer is an [Elysia](https://elysiajs.com) app (`src/server/app.ts`)
mounted into Next.js through the catch-all route
`src/app/api/[[...slugs]]/route.ts` — Elysia speaks standard
Request/Response, so `app.handle` plugs straight into a route handler.

## Login methods

### Username + password

Handled 100% inside SurrealDB by the `user` access method:

- `POST /api/auth/signup` → `db.signup()` → the access method's `SIGNUP`
  clause creates the record with an argon2 hash (`crypto::argon2::generate`).
  No email verification. Optional `role` field (`client` default, `tenant`
  allowed).
- `POST /api/auth/signin` → `db.signin()` → the `SIGNIN` clause verifies with
  `crypto::argon2::compare`.

Both return a SurrealDB-issued HS512 record-access token (12h, `DURATION FOR
TOKEN`), which the API stores in an `HttpOnly` `session` cookie.

### Google OAuth 2.0 (Arctic)

`GET /api/auth/google` starts the standard authorization-code + PKCE flow via
[Arctic](https://arcticjs.dev) (state + code verifier in short-lived HttpOnly
cookies). The callback exchanges the code, then bridges the verified Google
identity into SurrealDB natively:

1. Arctic validates the code exchange directly against Google's token
   endpoint and decodes the ID token claims (`sub`, `email`, `name`).
2. The API mints a **5-minute "bridge" token** — a JWT signed with the same
   HS512 key configured on the `user` access method (`WITH JWT ALGORITHM
   HS512 KEY ...`), carrying `{ ns, db, ac: "user", provider: "google",
   google_sub, email, name }`. This is SurrealDB's documented
   "issue your own record-access tokens" pattern, not a service credential.
3. `db.authenticate(bridgeToken)` → SurrealDB verifies the signature and runs
   the access method's `AUTHENTICATE` clause, which (with clause-level
   permissions) **creates the user record on first login** or resolves the
   existing one by `google_sub`.
4. The API mints a 12h session token for the resolved record id and sets the
   same `session` cookie as the password flow.

Why the bridge token instead of handing SurrealDB the Google ID token
directly: SurrealDB routes JWTs to access methods via `ns`/`db`/`ac` claims,
which Google tokens cannot carry (that's why SurrealDB's own OIDC examples use
providers with custom-claim support, e.g. Auth0/Cognito).

Per-request session validation always re-runs the `AUTHENTICATE` clause;
`$auth.id != NONE` forces a record fetch, so tokens of deleted users fail.

### No account linking (on purpose)

A password account's email is unverified, so linking a Google login to an
existing password account by email would let an attacker pre-register someone
else's address and capture their future Google sign-in. Password and Google
identities therefore stay separate records until verified linking exists.

## RBAC

`user.role` is `'client' | 'tenant'` (schema `ASSERT`), default `client`. Users
cannot change their own role: the field is `PERMISSIONS FOR update NONE`, which
SurrealDB enforces even through the "update own record" table permission.

**Roles gate nothing by default.** `vendor` is the only table that has ever
referenced `$auth.role`, and it does so only when `VENDOR_REQUIRE_TENANT_ROLE` is
set — otherwise anyone signed in may open a shop, and the role merely decides
where sign-in lands you. See [vendor.md](vendor.md).

The sign-up form asks which one you are, and **both doors can produce either
role.** Password sign-up passes `role` to the `SIGNUP` clause. Google sign-up
carries the choice as a `?role=` on `/api/auth/google`, parked in the
`google_signup_role` cookie across the trip out and read back in the callback,
which mints it into the bridge token as a `role` claim for the `AUTHENTICATE`
clause. That claim is only ever spent on a `CREATE`: an existing `google_sub`
returns before it is read, so re-authenticating cannot promote anyone.

One thing to know before writing service code against a permission:
**a denial is a silent no-op.** SurrealDB answers the write with an empty result
and status OK rather than raising, so code that does not check will report
success for a write that never happened.

## Endpoints

| Route | Method | Body | Result |
| --- | --- | --- | --- |
| `/api/auth/signup` | POST | `{username, password, role?}` | `{user}` + session cookie |
| `/api/auth/signin` | POST | `{username, password}` | `{user}` + session cookie |
| `/api/auth/me` | GET | — | `{user}` or 401 |
| `/api/auth/logout` | POST | — | clears cookie |
| `/api/auth/google` | GET | — | 302 to Google |
| `/api/auth/google/callback` | GET | — | 302 to `/` (or `/?auth_error=...`) |

```sh
curl -c jar.txt -H 'content-type: application/json' \
  -d '{"username":"alice","password":"correct-horse-1"}' \
  http://localhost:3000/api/auth/signup
curl -b jar.txt http://localhost:3000/api/auth/me
```

### Error semantics

SurrealDB failures are split into two classes (`mapDbError` in
`src/server/db.ts`): a database-side rejection (the SDK's `ServerError`
family — duplicate username, bad credentials, invalid/expired token) maps to
that flow's own 4xx, while anything transport-shaped (connection refused,
timeout) returns **503 “Database is unreachable — is SurrealDB running?”**
with the underlying error logged server-side. A 503 never clears the session
cookie — an unreachable database says nothing about the session, so sessions
survive a database restart. Signup answers 409 only when the username really
is taken.

## Local setup

```sh
cp .env.example .env.local            # then: openssl rand -hex 64 -> SURREAL_AUTH_JWT_KEY
bun run db:start                      # SurrealDB (rocksdb://.data/dev), root creds are dev-only
bun run db:migrate                    # applies db/schema.surql (substitutes the JWT key)
bun dev
```

For Google login, create an OAuth client at
<https://console.cloud.google.com/apis/credentials> with redirect URI
`http://localhost:3000/api/auth/google/callback` and fill
`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.

## Profile pictures

Google's `picture` claim is captured at first login and stored on
`user.image` (`db/schema.surql`), then mirrored onto the Stream user as
`image` in `upsertStreamUser` — which is what makes member avatars resolve in
chat with no extra lookup. The field is readable by any signed-in user (like
`name`, unlike `email`), since group members see each other's faces.
`next.config.ts` allows `*.googleusercontent.com` for `next/image`
accordingly. Password accounts have no picture and fall back to initials in
the UI.

## Known limitations / next steps

- **No revocation**: session tokens are stateless JWTs; logout clears the
  cookie but the token stays valid until its 12h expiry. SurrealDB's
  refresh/bearer access (`WITH REFRESH`) would be the native upgrade path.
- Google profile data (`email`, `name`, `image`) is captured at first login
  only — a later avatar change on the Google account won't propagate.
- **The role is still immutable, and nothing offers to change it.** Picking
  `client` on the sign-up form and later wanting to sell means making a second
  account: `role` is `PERMISSIONS FOR update NONE`, so no endpoint can promote
  anyone. The form warns about this at the point of choosing. A real fix is a
  role-change flow that an admin or the account itself can drive — until then
  the warning is the whole mitigation.
- The role picker trusts the client, deliberately: anyone can POST
  `role: 'tenant'` to `/api/auth/signup`, exactly as anyone can click the button.
  That is fine while RBAC is decorative and `VENDOR_REQUIRE_TENANT_ROLE` is off
  by default — the roles sort people into the right screen rather than guarding
  anything. Turning the gate on makes this a real trust boundary, and then
  sign-up should stop being the place the role is decided.
