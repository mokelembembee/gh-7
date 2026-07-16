import { StreamChat } from "stream-chat";
import { SI_MAS_ID, SI_MAS_NAME } from "@/lib/si-mas";
import type { CurrentUser } from "./current-user";
import { streamEnv } from "./env";
import { HttpError } from "./errors";
import { SESSION_TTL_SECONDS } from "./session";

// All group conversations live in one dedicated Stream channel type, so app
// channels never mix with Stream's built-in types.
export const GROUP_CHANNEL_TYPE = "group";

// Si Mas's identity now lives in src/lib/si-mas.ts, because the browser needs
// it too (the cook panel has to leave him out of "who has answered") and cannot
// import this module — it holds the Stream *server* client. Re-exported under
// the old name so the server keeps reading the way it always has.
export { SI_MAS_NAME };
export const SYSTEM_USER_ID = SI_MAS_ID;

// Photos of what's in the fridge are the point; arbitrary file sharing is not.
// Enforced in two places, because each catches what the other cannot:
//   • here, on Stream's upload endpoints — the real gate, applies to any
//     client that holds a user token, including one we didn't write;
//   • in the composer config (src/components/chat/chat-app.tsx) — so the file
//     picker never offers a PDF in the first place.
export const IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;

// Server-auth Stream client. `getInstance` caches per API key, which also
// keeps dev hot-reloads from stacking up clients.
export function streamServer(): StreamChat {
  const config = streamEnv();
  if (!config) {
    throw new HttpError(
      503,
      "Chat is not configured on this server — set STREAM_API_KEY and STREAM_API_SECRET (see .env.example).",
    );
  }
  return StreamChat.getInstance(config.apiKey, config.apiSecret);
}

// Chat tokens live exactly as long as the SurrealDB session that earned them.
export function createChatToken(uid: string): string {
  return streamServer().createToken(uid, Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS);
}

// Users must exist in Stream before they can hold tokens or channel
// memberships; synced lazily on token issuance and when someone is invited.
export async function upsertStreamUser(
  user: Pick<CurrentUser, "uid" | "name" | "username" | "image">,
): Promise<void> {
  await streamServer().upsertUser({
    id: user.uid,
    name: user.name ?? user.username ?? "Member",
    ...(user.username ? { username: user.username } : {}),
    // `image` is Stream's own convention, which is what makes member avatars
    // resolve without any extra lookup. Password accounts have none and fall
    // back to initials in the UI.
    ...(user.image ? { image: user.image } : {}),
  });
}

let systemUserReady: Promise<unknown> | null = null;

export function ensureSystemUser(): Promise<unknown> {
  systemUserReady ??= streamServer()
    .upsertUser({ id: SYSTEM_USER_ID, name: SI_MAS_NAME })
    .catch((err) => {
      systemUserReady = null;
      throw err;
    });
  return systemUserReady;
}

// The custom channel type and every policy that hangs off it are applied on
// first use — no manual dashboard step. Uploads stay on (photo messages are a
// feature); there is deliberately no video/calling integration anywhere.
let groupTypeReady: Promise<void> | null = null;

export function ensureGroupChannelType(): Promise<void> {
  // The grant policy edits the type's grants, so it has to queue behind the
  // type existing; the upload policy is app-wide and independent of both.
  groupTypeReady ??= Promise.all([
    createGroupChannelType().then(applyGroupGrantPolicy),
    applyImageOnlyUploadPolicy(),
  ])
    .then(() => undefined)
    .catch((err) => {
      groupTypeReady = null;
      throw err;
    });
  return groupTypeReady;
}

// Pin anyone's message; pin your own. Two separate permissions, and a member
// keeps neither — leaving the second would let everyone pin, just only their
// own message.
const PIN_ANY = "pin-message";
const PIN_OWN = "pin-message-owner";

// Stream's stock `user` role — the one every authenticated browser client
// holds — carries a family of `-owner` grants that apply to channels you
// created. Two of them hand the host a door around this server:
//
//   • update-channel-owner — rewrites `channel.data`, which is where both the
//     group's name and its cooking session live (src/lib/cook.ts). The state
//     machine in ./cook.ts is only authoritative if the browser cannot write
//     this; otherwise a host could set `cook` to any shape from the console
//     and skip every transition guard, cap and validation in it.
//   • update-channel-members-owner — adds and removes members, around the
//     group and member caps in ./groups.ts that exist to be the only door.
//
// Both are stripped below. This is the same concern the pin policy already had
// about `channel_moderator`, one role over: it was careful never to *grant*
// update-channel-members, while Stream had already granted the owner-scoped
// twin to every user by default.
const OWNER_GRANTS_THE_API_OWNS = ["update-channel-owner", "update-channel-members-owner"];

