"use client";

import { useState } from "react";
import { EllipsisVertical, Info, LogOut } from "lucide-react";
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
import { GroupInfoDialog } from "./group-info-dialog";

// The room's own menu, mirroring the account menu on the groups screen: the two
// "⋮ / avatar" corners of this app are both a dropdown, so the top-right of a
// screen always means the same thing.
//
// Only the things that are about *the group* rather than the conversation live
// here. Starting a cook sits out on the bar next door (an idle room has no
// bubble to hang it on) and everything else the room does is Si Mas's own
// messages.
export function GroupMenu({ meId, onLeft }: { meId: string; onLeft: () => void }) {
  const { channel } = useChannelStateContext();
  const { setActiveChannel } = useChatContext();
  const [info, setInfo] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const groupName = channel.data?.name ?? "this group";

  const leave = async () => {
    if (leaving || !window.confirm(`Leave ${groupName}? A slot frees up right away.`)) return;
    setLeaving(true);
    try {
      await postJson(`/api/groups/${channel.id}/leave`);
      // Back to the list first: this component is inside the channel's subtree,
      // and the group it belongs to no longer exists for us.
      setActiveChannel(undefined);
      onLeft();
    } catch (err) {
      // Paired with the confirm above rather than drawn inline, and the header
      // is why: it is 375px holding a back arrow, a truncating title, Cook and
      // this menu, with nowhere to put "Group not found, or you are not part of
      // it." that wouldn't crush the title. The same native voice that asked the
      // question reports that it failed.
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
          <DropdownMenuItem onClick={() => setInfo(true)}>
            <Info aria-hidden />
            Group info
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={leaving} onClick={leave}>
            <LogOut aria-hidden />
            {leaving ? "Leaving…" : "Leave group"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {info ? <GroupInfoDialog meId={meId} onClose={() => setInfo(false)} /> : null}
    </>
  );
}
