"use client";

import { useState } from "react";
import { useChannelStateContext, useChatContext } from "stream-chat-react";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import { FormDialog } from "./form-dialog";
import { InviteDialog } from "./invite-dialog";

type DialogKind = "invite" | "announce" | null;

// Per-group actions under the header: invite, owner announcements (the
// system-message pipeline), and leaving the group.
export function GroupToolbar({ meId, onLeft }: { meId: string; onLeft: () => void }) {
  const { channel } = useChannelStateContext();
  const { setActiveChannel } = useChatContext();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOwner = channel.data?.created_by?.id === meId;
  const groupName = channel.data?.name ?? "this group";

  const leave = async () => {
    if (leaving || !window.confirm(`Leave ${groupName}? A slot frees up right away.`)) return;
    setLeaving(true);
    setError(null);
    try {
      await postJson(`/api/groups/${channel.id}/leave`);
      setActiveChannel(undefined);
      onLeft();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setLeaving(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-muted/30 px-4 py-1.5">
      <Button size="xs" variant="outline" onClick={() => setDialog("invite")}>
        Invite
      </Button>
      {isOwner ? (
        <Button size="xs" variant="outline" onClick={() => setDialog("announce")}>
          Announce
        </Button>
      ) : null}
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
      <Button
        size="xs"
        variant="destructive"
        className="ml-auto"
        onClick={leave}
        disabled={leaving}
      >
        {leaving ? "Leaving…" : "Leave group"}
      </Button>

      {dialog === "invite" && channel.id ? (
        <InviteDialog
          channelId={channel.id}
          groupName={groupName}
          onClose={() => setDialog(null)}
        />
      ) : null}

      {dialog === "announce" ? (
        <FormDialog
          title="Announcement from Si Mas"
          description="Si Mas posts this to the group in his own voice."
          label="Message"
          placeholder="Heads up, everyone…"
          submitLabel="Send announcement"
          multiline
          onClose={() => setDialog(null)}
          onSubmit={async (text) => {
            await postJson(`/api/groups/${channel.id}/announce`, { text });
          }}
        />
      ) : null}
    </div>
  );
}
