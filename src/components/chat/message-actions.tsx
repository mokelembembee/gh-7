"use client";

import { useMemo } from "react";
import {
  MessageActions,
  defaultMessageActionSet,
  useChannelStateContext,
  useChatContext,
} from "stream-chat-react";

// The SDK ships seventeen message actions. This app wants five.
//
// Kept, and why each earns its place:
//   quote   replying — the menu's version of the swipe (swipe-to-reply.tsx),
//           and the only one of the two a keyboard or screen reader can reach
//   react   the emoji row
//   pin     host only; see HOST_ONLY below
//   edit    your own typo
//   delete  your own message
//
// Dropped: `reply` (thread reply — threads are gone, and the base filter would
// hide it anyway now that `send-reply` is withheld), `flag`, `markUnread`,
// `mute`, `blockUser`, `copyMessageText`, `download`, `remindMe`,
// `saveForLater`, `resendMessage`.
//
// Note this leaves the emoji button alone on the bubble: the SDK's other
// `quick` slot held its thread-reply button, and dropping `reply` empties it.
// Replying is one item in the menu and one gesture, not a second button
// competing with the emoji for the same corner.
//
// Whether the kept ones are *offered* is still the SDK's call, not ours:
// `useBaseMessageActionSetFilter` drops edit/delete on other people's messages,
// react without the capability, quote without `quote-message`, and so on. This
// only narrows what it may pick from.
const KEEP = new Set(["quote", "react", "pin", "edit", "delete"]);

// Pin is the exception the base filter cannot express. Stream authorizes it
// against the channel role (only the host holds `channel_moderator` — see
// applyGroupGrantPolicy in src/server/stream.ts), but the SDK doesn't consult
// that capability the way it consults `send-reply` for replies. So a member
// would be shown a Pin that the server then refuses. Hiding it here keeps the
// menu honest; the server stays the gate.
const HOST_ONLY = "pin";

const GROUP_ACTION_SET = defaultMessageActionSet.filter(
  // The toggle is the "…" button that opens the dropdown, not an action.
  (action) => action.placement === "quick-dropdown-toggle" || KEEP.has(action.type),
);

const WITHOUT_PIN = GROUP_ACTION_SET.filter(
  (action) => action.placement === "quick-dropdown-toggle" || action.type !== HOST_ONLY,
);

export function GroupMessageActions() {
  const { channel } = useChannelStateContext();
  const { client } = useChatContext();
  const isHost = Boolean(client.userID) && channel?.data?.created_by?.id === client.userID;

  const actionSet = useMemo(() => (isHost ? GROUP_ACTION_SET : WITHOUT_PIN), [isHost]);

  return <MessageActions messageActionSet={actionSet} />;
}
