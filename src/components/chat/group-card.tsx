"use client";

import type { ChannelMemberResponse, LocalMessage } from "stream-chat";
import { useChatContext, type ChannelListItemUIProps } from "stream-chat-react";
import { COOK_BADGE_LABEL } from "@/lib/cook";
import { isSiMas } from "@/lib/si-mas";
import { cn } from "@/lib/utils";
import { UserAvatar } from "./avatar";
import { useCookSession } from "./use-cook";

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
  const { client, setActiveChannel } = useChatContext();
  // Live: the server writes transitions to `channel.data.cook`, and the list
  // already watches every group it draws, so a room moving on arrives here as a
  // `channel.updated` on a socket that's open regardless. The card re-renders
  // even while you're reading a different group.
  const session = useCookSession(channel);

  const title = displayTitle ?? channel.data?.name ?? "Unnamed group";
  // `idle` has no badge — see COOK_BADGE_LABEL. Narrowed once here so the label
  // and the pill can't disagree about whether there's a step to show.
  const step = session.state === "idle" ? null : session.state;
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
  const sender = senderLabel(lastMessage, client.userID);

  const open = (event: React.MouseEvent) => {
    if (onSelect) {
      onSelect(event);
      return;
    }
    setActiveChannel?.(channel, props.watchers);
  };

  // The pill is `aria-hidden` like the rest of the card's insides — an
  // aria-label replaces the button's content wholesale, so a step that isn't
  // restated here is a step a screen reader never hears.
  const label = [
    title,
    step && COOK_BADGE_LABEL[step],
    hasUnread && `${unread} unread ${unread === 1 ? "message" : "messages"}`,
    `${memberCount} ${memberCount === 1 ? "member" : "members"}`,
    lastMessage?.text && `Last message${sender ? ` from ${sender}` : ""}: ${lastMessage.text}`,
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
          {step ? (
            <span
              aria-hidden
              className="rounded-full bg-card/90 px-2 py-0.5 text-[11px] font-medium text-card-foreground"
            >
              {COOK_BADGE_LABEL[step]}
            </span>
          ) : null}
          <div aria-hidden className="flex items-center gap-2 p-3 w-full">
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

          {latestMessagePreview && (
            <div className="flex items-center gap-2 rounded-lg bg-secondary px-3 py-2">
              <div
                className={cn(
                  // One line, one ellipsis, and the time keeps its width:
                  // `min-w-0` is what lets this box shrink past its text (a flex
                  // item's floor is its content otherwise, which is what shoved
                  // the clock off the card), and the preview arrives from
                  // stream-chat-react as rendered markdown — a block `<p>` —
                  // which is pulled inline so it truncates with the name in one
                  // run instead of laying out as a block that ignores nowrap.
                  "min-w-0 flex-1 truncate text-sm [&_p]:inline",
                  hasUnread ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {sender ? <span className="font-medium">{`${sender}: `}</span> : null}
                {latestMessagePreview}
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

// Who to name on the preview line — "You" for your own, otherwise the sender.
//
// The `system` case is the one that isn't cosmetic. Si Mas posts the group's
// lifecycle record (created, invited, joined, left) from the same bot account he
// talks from, so naming by author alone would put his voice on facts nobody
// said — the exact confusion src/server/moderation.ts splits `isSystem` from
// `isAutomod` to prevent. Unauthored on the card too, then; the text already
// reads as a whole sentence ("Andi joined the group").
function senderLabel(message: LocalMessage | undefined, meId: string | undefined): string | null {
  if (!message || message.type === "system") return null;
  const user = message.user;
  // No id means no one to compare against `meId`, and guarding the compare
  // matters: two undefineds are equal, and that would sign every message "You".
  if (!user?.id) return null;
  if (meId && user.id === meId) return "You";
  return user.name ?? user.id;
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
