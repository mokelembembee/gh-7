// Shared primitives for reading a group: loading one the caller is actually in,
// asking who is in it, and asking who runs it.
//
// This exists as its own module to keep the group code a DAG. ./groups.ts owns
// membership and ./cook.ts owns the cooking session; groups has to tell cook
// when someone leaves (their fridge leaves with them), and cook has to load
// channels the same way groups does. Both importing each other would be a
// cycle, so the half they share lives down here and neither imports the other's
// half: group-channel <- cook <- groups.
import { t } from "elysia";
import type { Channel, ChannelMemberResponse } from "stream-chat";
import { isSiMas } from "@/lib/si-mas";
import { requireUser, type CurrentUser } from "./current-user";
import { forbidden, notFound, unauthorized } from "./errors";
import { SESSION_COOKIE } from "./session";
import { GROUP_CHANNEL_TYPE, streamServer } from "./stream";

// Invited-but-undecided people are members with `invited: true` and no
// `invite_accepted_at`; only settled memberships count toward the cap.
export function hasJoined(member: ChannelMemberResponse | undefined): boolean {
  if (!member) return false;
  return !member.invited || Boolean(member.invite_accepted_at);
}

// Member state is capped at 100 entries per channel — plenty for the small
// groups this app targets.
export const QUERY_OPTIONS = { member_limit: 100, state: true, watch: false } as const;

// Loads a group channel the user is part of (joined, or merely invited when
// `joined: false`), with fresh member state.
export async function groupChannelFor(
  uid: string,
  channelId: string,
  { joined = true }: { joined?: boolean } = {},
): Promise<Channel> {
  const channels = await streamServer().queryChannels(
    { type: GROUP_CHANNEL_TYPE, id: { $eq: channelId }, members: { $in: [uid] } },
    {},
    { ...QUERY_OPTIONS, limit: 1 },
  );
  const channel = channels[0];
  if (!channel) throw notFound("Group not found, or you are not part of it.");
  if (joined && !hasJoined(channel.state.members[uid])) {
    throw forbidden("Accept the invite to this group first.");
  }
  return channel;
}

// Who the room waits on: the people actually in the group right now, minus the
// one member who isn't a cook.
//
// Two exclusions, both load-bearing for ./cook.ts:
//
//   • An invitee who hasn't accepted can't say what's in their fridge, so a
//     pending invite must never hold a room in `waiting_inputs`.
//   • Si Mas is a member of every group so people can `@` him, and has no
//     fridge. Counting him would hold every room in `waiting_inputs` forever
//     waiting on a bot to open a refrigerator it does not have — and eat one of
//     the group's eight seats. See src/lib/si-mas.ts.
export function joinedMemberIds(channel: Channel): string[] {
  return Object.entries(channel.state.members)
    .filter(([uid, member]) => hasJoined(member) && !isSiMas(uid))
    .map(([uid]) => uid);
}

export function joinedMemberCount(channel: Channel): number {
  return joinedMemberIds(channel).length;
}

// `created_by` names the host. Stream authorizes against channel roles rather
// than the creator field, so this is the app's own check and the only thing
// deciding who may drive a group — announcements, and every transition of the
// cooking session.
export function isHost(channel: Channel, uid: string): boolean {
  return channel.data?.created_by?.id === uid;
}

export function displayName(user: CurrentUser): string {
  return user.name ?? user.username ?? "Someone";
}

type CookieJar = Record<string, { value: string | undefined }>;

export async function currentUser(cookie: unknown): Promise<{ user: CurrentUser; token: string }> {
  const token = (cookie as CookieJar)[SESSION_COOKIE]?.value;
  if (!token) throw unauthorized("Not signed in.");
  const user = await requireUser(token);
  return { user, token };
}

export const groupParams = t.Object({
  // Channel ids are UUIDs we mint in createGroup; the pattern also covers
  // Stream's own id charset as future-proofing.
  id: t.String({ pattern: "^[a-zA-Z0-9!_-]{1,64}$" }),
});
