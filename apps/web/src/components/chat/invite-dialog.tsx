"use client";

import { useState } from "react";
import { apiFetch, postJson } from "@/lib/api";
import { Button } from "@/components/ui/button";

export function InviteDialog({ groupId, onClose }: { groupId: string; onClose: () => void }) {
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; qr: string } | null>(null);

  const invite = async () => {
    if (!username.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      await postJson(`/api/chat/groups/${groupId}/invites`, { username: username.trim() });
      setMsg(`Invited @${username.trim()}.`);
      setUsername("");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't invite.");
    } finally {
      setBusy(false);
    }
  };

  const makeLink = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ url: string; qr: string }>(
        `/api/chat/groups/${groupId}/invite-link`,
        {
          method: "POST",
        },
      );
      setLink(res);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't make a link.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="absolute inset-0 z-40 grid place-items-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm space-y-3 rounded-xl border border-border bg-background p-4 shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-base font-semibold">Invite to the group</h2>
        <div className="flex gap-2">
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && invite()}
            placeholder="username"
            className="flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
          />
          <Button size="sm" disabled={busy} onClick={invite}>
            Invite
          </Button>
        </div>
        <div className="border-t border-border pt-3">
          {link ? (
            <div className="space-y-2 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={link.qr} alt="Invite QR code" className="mx-auto size-40 rounded-lg" />
              <input
                readOnly
                value={link.url}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-xs"
              />
            </div>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={makeLink}
              className="w-full"
            >
              Create an invite link / QR
            </Button>
          )}
        </div>
        {msg ? <p className="text-xs text-muted-foreground">{msg}</p> : null}
        <Button size="sm" variant="ghost" className="w-full" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}
