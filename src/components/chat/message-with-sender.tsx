"use client";

import { MessageUI, useMessageContext } from "stream-chat-react";
import { UserAvatar } from "./avatar";
import { CookBubble } from "./cook-bubble";
import { SwipeToReply } from "./swipe-to-reply";

// Names a run of messages the way Messenger and WhatsApp do: once, above the
// first bubble, rather than on every line.
//
// The run itself is stream-chat-react's own work. `MessageList` already tags
// each item `str-chat__li--top | middle | bottom | single`, and the SDK
// stylesheet reads those to collapse a run visually — one avatar, one
// timestamp, both on the last bubble. What it has no slot for is a name at the
// *head* of the run: its only name sits in the bottom metadata row beside the
// timestamp, and only in groups of three or more. So this wraps the default
// message UI rather than replacing it — the bubble, attachments, reactions and
// actions all stay the SDK's. globals.css hides the metadata copy, which this
// would otherwise duplicate.
export function MessageWithSender() {
  const { groupStyles, isMyMessage, message } = useMessageContext();
  const sender = message.user;

  // `groupStyles` is the message list's own bookkeeping, so anything that
  // renders a message outside it has none — and standing alone is its own run
  // of one.
  const style = groupStyles?.[0];
  const startsRun = style === undefined || style === "top" || style === "single";

  return (
    <>
      {startsRun && sender && !isMyMessage() ? (
        // The face and the name, once, at the head of the run — the SDK's own
        // copy beside the bubble is hidden in globals.css, which collapses the
        // grid column it sat in and hands every incoming bubble that width
        // back. 32px matches the avatar it replaces, so a run is the same
        // height it always was.
        //
        // px-4 is `.str-chat__message`'s `padding-inline` restated by value:
        // this <p> is a sibling of that element, not a child, so it inherits
        // none of the SDK's own insets and would otherwise hang off the side of
        // the run it names.
        <div className="flex items-center gap-2 px-4 pb-1">
          <UserAvatar
            name={sender.name ?? sender.id}
            image={sender.image}
            className="size-8 text-[11px]"
          />
          <p className="min-w-0 truncate text-xs font-medium text-muted-foreground">
            {sender.name ?? sender.id}
          </p>
        </div>
      ) : null}
      {message.rich ? (
        // Si Mas holding out the room's controls rather than talking. Replaces
        // the bubble outright — and skips the swipe, because quoting a
        // checklist quotes nothing. Its `text` is still what every reader
        // outside this component sees (see CustomMessageData in
        // src/types/stream.d.ts).
        <CookBubble bubble={message.rich} />
      ) : (
        /* The swipe wraps only the bubble, not the name above it: dragging a run
           should move the message you grabbed, not relabel the whole run. */
        <SwipeToReply>
          <MessageUI />
        </SwipeToReply>
      )}
    </>
  );
}
