"use client";

import { useEffect, useState } from "react";
import type { Channel as StreamChannel, ChannelFilters } from "stream-chat";
import { useChatContext } from "stream-chat-react";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";

// `invite: "pending"` is a documented queryChannels filter that the SDK's
// ChannelFilters type doesn't model (it only derives channel fields).
const PENDING_INVITES_FILTER = { type: "group", invite: "pending" } as unknown as ChannelFilters;

// Pending group invites, straight from Stream, with accept/decline going
// through our API so the 3-group cap is enforced server-side on accept.
export function InvitesPanel({ onChanged }: { onChanged: () => void }) {
  const { client } = useChatContext();
  const [invites, setInvites] = useState<StreamChannel[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped by invite-related websocket events and after acting on an invite;
  // the effect below re-queries whenever it changes.
  const [refreshTick, setRefreshTick] = useState(0);
  const refresh = () => setRefreshTick((tick) => tick + 1);

  useEffect(() => {
    let ignore = false;
    client
      .queryChannels(PENDING_INVITES_FILTER, [{ created_at: -1 }], { watch: false, state: true })
      .then((channels) => {
        if (!ignore) setInvites(channels);
      })
      .catch(() => {
        // Non-fatal; the panel just stays as-is.
      });
    const subscription = client.on((event) => {
      if (
        event.type === "notification.invited" ||
        event.type === "notification.invite_accepted" ||
        event.type === "notification.invite_rejected"
      ) {
        refresh();
      }
    });
    return () => {
      ignore = true;
      subscription.unsubscribe();
    };
  }, [client, refreshTick]);

  const act = async (channelId: string, action: "accept" | "reject") => {
    setBusyId(channelId);
    setError(null);
    try {
      await postJson(`/api/groups/${channelId}/invites/${action}`);
      refresh();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusyId(null);
    }
  };

  if (invites.length === 0 && !error) return null;

  return (
    <section className="space-y-2 border-b border-border bg-muted/40 px-4 py-3">
      <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Invites
      </h2>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <ul className="space-y-2">
        {invites
          .filter((channel): channel is StreamChannel & { id: string } => Boolean(channel.id))
          .map((channel) => (
            <li key={channel.cid} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">
                {channel.data?.name ?? "Unnamed group"}
              </span>
              <Button
                size="xs"
                disabled={busyId === channel.id}
                onClick={() => act(channel.id, "accept")}
              >
                Join
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={busyId === channel.id}
                onClick={() => act(channel.id, "reject")}
              >
                Decline
              </Button>
            </li>
          ))}
      </ul>
    </section>
  );
}
