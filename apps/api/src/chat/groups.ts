// Groups, membership and invites on SurrealDB (replacing src/server/groups.ts).
//
// Reads/realtime happen browser→SurrealDB directly; every mutation here goes
// through the API so the product rules run server-side. Personal actions use
// the caller's own token; membership writes go through Myster (see ./context).
// Group ids are server-generated because CREATE returns rows filtered by the
// select permission — and the host is not yet a member at create time, so the
// creator cannot read the row back (see the Phase 1 note in the plan).
import { Elysia, t } from "elysia";
import { RecordId } from "surrealdb";
import type { Surreal } from "surrealdb";
import {
  badRequest,
  conflict,
  forbidden,
  HttpError,
  notFound,
  serviceUnavailable,
} from "../errors";
import { env } from "../env";
import { mintGroupInviteToken, readGroupInviteToken } from "../tokens";
import type { CurrentUser } from "../current-user";
import { asMyster, asUser, currentUser, firstRow, groupRid, userRid } from "./context";
import { postSystem } from "./voice";
import { syncCookOnMemberLeft } from "./cook";
import QRCode from "qrcode";

export const MAX_GROUPS_PER_USER = 3;
export const MAX_MEMBERS_PER_GROUP = 8;

export type GroupDTO = { id: string; name: string; host?: string; memberCount: number };

async function joinedGroupCount(db: Surreal, uid: string): Promise<number> {
  const row = firstRow<{ count: number }>(
    await db.query("SELECT count() FROM member WHERE in = $u AND status = 'joined' GROUP ALL", {
      u: userRid(uid),
    }),
  );
  return row?.count ?? 0;
}

async function joinedMemberCount(db: Surreal, g: RecordId): Promise<number> {
  const row = firstRow<{ count: number }>(
    await db.query("SELECT count() FROM member WHERE out = $g AND status = 'joined' GROUP ALL", {
      g,
    }),
  );
  return row?.count ?? 0;
}

async function isJoinedMember(token: string, uid: string, g: RecordId): Promise<boolean> {
  return asUser(
    token,
    async (db) =>
      !!firstRow(
        await db.query("SELECT id FROM member WHERE in = $u AND out = $g AND status = 'joined'", {
          u: userRid(uid),
          g,
        }),
      ),
  );
}

const who = (user: CurrentUser) => user.name ?? user.username ?? "Someone";

// ---------------------------------------------------------------------------

export async function createGroup(
  user: CurrentUser,
  token: string,
  name: string,
): Promise<GroupDTO> {
  const trimmed = name.trim();
  if (!trimmed) throw badRequest("A group needs a name.");
  const rawId = crypto.randomUUID().replace(/-/g, "");
  const g = new RecordId("group", rawId);

  // Friendly cap pre-check (the create permission enforces it authoritatively).
  await asMyster(async (db) => {
    if ((await joinedGroupCount(db, user.uid)) >= MAX_GROUPS_PER_USER)
      throw forbidden(`You can be in at most ${MAX_GROUPS_PER_USER} groups.`);
  });

  // Create under the caller's token: the create permission checks host = self + cap.
  await asUser(token, (db) =>
    db.query("CREATE type::record('group', $id) SET name = $name, host = $host", {
      id: rawId,
      name: trimmed,
      host: userRid(user.uid),
    }),
  );

  // CREATE returned nothing (the host is not a member yet, so the select
  // permission hides it). Confirm the write landed via Myster.
  const created = await asMyster(async (db) => {
    if (!firstRow(await db.query("SELECT id FROM group WHERE id = $g", { g })))
      throw forbidden(`You can be in at most ${MAX_GROUPS_PER_USER} groups.`);
    await db.query("RELATE $u->member->$g SET status = 'joined', joined_at = time::now()", {
      u: userRid(user.uid),
      g,
    });
    await postSystem(db, g, `${who(user)} started this group.`);
    return true;
  });
  if (!created) throw forbidden("Could not open the group.");

  return { id: g.toString(), name: trimmed, host: user.id, memberCount: 1 };
}

export async function renameGroup(
  user: CurrentUser,
  _token: string,
  id: string,
  name: string,
): Promise<{ ok: true }> {
  const trimmed = name.trim();
  if (!trimmed) throw badRequest("A group needs a name.");
  const g = groupRid(id);
  await asMyster(async (db) => {
    const grp = firstRow<{ host: RecordId }>(
      await db.query("SELECT host FROM group WHERE id = $g", { g }),
    );
    if (!grp) throw notFound("Group not found.");
    if (grp.host.toString() !== user.id) throw forbidden("Only the host can rename the group.");
    await db.query("UPDATE group SET name = $name WHERE id = $g", { g, name: trimmed });
  });
  return { ok: true };
}

