// ---------------------------------------------------------------------------
// The group's two non-human voices
// ---------------------------------------------------------------------------
// Both are posted by the same bot account, but they are different things and
// must never be confused for each other:
//
//   • A system notification (`isSystem`, `type: "system"`) — the group's own
//     lifecycle record: created, invited, joined, left. Nobody said it; it just
//     happened. stream-chat-react renders `type: "system"` as a centred event
//     line with no author, which is exactly right for a fact about the group.
//
//   • Si Mas (`isAutomod`) — the app's cooking companion, and the persona the
//     auto-moderator speaks through. Ordinary messages, so they render as his
//     bubble with name and avatar. He announces and he moderates; he does not
//     narrate people joining and leaving.
//
// The field names follow that split rather than the transport: `isSystem` is
// the impersonal record, `isAutomod` is Si Mas — who *is* the automod, which is
// why his announcements carry it too.
//
// Working today:
//   • sendSystemNotification / systemNotificationMessage — group creation,
//     invites, leaving.
//   • sendSiMasMessage / broadcastSiMasMessage — the owner announce endpoint,
//     scripts/announce.ts, and the removal path below.
//   • The Stream webhook (src/app/api/stream/webhook/route.ts) verifies the
//     request signature and feeds each new group message through
//     autoModerateMessage(), then acts on the decision.
//
// Placeholder: autoModerateMessage() itself allows everything for now. Put
// real rules there — applyModerationDecision() already knows how to act.

import type { Message, MessageResponse } from "stream-chat";
import type { RichBubble } from "@/lib/cook";
import {
  ensureSystemUser,
  GROUP_CHANNEL_TYPE,
  streamServer,
  SYSTEM_USER_ID,
} from "./stream";

async function sendAsBot(channelId: string, message: Message): Promise<void> {
  await ensureSystemUser();
  await streamServer()
    .channel(GROUP_CHANNEL_TYPE, channelId)
    .sendMessage({ ...message, user_id: SYSTEM_USER_ID });
}

// A fact about the group, not something anyone said.
export async function sendSystemNotification(channelId: string, text: string): Promise<void> {
  await sendAsBot(channelId, systemNotificationMessage(text));
}

// The same notification, shaped for Stream's member-mutation endpoints, which
// post the message themselves as part of the update (see leaveGroup).
export function systemNotificationMessage(text: string): Message {
  return { text, type: "system", isSystem: true, user_id: SYSTEM_USER_ID };
}

// Si Mas, in his own voice — a regular message, so it renders as his chat
// bubble rather than an anonymous event line.
export async function sendSiMasMessage(channelId: string, text: string): Promise<void> {
  await sendAsBot(channelId, { text, isAutomod: true });
}

// Si Mas holding out the room's controls — the checklist, the buttons. Renders
// as a rich bubble (src/components/chat/cook-bubble.tsx) instead of as text.
//
// `text` is not decoration and not optional: it is what every reader that isn't
// our own MessageUI falls back to — the group card's last-message preview, a
// push notification, an export. It has to say the same thing the bubble draws.
export async function sendSiMasBubble(
  channelId: string,
  text: string,
  rich: RichBubble,
): Promise<void> {
  await sendAsBot(channelId, { text, isAutomod: true, rich });
}

// Fans an announcement out to every group, in Si Mas's voice. Admin/system
// tooling — reachable via `bun run announce "<text>"`, never from user-facing
// routes.
export async function broadcastSiMasMessage(text: string): Promise<number> {
  const client = streamServer();
  const pageSize = 30; // queryChannels page cap
  let sent = 0;
  for (let offset = 0; ; offset += pageSize) {
    const channels = await client.queryChannels(
      { type: GROUP_CHANNEL_TYPE },
      { created_at: -1 },
      { limit: pageSize, offset, state: false, watch: false },
    );
    for (const channel of channels) {
      if (!channel.id) continue;
      await sendSiMasMessage(channel.id, text);
      sent += 1;
    }
    if (channels.length < pageSize) break;
  }
  return sent;
}

export type ModerationDecision =
  | { action: "allow" }
  | { action: "flag"; reason: string } // keep the message, mark it for review
  | { action: "remove"; reason: string }; // delete it and let Si Mas say so

type ModeratedMessage = Pick<MessageResponse, "id" | "text" | "user">;

// PLACEHOLDER — every message is allowed. Swap in real rules here; rough
// escalation path:
//   1. keyword/regex blocklist over `message.text`
//   2. Stream's moderation API (spam/toxicity classifiers)
//   3. an LLM pass for contextual policy calls
// Return `flag` or `remove` and the webhook route applies it.
export async function autoModerateMessage(message: ModeratedMessage): Promise<ModerationDecision> {
  void message;
  return { action: "allow" };
}

export async function applyModerationDecision(
  message: ModeratedMessage,
  channelId: string,
  decision: ModerationDecision,
): Promise<void> {
  if (decision.action === "allow" || !message.id) return;
  const client = streamServer();
  if (decision.action === "flag") {
    await ensureSystemUser();
    await client.flagMessage(message.id, { user_id: SYSTEM_USER_ID });
    return;
  }
  await client.deleteMessage(message.id, false);
  // Si Mas's own call, so he owns it out loud — this is the automod speaking,
  // not a fact about the group's membership.
  await sendSiMasMessage(channelId, `I removed a message — ${decision.reason}.`);
}
