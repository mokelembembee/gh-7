import { Elysia, t } from "elysia";
import QRCode from "qrcode";
import type { Channel, ChannelMemberResponse } from "stream-chat";
import { SI_MAS_ID } from "@/lib/si-mas";
import { syncCookOnMemberLeft } from "./cook";
import { findUserByUsername, type CurrentUser } from "./current-user";
import { env } from "./env";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import {
  currentUser,
  displayName,
  groupChannelFor,
  groupParams,
  hasJoined,
  isHost,
  joinedMemberCount,
  QUERY_OPTIONS,
} from "./group-channel";
import {
  sendSiMasMessage,
  sendSystemNotification,
  systemNotificationMessage,
} from "./moderation";
import {
  ensureGroupChannelType,
  ensureSystemUser,
  GROUP_CHANNEL_TYPE,
  streamServer,
  upsertStreamUser,
} from "./stream";
import { mintGroupInviteToken, readGroupInviteToken } from "./tokens";

// Hard product rule: a user can be in at most this many groups at once.
// Enforced server-side on create and on invite-accept; leaving frees a slot.
export const MAX_GROUPS_PER_USER = 3;

// And a group holds at most this many people — one kitchen's worth.
export const MAX_MEMBERS_PER_GROUP = 8;

// Stream is the source of truth for groups and membership; SurrealDB only
// holds identity. Group state is read via the server client, and every
// mutation goes through these functions — the browser client never creates
// channels or edits members itself.

export async function countJoinedGroups(uid: string): Promise<number> {
  const channels = await streamServer().queryChannels(
    { type: GROUP_CHANNEL_TYPE, members: { $in: [uid] } },
    {},
    { ...QUERY_OPTIONS, limit: 30 },
  );
  return channels.filter((channel) => hasJoined(channel.state.members[uid])).length;
}

async function assertUnderGroupCap(uid: string): Promise<void> {
  if ((await countJoinedGroups(uid)) >= MAX_GROUPS_PER_USER) {
    throw conflict(`You can only be in ${MAX_GROUPS_PER_USER} groups at a time — leave one first.`);
  }
}

// Counts only settled memberships, so the authoritative check has to happen
// where someone actually becomes a member (accept / link-join), not where an
// invite is sent: eight pending invites to a group of seven would otherwise
// all be valid at send time and overflow it on acceptance. inviteToGroup calls
// this too, but only to fail early rather than to be the gate.
function assertGroupHasRoom(channel: Channel): void {
  if (joinedMemberCount(channel) >= MAX_MEMBERS_PER_GROUP) {
    throw conflict(`This group is full — ${MAX_MEMBERS_PER_GROUP} people is the limit.`);
  }
}

// What a new room is told, in Si Mas's own voice.
//
// This is the one time he speaks without the room having done something first —
// every other line he says is a reaction, to a transition or to a message. A
// room's first screen is otherwise an empty timeline and a Cook button, which
// explains neither him nor the game.
//
// It covers only what a group cannot find out by pressing things: that the dish
// is withheld *on purpose* (a room that reads that as him being broken never
// plays along), and that he answers to his name — Stream's mention autocomplete
// offers him, but only to someone who already suspects he's there. The controls
// are deliberately not explained: they arrive as his bubbles at the moment they
// matter, which is a better teacher than a paragraph read before any of it
// exists. Hence "the room has no panel" (docs/chat.md).
const WELCOME = [
  "Hi. I'm Si Mas. I will help you run the cooking in here.",
  "Get a few friends in first. Then the host hits Cook in the toolbar, everyone tells me what's in their fridge, and I'll match the lot against a real recipe. You'll get the shopping list, not the dish — that one stays secret until you've cooked it. Finding out at the end is the whole game.",
  "I'll pass you the picker, the checklist and the buttons as you go, right here in the chat. Nothing else to hunt for.",
].join("\n\n");

