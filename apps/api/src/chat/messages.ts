// Messaging on SurrealDB: send / edit / soft-delete / pin / react.
//
// A member authors their own `regular` messages under their own token; the
// permissions in db/schema.surql do the enforcing (you can only post as
// yourself, into a group you've joined; edit/soft-delete only your own). Pin is
// the host's alone and the `pinned` field is Myster-only, so the API checks
// host-ship then writes it as Myster. Moderation runs PRE-send, in sendMessage.
import { Elysia, t } from "elysia";
import { RecordId } from "surrealdb";
import type { Surreal } from "surrealdb";
import { badRequest, forbidden, HttpError, notFound, serviceUnavailable } from "../errors";
import type { CurrentUser } from "../current-user";
import type { ChatMessage } from "@gh7/core/chat";
import { asMyster, asUser, currentUser, firstRow, groupRid, userRid } from "./context";
import { autoModerateMessage } from "./voice";
import { nimbrung } from "./nimbrung";

const messageRid = (id: string): RecordId =>
  new RecordId("message", id.includes(":") ? id.slice(id.indexOf(":") + 1) : id);

// SurrealDB datetimes arrive as the SDK's `DateTime` class (has toISOString);
// also cope with a JS Date or a plain string.
const iso = (v: unknown): string | undefined => {
  if (v == null) return undefined;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "string") return v;
  if (typeof (v as { toISOString?: unknown }).toISOString === "function")
    return (v as { toISOString: () => string }).toISOString();
  return String(v);
};

function serialize(row: Record<string, unknown>): ChatMessage {
  return {
    id: String(row.id),
    group: String(row.group),
    sender: String(row.sender),
    kind: row.kind as ChatMessage["kind"],
    text: (row.text as string) ?? "",
    rich: row.rich ?? undefined,
    attachments: (row.attachments as string[]) ?? [],
    quoted: row.quoted ? String(row.quoted) : undefined,
    pinned: Boolean(row.pinned),
    created_at: iso(row.created_at) ?? "",
    edited_at: iso(row.edited_at),
    deleted_at: iso(row.deleted_at),
  };
}

const assertMsg = (row: unknown, message: string): Record<string, unknown> => {
  if (!row) throw forbidden(message);
  return row as Record<string, unknown>;
};

// ---------------------------------------------------------------------------

export async function sendMessage(
  user: CurrentUser,
  token: string,
  groupId: string,
  input: { text: string; quoted?: string; attachments?: string[] },
): Promise<ChatMessage> {
  const text = input.text.trim();
  const attachments = input.attachments ?? [];
  if (!text && attachments.length === 0) throw badRequest("Say something first.");

  // Pre-send moderation — the thing the Stream webhook could not do.
  const decision = await autoModerateMessage(text);
  if (decision.action === "remove") throw forbidden(decision.reason ?? "Message not allowed.");

  const g = groupRid(groupId);
  // `quoted` is option<record<message>>; omit it entirely when absent — passing
  // null would fail to coerce to NONE. Present → set it.
  const quoteClause = input.quoted ? ", quoted = $q" : "";
  const row = await asUser(token, async (db: Surreal) =>
    firstRow<Record<string, unknown>>(
      await db.query(
        `CREATE message SET group = $g, sender = $s, kind = 'regular', text = $t, attachments = $a${quoteClause}`,
        {
          g,
          s: userRid(user.uid),
          t: text,
          a: attachments,
          ...(input.quoted ? { q: messageRid(input.quoted) } : {}),
        },
      ),
    ),
  );
  // A member authoring in their own joined group CAN select the row, so unlike
  // group-create this returns it; an empty result means the permission denied it.
  const message = serialize(assertMsg(row, "You can't post to this group."));

  // Let Myster chime in (nimbrung), fired not awaited — a reply arrives over the
  // live query a moment later, and a bot with nothing to say must never delay or
  // break the message that provoked it. No-op without OPENAI_API_KEY.
  void nimbrung(groupId, token, {
    text,
    senderName: user.name ?? user.username ?? "Someone",
  }).catch(() => {});

  return message;
}

