import "stream-chat";
import type { CookSession, RichBubble } from "@/lib/cook";

declare module "stream-chat" {
  interface CustomChannelData {
    name?: string;
    /**
     * The group's cooking session — which of the five steps the room is on,
     * and the state that step is waiting on. Absent on channels created before
     * the feature, which `readSession` (src/lib/cook.ts) reads as idle.
     *
     * Written only by src/server/cook.ts through the Stream *server* client;
     * the browser reads it off `channel.data` and posts to the API to change
     * it. That split is enforced, not merely a convention: no client-side role
     * holds a channel-update grant once `applyGroupGrantPolicy`
     * (src/server/stream.ts) has stripped the owner-scoped one Stream hands
     * out by default, so Stream rejects a write from the browser — including
     * the host's.
     */
    cook?: CookSession;
  }

  interface CustomUserData {
    username?: string;
  }

  interface CustomMessageData {
    /**
     * A pure system notification: the group's own lifecycle record — created,
     * invited, joined, left. Impersonal and unauthored; always paired with
     * `type: "system"`. See server/moderation.ts.
     */
    isSystem?: boolean;
    /**
     * Si Mas talking. He is the app's automod persona, so his messages are
     * tagged `isAutomod` — announcements and moderation calls alike. Ordinary
     * messages, so they render as his bubble rather than an event line.
     */
    isAutomod?: boolean;
    /**
     * A member answering "what's in your fridge?" during `waiting_inputs` —
     * the ingredient ids they logged. A real message in their own name, because
     * that conversation is the product; the session's `pantry` is the copy the
     * state machine reads (src/server/cook.ts).
     */
    cookPantry?: string[];
    /**
     * Si Mas's message *is* the interface. Tagged with this, it renders as a
     * rich bubble — checklist, progress, buttons — rather than as text
     * (src/components/chat/cook-bubble.tsx). The room has no other controls;
     * see the note on RichBubble in src/lib/cook.ts.
     *
     * Always paired with `isAutomod`, since it's Si Mas speaking, and always
     * with a `text` fallback: anything that renders a message outside our own
     * MessageUI — a push notification, the group card's last-message preview —
     * sees only the text.
     */
    rich?: RichBubble;
  }
}