export async function createGroup(user: CurrentUser, name: string): Promise<{ id: string }> {
  await ensureGroupChannelType();
  await upsertStreamUser(user);
  await assertUnderGroupCap(user.uid);
  await ensureSystemUser();
  const id = crypto.randomUUID();
  const channel = streamServer().channel(GROUP_CHANNEL_TYPE, id, {
    name,
    created_by_id: user.uid,
    // Si Mas joins at creation, and only for one reason: Stream sources mention
    // autocomplete from a channel's members, so a non-member cannot be `@`-ed.
    // He is excluded from every count the room waits on — see
    // joinedMemberIds (./group-channel.ts) and src/lib/si-mas.ts.
    members: [user.uid, SI_MAS_ID],
  });
  await channel.create();
  await promoteHost(channel, user.uid);
  // The group's own opening record, not Si Mas talking.
  await sendSystemNotification(id, `${displayName(user)} created “${name}”.`);
  // And then Si Mas, in his own voice — the two are different things (see the
  // voices note in ./moderation.ts). Awaited in turn rather than sent together:
  // they land a millisecond apart either way, and the room being created has to
  // be the line above the one welcoming people to it.
  await sendSiMasMessage(id, WELCOME);
  return { id };
}

// `created_by` names the host, and `isHost` (./group-channel.ts) reads exactly
// that. But Stream authorizes against channel roles, not the creator field, so
// the host carries `channel_moderator` too — the one role on this channel type
// that still holds `pin-message` once applyGroupGrantPolicy (./stream.ts) has
// stripped it from everyone else. The two have to be set together: a host
// without the role could not pin their own group.
export async function promoteHost(channel: Channel, uid: string): Promise<void> {
  await channel.assignRoles([{ user_id: uid, channel_role: "channel_moderator" }]);
}

export async function inviteToGroup(
  user: CurrentUser,
  sessionToken: string,
  channelId: string,
  rawUsername: string,
): Promise<{ invited: string }> {
  const username = rawUsername.trim().toLowerCase();
  const channel = await groupChannelFor(user.uid, channelId);
  assertGroupHasRoom(channel);
  if (username === user.username) throw conflict("You are already in this group.");
  const invitee = await findUserByUsername(sessionToken, username);
  if (!invitee) throw notFound(`No user named “${username}”.`);
  const existing = channel.state.members[invitee.uid];
  if (existing) {
    throw conflict(
      hasJoined(existing)
        ? `@${username} is already a member.`
        : `@${username} already has a pending invite.`,
    );
  }
  await upsertStreamUser(invitee);
  await channel.inviteMembers([invitee.uid]);
  await sendSystemNotification(channelId, `${displayName(user)} invited @${username}.`);
  return { invited: username };
}

// ---------------------------------------------------------------------------
// invite links (and the QR codes that wrap them)
// ---------------------------------------------------------------------------
// A link is a bearer invite: any member can mint one, and whoever opens it
// joins directly — no second approval, the same way handing someone a QR code
// across a kitchen counter works. The 3-group cap still applies at join time,
// so a link can never push anyone past it.

export type GroupInviteLink = { url: string; qr: string; expiresAt: string };

export async function createGroupInviteLink(
  user: CurrentUser,
  channelId: string,
): Promise<GroupInviteLink> {
  await groupChannelFor(user.uid, channelId);
  const { token, expiresAt } = await mintGroupInviteToken(channelId, user.uid);
  const url = new URL(`/invite/${token}`, env().appUrl).toString();
  // Rendered here rather than in the browser: the encoder is a build-time
  // dependency either way, and this keeps it out of the client bundle.
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 512 });
  return { url, qr, expiresAt };
}

// What the invite page shows before the visitor commits to joining. Resolved
// with the server client because the visitor is, by definition, not a member
// yet and cannot read the channel themselves.
export type GroupInvitePreview = {
  id: string;
  name: string;
  memberCount: number;
  alreadyJoined: boolean;
};

async function invitedChannelOrThrow(token: string): Promise<Channel> {
  const channelId = await readGroupInviteToken(token);
  if (!channelId) throw badRequest("This invite link is invalid or has expired.");
  const channels = await streamServer().queryChannels(
    { type: GROUP_CHANNEL_TYPE, id: { $eq: channelId } },
    {},
    { ...QUERY_OPTIONS, limit: 1 },
  );
  const channel = channels[0];
  if (!channel) throw notFound("That group no longer exists.");
  return channel;
}