export async function editMessage(
  user: CurrentUser,
  token: string,
  messageId: string,
  text: string,
): Promise<ChatMessage> {
  const trimmed = text.trim();
  if (!trimmed) throw badRequest("An edited message can't be empty.");
  const row = await asUser(token, async (db) =>
    firstRow<Record<string, unknown>>(
      await db.query("UPDATE message SET text = $t, edited_at = time::now() WHERE id = $m", {
        m: messageRid(messageId),
        t: trimmed,
      }),
    ),
  );
  return serialize(assertMsg(row, "You can only edit your own message."));
}

export async function deleteMessage(
  user: CurrentUser,
  token: string,
  messageId: string,
): Promise<{ ok: true }> {
  const row = await asUser(token, async (db) =>
    firstRow(
      await db.query("UPDATE message SET deleted_at = time::now(), text = '' WHERE id = $m", {
        m: messageRid(messageId),
      }),
    ),
  );
  assertMsg(row, "You can only delete your own message.");
  return { ok: true };
}

export async function pinMessage(
  user: CurrentUser,
  token: string,
  groupId: string,
  messageId: string,
  pinned: boolean,
): Promise<{ ok: true }> {
  const g = groupRid(groupId);
  // Host-ship is checked under the caller's own token; the pin write is Myster's
  // (the `pinned` field is Myster-only in the schema).
  const isHost = await asUser(
    token,
    async (db) =>
      !!firstRow(
        await db.query("SELECT id FROM group WHERE id = $g AND host = $u", {
          g,
          u: userRid(user.uid),
        }),
      ),
  );
  if (!isHost) throw forbidden("Only the host can pin.");
  await asMyster((db) =>
    db.query("UPDATE message SET pinned = $p WHERE id = $m AND group = $g", {
      m: messageRid(messageId),
      g,
      p: pinned,
    }),
  );
  return { ok: true };
}

export async function react(
  user: CurrentUser,
  token: string,
  messageId: string,
  emoji: string,
): Promise<{ ok: true }> {
  const m = messageRid(messageId);
  await asUser(token, (db) =>
    // Idempotent by the unique (in,out,emoji) index; a repeat just errors, ignore it.
    db
      .query("RELATE $u->reaction->$m SET emoji = $e", { u: userRid(user.uid), m, e: emoji })
      .catch(() => undefined),
  );
  return { ok: true };
}

export async function unreact(
  user: CurrentUser,
  token: string,
  messageId: string,
  emoji: string,
): Promise<{ ok: true }> {
  await asUser(token, (db) =>
    db.query("DELETE reaction WHERE in = $u AND out = $m AND emoji = $e", {
      u: userRid(user.uid),
      m: messageRid(messageId),
      e: emoji,
    }),
  );
  return { ok: true };
}

// ---------------------------------------------------------------------------
// routes  (/api/chat)
// ---------------------------------------------------------------------------

const guard = <T>(fn: () => Promise<T>): Promise<T> =>
  fn().catch((e) => {
    if (e instanceof HttpError) throw e;
    console.error("chat/messages:", e);
    throw serviceUnavailable("Database is unreachable — is SurrealDB running?");
  });

export const chatMessageRoutes = new Elysia({ prefix: "/chat" })
  .post(
    "/groups/:id/messages",
    async ({ cookie, params, body }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() => sendMessage(user, token, params.id, body));
    },
    {
      body: t.Object({
        text: t.String({ maxLength: 4000 }),
        quoted: t.Optional(t.String()),
        attachments: t.Optional(t.Array(t.String(), { maxItems: 10 })),
      }),
    },
  )
  .post(
    "/messages/:mid/edit",
    async ({ cookie, params, body }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() => editMessage(user, token, params.mid, body.text));
    },
    { body: t.Object({ text: t.String({ maxLength: 4000 }) }) },
  )
  .post("/messages/:mid/delete", async ({ cookie, params }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => deleteMessage(user, token, params.mid));
  })
  .post(
    "/messages/:mid/react",
    async ({ cookie, params, body }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() =>
        body.on
          ? react(user, token, params.mid, body.emoji)
          : unreact(user, token, params.mid, body.emoji),
      );
    },
    { body: t.Object({ emoji: t.String({ minLength: 1, maxLength: 16 }), on: t.Boolean() }) },
  )
  .post(
    "/groups/:id/pin",
    async ({ cookie, params, body }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() => pinMessage(user, token, params.id, body.messageId, body.pinned));
    },
    { body: t.Object({ messageId: t.String(), pinned: t.Boolean() }) },
  );
