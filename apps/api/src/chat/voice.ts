// Myster's voice and the moderation seam (replacing src/server/moderation.ts).
//
// Two voices, one bot account (user:myster), told apart by message `kind`:
//   • system  — the group's lifecycle record (created, invited, joined, left).
//     Rendered author-less, as an event line.
//   • automod — Myster the cooking companion: announcements, the cook session's
//     narration, and the moderator's call-outs. Rendered as his bubble.
// Both are written by the server under the minted Myster token (see ./context).
import type { Surreal } from "surrealdb";
import type { RecordId } from "surrealdb";
import { asMyster } from "./context";

/** A lifecycle event line (no author). */
export async function postSystem(db: Surreal, group: RecordId, text: string): Promise<void> {
  await db.query(
    "CREATE message SET group = $g, sender = user:myster, kind = 'system', text = $t",
    {
      g: group,
      t: text,
    },
  );
}

/** Myster speaking — an ordinary bubble with his name and face. */
export async function sayMyster(db: Surreal, group: RecordId, text: string): Promise<void> {
  await db.query(
    "CREATE message SET group = $g, sender = user:myster, kind = 'automod', text = $t",
    {
      g: group,
      t: text,
    },
  );
}

/** Myster speaking through a rich control bubble (the cook session UI). */
export async function sayMysterBubble(
  db: Surreal,
  group: RecordId,
  text: string,
  rich: unknown,
): Promise<void> {
  await db.query(
    "CREATE message SET group = $g, sender = user:myster, kind = 'automod', text = $t, rich = $r",
    { g: group, t: text, r: rich },
  );
}

/** `bun run announce "…"` — one Myster line into every group. */
export async function broadcastMyster(text: string): Promise<number> {
  return asMyster(async (db) => {
    const ids = ((await db.query("SELECT VALUE id FROM group")) as RecordId[][])[0] ?? [];
    for (const g of ids) await sayMyster(db, g, text);
    return ids.length;
  });
}

// ---------------------------------------------------------------------------
// moderation (placeholder — same contract as the old Stream webhook pass)
// ---------------------------------------------------------------------------
// Now PRE-SEND: run inside the create-message handler before the row is
// written, which the Stream webhook could not do. Swap real rules in here
// (keyword lists, an LLM pass, rate limits, …) without touching any other file.
export type ModerationDecision = { action: "allow" | "flag" | "remove"; reason?: string };

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function autoModerateMessage(_text: string): Promise<ModerationDecision> {
  return { action: "allow" };
}
