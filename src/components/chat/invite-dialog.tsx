"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";

type InviteLink = { url: string; qr: string; expiresAt: string };

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

// Three ways into a group, in one sheet: type a username, share a link, or let
// someone point a camera at the QR. All three mint the same membership; the
// 3-group cap is enforced server-side whichever route is taken.
export function InviteDialog({
  channelId,
  groupName,
  onClose,
}: {
  channelId: string;
  groupName: string;
  onClose: () => void;
}) {
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const [link, setLink] = useState<InviteLink | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const invite = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = username.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      await postJson(`/api/groups/${channelId}/invites`, { username: trimmed });
      setSent(trimmed);
      setUsername("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const makeLink = async () => {
    if (linkBusy) return;
    setLinkBusy(true);
    setError(null);
    try {
      setLink(await postJson<InviteLink>(`/api/groups/${channelId}/invite-link`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create a link.");
    } finally {
      setLinkBusy(false);
    }
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Couldn’t copy — long-press the link to copy it manually.");
    }
  };

  const share = async () => {
    if (!link || !navigator.share) return;
    // A cancelled share sheet rejects; that isn't an error worth showing.
    await navigator.share({ title: `Join ${groupName}`, url: link.url }).catch(() => {});
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Invite to ${groupName}`}
      className="absolute inset-0 z-50 flex items-end bg-black/50"
      onMouseDown={onClose}
    >
      <div
        className="max-h-full w-full space-y-4 overflow-y-auto rounded-t-2xl border-t border-border bg-background p-4 pb-5 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Invite to {groupName}</h2>
          <p className="text-xs text-muted-foreground">
            Everyone is capped at 3 groups — an invite only counts once it’s accepted.
          </p>
        </div>

        <form className="space-y-2" onSubmit={invite}>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">By username</span>
            <div className="flex gap-2">
              <input
                autoFocus
                className={fieldClasses}
                placeholder="their_username"
                autoCapitalize="none"
                autoCorrect="off"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
              <Button type="submit" disabled={busy || username.trim().length === 0}>
                {busy ? "…" : "Send"}
              </Button>
            </div>
          </label>
          {sent ? <p className="text-xs text-emerald-600">Invite sent to @{sent}.</p> : null}
        </form>

        <div className="space-y-3 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">By link or QR</span>
            {link ? null : (
              <Button size="sm" variant="outline" onClick={makeLink} disabled={linkBusy}>
                {linkBusy ? "Creating…" : "Create link"}
              </Button>
            )}
          </div>

          {link ? (
            <div className="space-y-3">
              <div className="grid place-items-center rounded-xl border border-border bg-white p-3">
                {/* Data URI, already sized by the server; unoptimized skips
                    Next's loader, which can't process inline images anyway. */}
                <Image
                  src={link.qr}
                  alt={`QR code linking to an invite for ${groupName}`}
                  width={176}
                  height={176}
                  unoptimized
                  className="size-44"
                />
              </div>
              <p className="rounded-lg bg-muted px-3 py-2 font-mono text-[11px] leading-4 break-all">
                {link.url}
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="flex-1" onClick={copy}>
                  {copied ? "Copied" : "Copy link"}
                </Button>
                {typeof navigator !== "undefined" && "share" in navigator ? (
                  <Button size="sm" variant="outline" className="flex-1" onClick={share}>
                    Share
                  </Button>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground">
                Anyone with this link can join. It expires in 7 days.
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Creates a link anyone can open to join — handy for a QR someone scans in person.
            </p>
          )}
        </div>

        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        <Button variant="ghost" className="w-full" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}
