import { Elysia } from "elysia";
import { requireUser } from "./current-user";
import { streamEnv } from "./env";
import { SESSION_COOKIE } from "./session";
import { createChatToken, ensureGroupChannelType, upsertStreamUser } from "./stream";

// Bridges the SurrealDB session to Stream Chat: the browser trades its
// session cookie for a Stream user token (plus the public API key, which is
// served here so the client bundle needs no NEXT_PUBLIC_* env). Messaging,
// media uploads, etc. then run directly between browser and Stream — the
// Next.js API only stays in the loop for group mutations (see ./groups.ts).
export const chatRoutes = new Elysia({ prefix: "/chat" }).get("/token", async ({ cookie }) => {
  const jar = cookie as Record<string, { value: string | undefined }>;
  const user = await requireUser(jar[SESSION_COOKIE]?.value);
  // Make sure the "group" channel type exists before the client's first
  // queryChannels, and that the user exists on Stream's side.
  await ensureGroupChannelType();
  await upsertStreamUser(user);
  return {
    apiKey: streamEnv()!.apiKey, // non-null: the ensure* calls above 503 when unset
    token: createChatToken(user.uid),
    user: { id: user.uid, username: user.username, name: user.name },
  };
});