export async function previewGroupInvite(
  user: CurrentUser,
  token: string,
): Promise<GroupInvitePreview> {
  const channel = await invitedChannelOrThrow(token);
  return {
    id: channel.id!,
    name: channel.data?.name ?? "Unnamed group",
    // The count a person is deciding against — so it means people, not Si Mas.
    memberCount: joinedMemberCount(channel),
    alreadyJoined: hasJoined(channel.state.members[user.uid]),
  };
}

export async function joinGroupByInvite(
  user: CurrentUser,
  token: string,
): Promise<{ id: string; alreadyJoined: boolean }> {
  const channel = await invitedChannelOrThrow(token);
  const membership = channel.state.members[user.uid];
  if (hasJoined(membership)) return { id: channel.id!, alreadyJoined: true };

  await upsertStreamUser(user);
  await assertUnderGroupCap(user.uid);
  assertGroupHasRoom(channel);
  // A pending username-invite to the same group is superseded rather than
  // duplicated — the link is the stronger claim, so settle the existing
  // membership instead of adding a second one.
  if (membership?.invited) {
    await channel.acceptInvite({ user_id: user.uid });
  } else {
    await channel.addMembers([user.uid]);
  }
  await sendSystemNotification(channel.id!, `${displayName(user)} joined the group.`);
  return { id: channel.id!, alreadyJoined: false };
}

function pendingInviteOrThrow(channel: Channel, uid: string): ChannelMemberResponse {
  const membership = channel.state.members[uid];
  if (!membership?.invited || membership.invite_accepted_at || membership.invite_rejected_at) {
    throw conflict("No pending invite for this group.");
  }
  return membership;
}

export async function acceptGroupInvite(user: CurrentUser, channelId: string): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId, { joined: false });
  pendingInviteOrThrow(channel, user.uid);
  // Both caps are enforced at accept time, not invite time — an invite is only
  // a ticket, membership is what counts.
  await assertUnderGroupCap(user.uid);
  assertGroupHasRoom(channel);
  await channel.acceptInvite({ user_id: user.uid });
  // Same notification as the link-join path: every arrival is recorded, so
  // "… has left" always has a matching "… joined".
  await sendSystemNotification(channelId, `${displayName(user)} joined the group.`);
}

export async function rejectGroupInvite(user: CurrentUser, channelId: string): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId, { joined: false });
  pendingInviteOrThrow(channel, user.uid);
  await channel.rejectInvite({ user_id: user.uid });
  // Drop the member record entirely so the group stops appearing in queries.
  await channel.removeMembers([user.uid]).catch(() => {});
}

export async function leaveGroup(
  user: CurrentUser,
  token: string,
  channelId: string,
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  // Stream posts this alongside the membership change. A fact about the group,
  // not Si Mas talking — see the voices note in ./moderation.ts.
  const notice = systemNotificationMessage(`${displayName(user)} has left the group.`);
  const response = await channel.removeMembers([user.uid], notice);
  // Last one out turns off the lights.
  if (response.channel?.member_count === 0) {
    await channel.delete().catch(() => {});
    return;
  }
  // A cooking session waits on the people in the room, and one of them just
  // stopped being one. Nothing else re-evaluates that gate — the room would sit
  // in `waiting_inputs` forever waiting on someone who has gone home.
  await syncCookOnMemberLeft(user, token, channelId);
}

export async function announceToGroup(
  user: CurrentUser,
  channelId: string,
  text: string,
): Promise<void> {
  const channel = await groupChannelFor(user.uid, channelId);
  if (!isHost(channel, user.uid)) {
    throw forbidden("Only the group owner can send announcements.");
  }
  await sendSiMasMessage(channelId, text);
}