// Pinging the whole room. `@username` needs nothing — `create-mention` is on a
// member by default and `user` mentions are unconditional in the SDK. The
// room-wide ones are capability-gated and off by default, which is why a group
// has no `@channel` until this runs:
//
//   notify-channel -> `@channel`, the everyone-ping. Stream's name for it; the
//                     SDK hardcodes the inserted text, so it is not spelled
//                     `@all` without replacing the mentions middleware.
//   notify-here    -> `@here`, the same thing scoped to whoever is online.
//
// Not granted: notify-role (this app has no channel roles worth addressing —
// `channel_moderator` exists only to carry the host's pin) and notify-group
// (no user groups). Granting either would put a suggestion in the composer that
// resolves to nobody.
const PING_GRANTS = ["notify-channel", "notify-here"];

// Three rules, one read-modify-write of the same grant map:
//
//   1. Pinning is the host's alone. Stream authorizes against channel roles and
//      has none for "the creator", so the host is given `channel_moderator`
//      (see promoteHost in ./groups.ts) and that role is made to mean exactly
//      one thing here: a member who can also pin.
//   2. Channel data and membership are the API's alone (see the note above).
//   3. Any member may ping the room (PING_GRANTS). Deliberately not the host's
//      alone, unlike pinning: a 3-groups-of-8 kitchen is small enough that
//      "everyone, look" is an ordinary thing to need, and the host-only
//      announcement already exists for the times it isn't.
//
// The moderator role is rebuilt from `channel_member` rather than trimmed from
// Stream's stock moderator, because that one is far more than this app wants —
// it also carries update-message (rewriting someone else's words),
// delete-message, ban-channel-member, skip-message-moderation, and
// update-channel-members. Granting all of that to buy one pin would trade away
// the rules the API is built to enforce.
//
// Read-modify-write rather than a literal, since `channel_member` carries ~20
// permissions that have nothing to do with either rule and everything to do
// with the app working.
async function applyGroupGrantPolicy(): Promise<void> {
  const client = streamServer();
  const type = await client.getChannelType(GROUP_CHANNEL_TYPE);
  const grants: Record<string, string[]> = { ...(type.grants ?? {}) };

  // Set arithmetic, not a push: this reapplies on every boot, and a grant list
  // that grows a duplicate every restart is a bug waiting for someone to read
  // it back.
  const member = [
    ...new Set([...(grants.channel_member ?? []).filter((p) => p !== PIN_ANY), ...PING_GRANTS]),
  ];
  grants.channel_member = member;
  grants.user = (grants.user ?? []).filter(
    (p) => p !== PIN_OWN && !OWNER_GRANTS_THE_API_OWNS.includes(p),
  );
  grants.channel_moderator = [...member, PIN_ANY];

  await client.updateChannelType(GROUP_CHANNEL_TYPE, { grants });
}

// Stream's upload allowlists are app-wide rather than per channel type, which
// is fine — this app serves exactly one product. Both endpoints are pinned to
// image types: `sendImage` is what the composer uses, and `sendFile` is what a
// hand-rolled client would reach for to get around it.
async function applyImageOnlyUploadPolicy(): Promise<void> {
  const imagesOnly = {
    allowed_file_extensions: null,
    blocked_file_extensions: null,
    allowed_mime_types: [...IMAGE_MIME_TYPES],
    blocked_mime_types: null,
  };
  await streamServer().updateAppSettings({
    file_upload_config: imagesOnly,
    image_upload_config: imagesOnly,
  });
}

async function createGroupChannelType(): Promise<void> {
  const client = streamServer();
  try {
    await client.getChannelType(GROUP_CHANNEL_TYPE);
    // A type created by an earlier build carries that build's flags, and
    // `createChannelType` below never runs again to correct them. So pin both
    // instead of trusting what is already there — same reason
    // applyImageOnlyUploadPolicy reapplies unconditionally rather than asking.
    await client.updateChannelType(GROUP_CHANNEL_TYPE, { replies: false, quotes: true });
    return;
  } catch (err) {
    if (!isStreamNotFound(err)) throw err;
  }
  try {
    await client.createChannelType({
      name: GROUP_CHANNEL_TYPE,
      uploads: true,
      reactions: true,
      // No threads. This flag is the whole gate: it withholds the `send-reply`
      // capability, so Stream rejects a message carrying a `parent_id` from any
      // client, and stream-chat-react reads the same config back to hide the
      // Reply action and the thread panel on its own.
      replies: false,
      // Replying is quoting instead — one flat timeline where an answer carries
      // the message it answers, which is what the swipe gesture composes (see
      // swipe-to-reply.tsx). Off by default on a custom channel type, so unlike
      // the flags around it this one is doing real work.
      quotes: true,
      typing_events: true,
      read_events: true,
      search: true,
      url_enrichment: true,
      mutes: true,
    });
  } catch (err) {
    // Lost a create race against another server instance — that's fine.
    if (!isStreamAlreadyExists(err)) throw err;
  }
}

type StreamApiError = { code?: number; message?: string; status?: number };

// Stream API error code 16 = "does not exist".
export function isStreamNotFound(err: unknown): boolean {
  const e = err as StreamApiError | null;
  return e?.code === 16 || e?.status === 404;
}

function isStreamAlreadyExists(err: unknown): boolean {
  const e = err as StreamApiError | null;
  return typeof e?.message === "string" && /already exist/i.test(e.message);
}
