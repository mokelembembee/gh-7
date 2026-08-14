"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { apiFetch, ApiError } from "@/lib/api";
import { SurrealLive } from "@/lib/surreal-live";

// The descriptor served by GET /api/chat/realtime.
export type RealtimeGrant = {
  user: { id: string; username?: string; name?: string };
  surreal: { url: string; namespace: string; database: string; token: string };
};

type SurrealCtx = { client: SurrealLive; me: RealtimeGrant["user"] };

const Ctx = createContext<SurrealCtx | null>(null);

export function useSurreal(): SurrealCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSurreal must be used within <SurrealProvider>");
  return ctx;
}

export type Boot =
  | { phase: "loading" }
  | { phase: "unconfigured"; message: string }
  | { phase: "error"; message: string }
  | { phase: "ready" };

/**
 * Opens the browser's own authenticated SurrealDB connection for the chat UI.
 *
 * Mirrors how the app talked to Stream directly: the session cookie is traded
 * for a record-access token (via /api/chat/realtime, which reads the HttpOnly
 * cookie server-side), then reads + live queries run straight against SurrealDB.
 * A 401 means the session lapsed → back to /login, same as the old chat boot.
 */
export function SurrealProvider({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback?: (boot: Exclude<Boot, { phase: "ready" }>) => ReactNode;
}) {
  const [state, setState] = useState<{ boot: Boot; ctx: SurrealCtx | null }>({
    boot: { phase: "loading" },
    ctx: null,
  });
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    let client: SurrealLive | null = null;
    (async () => {
      try {
        const grant = await apiFetch<RealtimeGrant>("/api/chat/realtime");
        client = new SurrealLive(grant.surreal);
        await client.connect();
        if (cancelled) return client.close();
        setState({ boot: { phase: "ready" }, ctx: { client, me: grant.user } });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401)
          return void navigate({ to: "/login", replace: true });
        setState({
          boot: {
            phase: "error",
            message: err instanceof Error ? err.message : "Failed to connect",
          },
          ctx: null,
        });
      }
    })();
    return () => {
      cancelled = true;
      client?.close();
    };
  }, [navigate]);

  if (state.boot.phase !== "ready" || !state.ctx) {
    return <>{fallback?.(state.boot as Exclude<Boot, { phase: "ready" }>) ?? null}</>;
  }
  return <Ctx.Provider value={state.ctx}>{children}</Ctx.Provider>;
}

/**
 * Runs a SELECT and re-runs it whenever any of `tables` changes on the wire.
 *
 * The live query is the *signal* ("something changed"); the authoritative,
 * permission-filtered state is the re-read. At this app's scale (a handful of
 * small groups) a refetch-per-change is simpler and less bug-prone than merging
 * individual CREATE/UPDATE/DELETE notifications into local state, and it can
 * never drift from what the database would actually return.
 *
 * Returns null until the first read lands (callers distinguish it from []).
 */
export function useLiveQuery<T>(
  sql: string,
  vars: Record<string, unknown>,
  tables: string[],
): T[] | null {
  const { client } = useSurreal();
  const [rows, setRows] = useState<T[] | null>(null);
  const varsKey = JSON.stringify(vars);
  const tablesKey = tables.join(",");

  useEffect(() => {
    let cancelled = false;
    const unsubs: Array<() => void> = [];
    let scheduled = false;

    const refetch = () =>
      client
        .query<T[]>(sql, vars)
        .then((r) => {
          if (!cancelled) setRows(r ?? []);
        })
        .catch(() => {});

    const onSignal = () => {
      if (scheduled) return;
      scheduled = true;
      // Coalesce bursts (e.g. a message + its reaction) into one refetch.
      setTimeout(() => {
        scheduled = false;
        if (!cancelled) refetch();
      }, 60);
    };

    refetch();
    Promise.all(tables.map((t) => client.live(t, onSignal))).then((us) => {
      if (cancelled) return us.forEach((u) => u());
      unsubs.push(...us);
    });

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, sql, varsKey, tablesKey]);

  return rows;
}
