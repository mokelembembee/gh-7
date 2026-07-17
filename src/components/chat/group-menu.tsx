"use client";

import { useState } from "react";
import { EllipsisVertical, Info, LogOut, Megaphone, UserPlus } from "lucide-react";
import { useChannelStateContext, useChatContext } from "stream-chat-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { postJson } from "@/lib/api";
import { FormDialog } from "./form-dialog";
import { GroupInfoDialog } from "./group-info-dialog";
import { InviteDialog } from "./invite-dialog";

// The room's own menu, mirroring the account menu on the groups screen: the two
// "⋮ / avatar" corners of this app are both a dropdown, so the top-right of a
// screen always means the same thing.
//
// Only the things that are about *the group* rather than the conversation live
// here. Starting a cook sits out on the bar next door (an idle room has no
// bubble to hang it on) and everything else the room does is Si Mas's own
// messages.
//
// Invite and Announce are here because this menu is the room's only door, and
// they had no other one: they used to sit on a bar below the header that this
// dropdown replaced, and the bar stopped being rendered without them moving —
// so the group's own empty state offered an invite nothing could open. Announce
// is the host speaking *as* the room rather than in it, which is why it belongs
// beside Group info and not in the composer.
type DialogKind = "info" | "invite" | "announce" | null;

export function GroupMenu({ meId, onLeft }: { meId: string; onLeft: () => void }) {
  const { channel } = useChannelStateContext();
  const { setActiveChannel } = useChatContext();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [leaving, setLeaving] = useState(false);

  const groupName = channel.data?.name ?? "this group";
  const isOwner = channel.data?.created_by?.id === meId;

  const leave = async () => {
    if (leaving || !window.confirm(`Leave ${groupName}? A slot frees up right away.`)) return;
    setLeaving(true);
    try {
      // Out of the room first, and *then* ask the server — the room you just
      // left is not somewhere to be kept waiting. Awaiting the request here
      // instead used to park you in the group for the length of a round trip,
      // which is the one thing every other screen in this app refuses to do
      // (see the note on the layer in chat-app.tsx), and it also meant the room
      // was still on screen when the server's answer arrived: leaving removes
      // the membership, Stream pushes `notification.removed_from_channel` back
      // down the socket, and the room's channel is dead from that moment. Going
      // now means the layer leaves on the same curve `back` uses, drawn as
      // itself, and the news usually arrives after it is already gone.
      setActiveChannel(undefined);
      await postJson(`/api/groups/${channel.id}/leave`);
      onLeft();
    } catch (err) {
      // Paired with the confirm above rather than drawn inline, and the header
      // is why: it is 375px holding a back arrow, a truncating title, Cook and
      // this menu, with nowhere to put "Group not found, or you are not part of
      // it." that wouldn't crush the title. The same native voice that asked the
      // question reports that it failed.
      //
      // It now reports it from the group list, since the room left before the
      // request did — and the list is the honest place to hear it, because a
      // failed leave means the group is still sitting right there in it. The
      // `onLeft` above is what a *successful* leave refetches with, so the row
      // staying put is the same fact the alert just stated. Nothing to undo.
      window.alert(err instanceof Error ? err.message : "Something went wrong.");
      setLeaving(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button size="icon-sm" variant="ghost" className="opacity-50" />}
          aria-label={`About ${groupName}`}
        >
          <EllipsisVertical aria-hidden />
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={() => setDialog("info")}>
            <Info aria-hidden />
            Group info
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setDialog("invite")}>
            <UserPlus aria-hidden />
            Invite
          </DropdownMenuItem>
          {isOwner ? (
            <DropdownMenuItem onClick={() => setDialog("announce")}>
              <Megaphone aria-hidden />
              Announce
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={leaving} onClick={leave}>
            <LogOut aria-hidden />
            {leaving ? "Leaving…" : "Leave group"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {dialog === "info" ? (
        <GroupInfoDialog meId={meId} onClose={() => setDialog(null)} />
      ) : null}

      {/* channel.id is set for any room we could be looking at; the guard is
          what makes that a type rather than an assertion. */}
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
    </>
  );
}