// The host's alone, and it has to come through here at all for the reason the
// cooking session does: `update-channel-owner` is stripped from the `user` role
// (applyGroupGrantPolicy, ./stream.ts), so no browser can write channel data —
// not even the host, on a group they created.
export async function renameGroup(
  user: CurrentUser,
  channelId: string,
  name: string,
): Promise<void> {
  // `minLength: 1` on the route validates the *untrimmed* body, so " " arrives
  // here as "". A group with no name is worse than a rejected rename.
  if (!name) throw badRequest("A group needs a name.");
  const channel = await groupChannelFor(user.uid, channelId);
  if (!isHost(channel, user.uid)) {
    throw forbidden("Only the group owner can rename the group.");
  }
  if (channel.data?.name === name) return;
  // updatePartial, never update: the group's name and its cooking session are
  // both channel data, and a whole-object update would drop `cook` on the floor
  // — renaming mid-cook would quietly reset the room to idle.
  await channel.updatePartial({ set: { name } });
  // A fact about the group rather than Si Mas talking — the same voice that
  // records the group being created and people coming and going.
  await sendSystemNotification(channelId, `${displayName(user)} renamed the group to “${name}”.`);
}

// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

// Compact JWS: three base64url segments. Shape only — readGroupInviteToken
// verifies the signature.
const inviteParams = t.Object({
  token: t.String({ pattern: "^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$" }),
});

// Failures inside services throw HttpError, mapped to JSON by the app-level
// onError hook in src/server/app.ts.
export const groupRoutes = new Elysia({ prefix: "/groups" })
  .post(
    "/",
    async ({ body, cookie }) => {
      const { user } = await currentUser(cookie);
      return createGroup(user, body.name.trim());
    },
    { body: t.Object({ name: t.String({ minLength: 1, maxLength: 80 }) }) },
  )
  .post(
    "/:id/invites",
    async ({ params, body, cookie }) => {
      const { user, token } = await currentUser(cookie);
      return inviteToGroup(user, token, params.id, body.username);
    },
    {
      params: groupParams,
      body: t.Object({ username: t.String({ minLength: 1, maxLength: 64 }) }),
    },
  )
  .post(
    "/:id/invite-link",
    async ({ params, cookie }) => {
      const { user } = await currentUser(cookie);
      return createGroupInviteLink(user, params.id);
    },
    { params: groupParams },
  )
  // Invite-link redemption. Under /groups because that is what they join, but
  // keyed by token rather than id — the holder isn't a member yet, so the
  // token is the only thing that names the group for them.
  .get(
    "/join/:token",
    async ({ params, cookie }) => {
      const { user } = await currentUser(cookie);
      return previewGroupInvite(user, params.token);
    },
    { params: inviteParams },
  )
  .post(
    "/join/:token",
    async ({ params, cookie }) => {
      const { user } = await currentUser(cookie);
      return joinGroupByInvite(user, params.token);
    },
    { params: inviteParams },
  )
  .post(
    "/:id/invites/accept",
    async ({ params, cookie }) => {
      const { user } = await currentUser(cookie);
      await acceptGroupInvite(user, params.id);
      return { ok: true };
    },
    { params: groupParams },
  )
  .post(
    "/:id/invites/reject",
    async ({ params, cookie }) => {
      const { user } = await currentUser(cookie);
      await rejectGroupInvite(user, params.id);
      return { ok: true };
    },
    { params: groupParams },
  )
  .post(
    "/:id/leave",
    async ({ params, cookie }) => {
      const { user, token } = await currentUser(cookie);
      await leaveGroup(user, token, params.id);
      return { ok: true };
    },
    { params: groupParams },
  )
  .post(
    "/:id/announce",
    async ({ params, body, cookie }) => {
      const { user } = await currentUser(cookie);
      await announceToGroup(user, params.id, body.text.trim());
      return { ok: true };
    },
    {
      params: groupParams,
      body: t.Object({ text: t.String({ minLength: 1, maxLength: 1000 }) }),
    },
  )
  // Same 80-character ceiling the name is created under.
  .post(
    "/:id/rename",
    async ({ params, body, cookie }) => {
      const { user } = await currentUser(cookie);
      await renameGroup(user, params.id, body.name.trim());
      return { ok: true };
    },
    {
      params: groupParams,
      body: t.Object({ name: t.String({ minLength: 1, maxLength: 80 }) }),
    },
  );
