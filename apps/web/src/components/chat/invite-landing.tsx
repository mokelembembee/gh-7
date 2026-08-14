"use client";

import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { NAV_FORWARD } from "@/components/route-swap";
import { Button } from "@/components/ui/button";
import { ApiError, apiFetch, postJson } from "@/lib/api";

type Preview = { id: string; name: string; memberCount: number; alreadyJoined: boolean };

type State =
  | { phase: "loading" }
  | { phase: "ready"; preview: Preview }
  | { phase: "error"; message: string };

// Where an invite link lands. Signed-out visitors are sent to /login and
// bounced straight back here, so a link shared with someone who has never
// opened the app still works in one tap.
export function InviteLanding({ token }: { token: string }) {
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ phase: "loading" });
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Untagged, so it cuts: this is a detour the visitor did not ask for, and it
  // is taken before there is anything on this screen worth sliding away.
  const toLogin = useCallback(() => {
    navigate({ to: "/login", search: { next: `/invite/${token}` }, replace: true });
  }, [navigate, token]);

  // Every other way off this screen is a button someone pressed — joining,
  // opening a group they were already in, or giving up on a dead invite — and
  // all three carry on into the app rather than back out of it.
  const toChat = useCallback(() => navigate({ to: "/chat", replace: true }), [navigate]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<Preview>(`/api/chat/groups/join/${token}`)
      .then((preview) => {
        if (!cancelled) setState({ phase: "ready", preview });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          toLogin();
          return;
        }
        setState({
          phase: "error",
          message: err instanceof Error ? err.message : "This invite could not be opened.",
        });
      });
    return () => {
      cancelled = true;
    };
  }, [token, toLogin]);

  const join = async () => {
    if (joining) return;
    setJoining(true);
    setError(null);
    try {
      await postJson(`/api/chat/groups/join/${token}`);
      toChat();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        toLogin();
        return;
      }
      setError(err instanceof Error ? err.message : "Could not join this group.");
      setJoining(false);
    }
  };

  return (
    <main className="grid h-full place-items-center bg-muted/30 p-5">
      <div className="w-full space-y-4 rounded-2xl border border-border bg-background p-5 text-center shadow-sm">
        {state.phase === "loading" ? (
          <p className="text-sm text-muted-foreground">Opening invite…</p>
        ) : state.phase === "error" ? (
          <>
            <h1 className="text-base font-semibold">Invite unavailable</h1>
            <p className="text-sm text-muted-foreground">{state.message}</p>
            <Button variant="outline" className="w-full" onClick={toChat}>
              Go to my groups
            </Button>
          </>
        ) : (
          <>
            <div className="space-y-1">
              <p className="text-xs tracking-wide text-muted-foreground uppercase">
                You’re invited to
              </p>
              <h1 className="text-lg font-semibold">{state.preview.name}</h1>
              <p className="text-sm text-muted-foreground">
                {state.preview.memberCount} {state.preview.memberCount === 1 ? "member" : "members"}{" "}
                · masak bareng
              </p>
            </div>

            {error ? <p className="text-sm text-destructive">{error}</p> : null}

            {state.preview.alreadyJoined ? (
              <Button className="w-full" onClick={toChat}>
                You’re already in — open chat
              </Button>
            ) : (
              <Button className="w-full" onClick={join} disabled={joining}>
                {joining ? "Joining…" : "Join group"}
              </Button>
            )}
          </>
        )}
      </div>
    </main>
  );
}
