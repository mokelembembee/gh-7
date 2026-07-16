"use client";

import { useState } from "react";
import { ChefHat } from "lucide-react";
import { useChannelStateContext } from "stream-chat-react";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import { isSiMas } from "@/lib/si-mas";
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
 * Stands alone rather than living in the toolbar so it can be dropped wherever
 * the conversation header ends up. It renders nothing at all unless the room is
 * idle, so it costs no space once a cook is running.
 */
export function StartCookButton({ meId }: { meId: string }) {
  const { channel, members } = useChannelStateContext();
  const session = useCookSession(channel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Mirrors requireDriver in src/server/cook.ts, Si Mas excluded from the room
  // like everywhere else: the host starts while they're here, and if they've
  // gone home, whoever is left can. This only draws the button — the server is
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
    <>
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
      <Button size="xs" disabled={busy} onClick={start}>
        <ChefHat aria-hidden />
        {busy ? "Starting…" : "Masak"}
      </Button>
    </>
  );
}
