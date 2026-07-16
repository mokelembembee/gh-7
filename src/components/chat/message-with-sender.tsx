"use client";

import { MessageUI, useMessageContext } from "stream-chat-react";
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
        // ps-10 clears the avatar column the SDK's grid reserves to the left of
        // an incoming bubble: a 32px `md` avatar plus its 8px gap. Without it
        // the name would hang off the side of the run it names.
        <p className="ps-10 pb-0.5 truncate text-xs font-medium text-muted-foreground">
          {sender.name ?? sender.id}
        </p>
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
