"use client";

import { useEffect, useState } from "react";
import { useChannelStateContext } from "stream-chat-react";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import { isSiMas } from "@/lib/si-mas";
import { UserAvatar } from "./avatar";

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

// The group at rest: what it's called and who is in it. Read-only, with exactly
// one exception — the host can rename it. Everything a member might *do* from
// here (invite, leave) is a door of its own; this sheet only says what is.
//
// Bottom sheet rather than a centred dialog, matching the invite one: both are
// reached from a menu at the top of a phone and answered with a thumb at the
// bottom of it. `absolute`, not `fixed`, so it dims the phone rather than the
// desktop around it (see form-dialog.tsx).
export function GroupInfoDialog({ meId, onClose }: { meId: string; onClose: () => void }) {
  const { channel, members } = useChannelStateContext();
  const groupName = channel.data?.name ?? "Group";
  const hostId = channel.data?.created_by?.id;
  const isOwner = hostId === meId;

  const [name, setName] = useState(groupName);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // The same two exclusions as the card's face stack and joinedMemberIds on the
  // server: an invitee who hasn't accepted isn't in the group yet, and Si Mas is
  // a member of every group only so he can be `@`-ed. Counting him here would
  // also make this sheet disagree with the count on the card.
  const roster = Object.entries(members ?? channel.state.members)
    .filter(([uid, member]) => (!member.invited || member.invite_accepted_at) && !isSiMas(uid))
    .map(([uid, member]) => ({ uid, member }));

  const rename = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === groupName || busy) return;
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/groups/${channel.id}/rename`, { name: trimmed });
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t rename the group.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`About ${groupName}`}
      className="absolute inset-0 z-50 flex items-end bg-black/50"
      onMouseDown={onClose}
    >
      <div
        className="max-h-full w-full space-y-4 overflow-y-auto rounded-t-2xl border-t border-border bg-background p-4 pb-5 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Group info</h2>
          <p className="text-xs text-muted-foreground">
            {roster.length} of 8 {roster.length === 1 ? "person" : "people"} — Si Mas doesn’t take a
            seat.
          </p>
        </div>

        {isOwner ? (
          <form className="space-y-2" onSubmit={rename}>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Name</span>
              <div className="flex gap-2">
                <input
                  className={fieldClasses}
                  maxLength={80}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
                <Button
                  type="submit"
                  disabled={busy || !name.trim() || name.trim() === groupName}
                >
                  {busy ? "…" : "Save"}
                </Button>
              </div>
            </label>
            {saved ? <p className="text-xs text-emerald-600">Renamed.</p> : null}
          </form>
        ) : (
          <div className="space-y-1.5">
            <span className="text-sm font-medium">Name</span>
            <p className="truncate rounded-lg bg-muted px-3 py-2 text-sm">{groupName}</p>
          </div>
        )}

        <div className="space-y-2 border-t border-border pt-3">
          <span className="text-sm font-medium">In this group</span>
          <ul className="space-y-2.5">
            {roster.map(({ uid, member }) => {
              const memberName = member.user?.name ?? member.user?.id ?? "Member";
              return (
                <li key={uid} className="flex items-center gap-2.5">
                  <UserAvatar
                    name={memberName}
                    image={member.user?.image}
                    className="size-8 text-[11px]"
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {memberName}
                    {uid === meId ? (
                      <span className="text-muted-foreground"> · you</span>
                    ) : null}
                  </span>
                  {uid === hostId ? (
                    <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                      Host
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>

        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        <Button variant="ghost" className="w-full" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}
