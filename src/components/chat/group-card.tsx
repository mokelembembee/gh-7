"use client";

import type { ChannelMemberResponse } from "stream-chat";
import { useChatContext, type ChannelListItemUIProps } from "stream-chat-react";
import { isSiMas } from "@/lib/si-mas";
import { cn } from "@/lib/utils";
import { UserAvatar } from "./avatar";

// Show at most this many faces; the rest become a +N chip. Groups cap at 8
// (MAX_MEMBERS_PER_GROUP), so a full one reads as four faces and "+4".
const MAX_FACES = 4;

// Replaces stream-chat-react's default `ChannelListItemUI` (a messenger-style
// row) with a card. Two reasons this is a full replacement rather than a
// restyle:
//   • Cards. Groups are the app's main objects and there are at most three, so
//     they get room to breathe instead of a dense contacts list.
//   • No pin/archive/mute. The default row ships a hover action menu with
//     those; none of them mean anything for a three-group cap, and archiving a
//     group you can't leave-and-rejoin freely is a trap. Not rendering
//     `ChannelListItemActionButtons` is what removes them.
export function GroupCard(props: ChannelListItemUIProps) {
  const { channel, active, displayTitle, latestMessagePreview, unread, lastMessage, onSelect } =
    props;
  const { setActiveChannel } = useChatContext();

  const title = displayTitle ?? channel.data?.name ?? "Unnamed group";
  // Settled memberships only: an unaccepted invitee isn't in the group yet. Si
  // Mas is out for a different reason — he's a member of every group so he can
  // be `@`-ed, but this stack is who you're cooking *with*.
  const members = Object.entries(channel.state.members)
    .filter(([uid, m]) => (!m.invited || m.invite_accepted_at) && !isSiMas(uid))
    .map(([, m]) => m);
  const memberCount = members.length;
  const faces = members.slice(0, MAX_FACES);
  const overflow = memberCount - faces.length;
  const hasUnread = (unread ?? 0) > 0;

  const open = (event: React.MouseEvent) => {
    if (onSelect) {
      onSelect(event);
      return;
    }
    setActiveChannel?.(channel, props.watchers);
  };

  const label = [
    title,
    hasUnread && `${unread} unread ${unread === 1 ? "message" : "messages"}`,
    `${memberCount} ${memberCount === 1 ? "member" : "members"}`,
    lastMessage?.text && `Last message: ${lastMessage.text}`,
  ]
    .filter(Boolean)
    .join(". ");

  return (
    <button
      type="button"
      aria-label={label}
      aria-current={active ? "true" : undefined}
      onClick={open}
      className={cn(
        "w-full rounded-xl border border-border bg-card p-1 text-left transition-colors",
        "hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        active && "border-primary/40 bg-accent/30",
      )}
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className = "h-32 bg-gradient-to-b from-red-500 overflow-hidden to-transparent rounded-t-lg relative">
            <div className = "absolute bg-red-500 mask-b-to-30% inset-0"/>
            <div aria-hidden className="flex items-center gap-2 p-3 absolute bottom-0 left-0 w-full">
              <p className="min-w-0 flex-1 truncate text-sm font-medium">{title}</p>

              <span className="flex items-center -space-x-1.5">
                {faces.map((member) => (
                  <MemberFace key={member.user_id ?? member.user?.id} member={member} />
                ))}
                {overflow > 0 ? (
                  <span className="grid size-6 place-items-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground ring-2 ring-card">
                    +{overflow}
                  </span>
                ) : null}
              </span>
              {hasUnread ? (
                <span className="ml-auto grid min-w-5 place-items-center rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-semibold text-primary-foreground">
                  {unread! > 99 ? "99+" : unread}
                </span>
              ) : null}
            </div>
          </div>

          {latestMessagePreview && (
            <div className = "flex items-center rounded-lg py-2 px-3 w-full justify-between bg-secondary">              
              <div
                className={cn(
                  "truncate text-sm [&_p]:truncate flex gap-1",
                  hasUnread ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                <span className = "font-medium">You: {' '}</span> <span>{latestMessagePreview}</span>
              </div>

              {lastMessage?.created_at ? (
                <time
                  dateTime={new Date(lastMessage.created_at).toISOString()}
                  className="shrink-0 text-[11px]"
                >
                  {shortTime(new Date(lastMessage.created_at))}
                </time>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}

// One member's face in the stack, ringed so overlapping faces stay separable.
function MemberFace({ member }: { member: ChannelMemberResponse }) {
  return (
    <UserAvatar
      name={member.user?.name ?? member.user?.id ?? "?"}
      image={member.user?.image}
      className="size-6 text-[9px] ring-2 ring-card"
    />
  );
}

// Today → clock time; otherwise a short date. Enough for a list of three.
function shortTime(date: Date): string {
  const today = new Date();
  const sameDay =
    date.getDate() === today.getDate() &&
    date.getMonth() === today.getMonth() &&
    date.getFullYear() === today.getFullYear();
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