export async function leaveGroup(
  user: CurrentUser,
  token: string,
  id: string,
): Promise<{ ok: true }> {
  const g = groupRid(id);
  // Remove own membership under the caller's own token (member delete: in = $auth).
  await asUser(token, (db) =>
    db.query("DELETE member WHERE in = $u AND out = $g", { u: userRid(user.uid), g }),
  );
  const emptied = await asMyster(async (db) => {
    if ((await joinedMemberCount(db, g)) === 0) {
      // Last one out: tear the group down (messages, reactions, edges, group).
      await db.query(
        `DELETE reaction WHERE out IN (SELECT VALUE id FROM message WHERE group = $g);
         DELETE message WHERE group = $g;
         DELETE member WHERE out = $g;
         DELETE group WHERE id = $g;`,
        { g },
      );
      return true;
    }
    await postSystem(db, g, `${who(user)} left.`);
    return false;
  });
  // Their fridge, diet and bills leave with them from any running cook session.
  if (!emptied) await syncCookOnMemberLeft(user.uid, token, id);
  return { ok: true };
}

export async function inviteByUsername(
  user: CurrentUser,
  token: string,
  id: string,
  username: string,
): Promise<{ ok: true }> {
  const g = groupRid(id);
  if (!(await isJoinedMember(token, user.uid, g))) throw forbidden("Only members can invite.");

  const invitee = await asUser(token, async (db) =>
    firstRow<{ id: RecordId }>(
      await db.query("SELECT id FROM user WHERE username = $u LIMIT 1", {
        u: username.toLowerCase(),
      }),
    ),
  );
  if (!invitee) throw notFound("No one goes by that username.");
  if (invitee.id.toString() === user.id) throw badRequest("You're already in this group.");

  await asMyster(async (db) => {
    if (
      firstRow(
        await db.query("SELECT id FROM member WHERE in = $u AND out = $g", { u: invitee.id, g }),
      )
    )
      throw conflict("They're already invited or a member.");
    if ((await joinedMemberCount(db, g)) >= MAX_MEMBERS_PER_GROUP)
      throw forbidden(`A group holds at most ${MAX_MEMBERS_PER_GROUP} people.`);
    await db.query("RELATE $u->member->$g SET status = 'invited', invited_by = $by", {
      u: invitee.id,
      g,
      by: userRid(user.uid),
    });
    await postSystem(db, g, `${who(user)} invited @${username}.`);
  });
  return { ok: true };
}

export async function createInviteLink(
  user: CurrentUser,
  token: string,
  id: string,
): Promise<{ url: string; qr: string; expiresAt: string }> {
  const g = groupRid(id);
  if (!(await isJoinedMember(token, user.uid, g)))
    throw forbidden("Only members can make an invite link.");
  const { token: linkToken, expiresAt } = await mintGroupInviteToken(g.toString(), user.id);
  const url = new URL(`/invite/${linkToken}`, env().appUrl).toString();
  const qr = await QRCode.toDataURL(url);
  return { url, qr, expiresAt };
}

export async function previewInvite(
  linkToken: string,
  user?: CurrentUser,
): Promise<{ id: string; name: string; memberCount: number; alreadyJoined: boolean }> {
  const gid = await readGroupInviteToken(linkToken);
  if (!gid) throw badRequest("This invite link is invalid or has expired.");
  const g = groupRid(gid);
  return asMyster(async (db) => {
    const grp = firstRow<{ name: string }>(
      await db.query("SELECT name FROM group WHERE id = $g", { g }),
    );
    if (!grp) throw notFound("This group no longer exists.");
    const memberCount = await joinedMemberCount(db, g);
    let alreadyJoined = false;
    if (user)
      alreadyJoined = !!firstRow(
        await db.query("SELECT id FROM member WHERE in = $u AND out = $g AND status = 'joined'", {
          u: userRid(user.uid),
          g,
        }),
      );
    return { id: g.toString(), name: grp.name, memberCount, alreadyJoined };
  });
}

