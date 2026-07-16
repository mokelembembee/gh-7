import type { Event } from "stream-chat";
import { applyModerationDecision, autoModerateMessage } from "@/server/moderation";
import { streamEnv } from "@/server/env";
import { nimbrung } from "@/server/si-mas";
import { GROUP_CHANNEL_TYPE, streamServer, SYSTEM_USER_ID } from "@/server/stream";
import { mintSessionToken } from "@/server/tokens";

// Stream webhook receiver — where every group message reaches the server, and
// therefore the entry point for both things the server does with one:
// auto-moderation (src/server/moderation.ts) and Si Mas joining the
// conversation (src/server/si-mas.ts).
//
// Point the "webhook URL" of your Stream app at {APP_URL}/api/stream/webhook.
// **Stream cannot reach localhost** — in development this needs a tunnel
// (`cloudflared tunnel --url http://localhost:3000`) with APP_URL and the
// dashboard's webhook URL both pointed at it. Without that, Si Mas still
// narrates every room transition (those are server-initiated) but never chimes
// in, because no message ever arrives here.
//
// Static route, so it wins over the /api/[[...slugs]] catch-all that serves the
// Elysia app.

type WebhookEvent = Partial<Event>;

export async function POST(request: Request): Promise<Response> {
  if (!streamEnv()) {
    return Response.json({ error: "Stream is not configured." }, { status: 503 });
  }

  // Signature check needs the exact raw body bytes.
  const rawBody = await request.text();
  const signature = request.headers.get("x-signature");
  if (!signature || !streamServer().verifyWebhook(rawBody, signature)) {
    return Response.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let event: WebhookEvent;
  try {
    event = JSON.parse(rawBody) as WebhookEvent;
  } catch {
    return Response.json({ error: "Malformed payload." }, { status: 400 });
  }

  if (isGroupMessageFromAHuman(event)) {
    const decision = await autoModerateMessage(event.message!);
    await applyModerationDecision(event.message!, event.channel_id!, decision);
    await letSiMasListen(event);
  }

  return Response.json({ received: true });
}

// Never moderate the moderator, and never let Si Mas answer himself — a bot
// that hears its own voice talks forever.
function isGroupMessageFromAHuman(event: WebhookEvent): boolean {
  return (
    event.type === "message.new" &&
    event.channel_type === GROUP_CHANNEL_TYPE &&
    Boolean(event.channel_id) &&
    Boolean(event.message) &&
    event.message!.type !== "system" &&
    event.message!.user?.id !== SYSTEM_USER_ID
  );
}

/**
 * Hand the message to Si Mas, with the channel's live state.
 *
 * The token: reading the ingredient catalog needs a signed-in user, because
 * `ingredient` is `FOR select WHERE $auth.id != NONE` (db/schema.surql) and this
 * app holds no standing credentials — not even here. So the author of the
 * message lends theirs: they are a real signed-in user, the catalog is
 * reference data they can already read, and the token is minted for them alone.
 * That keeps the "no admin token at runtime" rule intact rather than carving
 * out an exception for the one caller that has no session cookie.
 *
 * Swallows its own errors. Si Mas is a garnish on the message pipeline; if he
 * falls over, the webhook still has to 200 or Stream will retry the delivery
 * and moderate the message twice.
 */
async function letSiMasListen(event: WebhookEvent): Promise<void> {
  const authorUid = event.message?.user?.id;
  if (!authorUid) return;

  try {
    const [channel] = await streamServer().queryChannels(
      { type: GROUP_CHANNEL_TYPE, id: { $eq: event.channel_id! } },
      {},
      { limit: 1, state: true, watch: false, member_limit: 100 },
    );
    if (!channel) return;
    await nimbrung(channel, event.message!, await mintSessionToken(`user:${authorUid}`));
  } catch (error) {
    console.error("Si Mas could not listen:", error);
  }
}
