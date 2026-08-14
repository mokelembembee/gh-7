// Broadcasts an announcement to every group in Myster's voice. Admin/system
// tooling — the HTTP API deliberately has no global-broadcast route.
//
//   bun run announce "Scheduled maintenance tonight at 22:00 UTC"
//
// Bun loads .env.local automatically; it uses the same SURREAL_* config and the
// SURREAL_AUTH_JWT_KEY the app already holds (it posts under the minted Myster
// token, like the server does — no extra credential). See src/server/chat/voice.ts.
import { broadcastMyster } from "../src/chat/voice";

const text = process.argv.slice(2).join(" ").trim();
if (!text) {
  console.error('Usage: bun run announce "<message>"');
  process.exit(1);
}

try {
  const sent = await broadcastMyster(text);
  console.log(`Announcement delivered to ${sent} group(s).`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
process.exit(0);
