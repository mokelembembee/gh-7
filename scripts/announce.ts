// Broadcasts an announcement to every group channel in Si Mas's voice.
// Admin/system tooling for the auto-moderation pipeline (docs/chat.md) — the
// HTTP API deliberately has no global-broadcast route.
//
//   bun run announce "Scheduled maintenance tonight at 22:00 UTC"
//
// Bun loads .env.local automatically; STREAM_API_KEY / STREAM_API_SECRET must
// be set.
import { broadcastSiMasMessage } from "../src/server/moderation";

const text = process.argv.slice(2).join(" ").trim();
if (!text) {
  console.error('Usage: bun run announce "<message>"');
  process.exit(1);
}

try {
  const sent = await broadcastSiMasMessage(text);
  console.log(`Announcement delivered to ${sent} group(s).`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
