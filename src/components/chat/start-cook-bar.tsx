"use client";

import { useState } from "react";
import { ChefHat } from "lucide-react";
import { useChannelStateContext } from "stream-chat-react";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import { isSiMas } from "@/lib/si-mas";
import { cn } from "@/lib/utils";
import { useCookSession } from "./use-cook";

/**
 * The cooking session's one control that isn't a Si Mas bubble.
 *
 * Everything else the room does — logging fridges, the checklist, the
 * overrides, finishing — lives in the bubble Si Mas posted at that moment
 * (./cook-bubble.tsx), because the conversation is the interface. Starting is
 * the exception, and the reason is structural rather than taste: an idle room
 * has had nothing happen in it, so there is no bubble to hang this on. Posting
 * one at group creation wouldn't fix it either — every group that existed
 * before the feature would still have no way in.
 *
 * So it rides above the composer, which is the one part of the room that is
 * always there and always the same distance from the thumb whatever the
 * timeline is doing. It used to be a button in the header, which put the room's
 * only available move at the far end of the screen from the hand, wearing the
 * same weight as "back" and the overflow menu.
 *
 * Open by default rather than behind a tap: an idle room has exactly one move,
 * and a menu you must find first to discover the only thing you can do is a
 * puzzle, not an interface. It renders nothing once a cook is running and the
 * composer closes the gap — so it costs an active room no space.
 */
export function StartCookBar({ meId }: { meId: string }) {
  const { channel, members } = useChannelStateContext();
  const session = useCookSession(channel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Mirrors requireDriver in src/server/cook.ts, Si Mas excluded from the room
  // like everywhere else: the host starts while they're here, and if they've
  // gone home, whoever is left can. This only draws the bar — the server is
  // the gate.
  const memberMap = members ?? channel.state.members;
  const hostId = channel.data?.created_by?.id;
  const host = hostId && !isSiMas(hostId) ? memberMap[hostId] : undefined;
  const hostIsHere = Boolean(host && (!host.invited || host.invite_accepted_at));
  const canStart = !hostIsHere || hostId === meId;

  if (session.state !== "idle" || !canStart) return null;

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/groups/${channel.id}/cook/advance`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    // px-4 puts it in the same column as the bubbles above; the composer below
    // carries its own padding, so this only owes the gap between the two.
    <div className="px-4 pb-2">
      <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 px-2.5 py-2">
        <ChefHat aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        {/* A failure takes the sentence's place rather than stacking under it.
            The bar is one line tall by design and sits directly on the
            composer — a second line would shove the input down the moment
            something went wrong, which is the worst time to move the thing
            under someone's thumb. */}
        <p
          className={cn(
            "min-w-0 flex-1 truncate text-xs",
            error ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {error ?? "Pool what's left in your fridges and cook together."}
        </p>
        <Button size="xs" disabled={busy} onClick={start}>
          {busy ? "Starting…" : "Start cooking"}
        </Button>
      </div>
    </div>
  );
}
