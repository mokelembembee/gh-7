import { Elysia } from "elysia";
import { requireUser } from "./current-user";
import { env } from "./env";
import { SESSION_COOKIE } from "./session";
import { mintSessionToken } from "./tokens";

// SurrealDB-native chat (replacing Stream). The browser trades its session
// cookie for a connection descriptor and talks to SurrealDB DIRECTLY over a
// WebSocket for reads + live queries (src/lib/surreal-live.ts); every write
// still goes through the API. The token is a freshly-minted record-access
// session token for this user — the same kind SurrealDB issues on signin
// (src/server/tokens.ts), carrying no more authority than the user already has.
export const chatRoutes = new Elysia({ prefix: "/chat" }).get("/realtime", async ({ cookie }) => {
  const jar = cookie as Record<string, { value: string | undefined }>;
  const user = await requireUser(jar[SESSION_COOKIE]?.value); // 401 if not signed in
  const { surrealWsUrl, namespace, database } = env();
  return {
    user: { id: user.id, username: user.username, name: user.name },
    surreal: {
      url: surrealWsUrl,
      namespace,
      database,
      token: await mintSessionToken(user.id), // user.id is the full "user:xxx" record id
    },
  };
});
