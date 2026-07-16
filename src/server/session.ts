// Session cookie constants. Kept dependency-free so React Server Components
// (e.g. the root redirect page) can import them without pulling in the
// SurrealDB client.
export const SESSION_COOKIE = "session";

// Matches `DURATION FOR TOKEN 12h` on the `user` access in db/schema.surql —
// the cookie should not outlive the token it carries.
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