export async function joinByLink(
  user: CurrentUser,
  _token: string,
  linkToken: string,
): Promise<GroupDTO> {
  const gid = await readGroupInviteToken(linkToken);
  if (!gid) throw badRequest("This invite link is invalid or has expired.");
  const g = groupRid(gid);
  return asMyster(async (db) => {
    const grp = firstRow<{ name: string }>(
      await db.query("SELECT name FROM group WHERE id = $g", { g }),
    );
    if (!grp) throw notFound("This group no longer exists.");
    const existing = firstRow<{ id: RecordId; status: string }>(
      await db.query("SELECT id, status FROM member WHERE in = $u AND out = $g", {
        u: userRid(user.uid),
        g,
      }),
    );
    const count = await joinedMemberCount(db, g);
    if (existing?.status === "joined")
      return { id: g.toString(), name: grp.name, memberCount: count }; // idempotent
    if ((await joinedGroupCount(db, user.uid)) >= MAX_GROUPS_PER_USER)
      throw forbidden(`You can be in at most ${MAX_GROUPS_PER_USER} groups.`);
    if (count >= MAX_MEMBERS_PER_GROUP)
      throw forbidden(`This group is full (${MAX_MEMBERS_PER_GROUP}).`);
    if (existing) {
      await db.query("UPDATE $e SET status = 'joined', joined_at = time::now()", {
        e: existing.id,
      });
    } else {
      await db.query("RELATE $u->member->$g SET status = 'joined', joined_at = time::now()", {
        u: userRid(user.uid),
        g,
      });
    }
    await postSystem(db, g, `${who(user)} joined.`);
    return { id: g.toString(), name: grp.name, memberCount: count + 1 };
  });
}

export async function acceptInvite(
  user: CurrentUser,
  _token: string,
  id: string,
): Promise<{ ok: true }> {
  const g = groupRid(id);
  await asMyster(async (db) => {
    const edge = firstRow<{ id: RecordId }>(
      await db.query("SELECT id FROM member WHERE in = $u AND out = $g AND status = 'invited'", {
        u: userRid(user.uid),
        g,
      }),
    );
    if (!edge) throw notFound("No pending invite to accept.");
    if ((await joinedGroupCount(db, user.uid)) >= MAX_GROUPS_PER_USER)
      throw forbidden(`You can be in at most ${MAX_GROUPS_PER_USER} groups.`);
    if ((await joinedMemberCount(db, g)) >= MAX_MEMBERS_PER_GROUP)
      throw forbidden(`This group is full (${MAX_MEMBERS_PER_GROUP}).`);
    await db.query("UPDATE $e SET status = 'joined', joined_at = time::now()", { e: edge.id });
    await postSystem(db, g, `${who(user)} joined.`);
  });
  return { ok: true };
}

export async function rejectInvite(
  user: CurrentUser,
  token: string,
  id: string,
): Promise<{ ok: true }> {
  const g = groupRid(id);
  await asUser(token, (db) =>
    db.query("DELETE member WHERE in = $u AND out = $g AND status = 'invited'", {
      u: userRid(user.uid),
      g,
    }),
  );
  return { ok: true };
}

// ---------------------------------------------------------------------------
// routes  (/api/chat/groups) — parallel to the Stream /api/groups until Phase 7
// ---------------------------------------------------------------------------

// HttpErrors (our own 4xx) pass through to Elysia's onError; a raw DB/transport
// failure becomes a 503 (SurrealDB's silent-denial is handled by the callers).
const guard = <T>(fn: () => Promise<T>): Promise<T> =>
  fn().catch((e) => {
    if (e instanceof HttpError) throw e;
    console.error("chat/groups:", e);
    throw serviceUnavailable("Database is unreachable — is SurrealDB running?");
  });

export const chatGroupRoutes = new Elysia({ prefix: "/chat/groups" })
  .post(
    "/",
    async ({ cookie, body }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() => createGroup(user, token, body.name));
    },
    { body: t.Object({ name: t.String({ minLength: 1, maxLength: 80 }) }) },
  )
  .post(
    "/:id/rename",
    async ({ cookie, params, body }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() => renameGroup(user, token, params.id, body.name));
    },
    { body: t.Object({ name: t.String({ minLength: 1, maxLength: 80 }) }) },
  )
  .post("/:id/leave", async ({ cookie, params }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => leaveGroup(user, token, params.id));
  })
  .post(
    "/:id/invites",
    async ({ cookie, params, body }) => {
      const { user, token } = await currentUser(cookie);
      return guard(() => inviteByUsername(user, token, params.id, body.username));
    },
    { body: t.Object({ username: t.String({ minLength: 1, maxLength: 32 }) }) },
  )
  .post("/:id/invite-link", async ({ cookie, params }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => createInviteLink(user, token, params.id));
  })
  .get("/join/:token", async ({ cookie, params }) => {
    let user: CurrentUser | undefined;
    try {
      ({ user } = await currentUser(cookie));
    } catch {
      /* preview is available signed-out; alreadyJoined stays false */
    }
    return guard(() => previewInvite(params.token, user));
  })
  .post("/join/:token", async ({ cookie, params }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => joinByLink(user, token, params.token));
  })
  .post("/:id/invites/accept", async ({ cookie, params }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => acceptInvite(user, token, params.id));
  })
  .post("/:id/invites/reject", async ({ cookie, params }) => {
    const { user, token } = await currentUser(cookie);
    return guard(() => rejectInvite(user, token, params.id));
  });
