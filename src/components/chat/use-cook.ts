"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { Channel } from "stream-chat";
import {
  humanizeIngredientId,
  readSession,
  type CatalogIngredient,
  type CookSession,
} from "@/lib/cook";
import { apiFetch } from "@/lib/api";

/**
 * The group's cooking session, live.
 *
 * Every member is already watching the channel, and the server writes the
 * session onto `channel.data` (src/server/cook.ts) — so a transition arrives as
 * a `channel.updated` over the socket that is already open. No polling, and
 * nothing to reconcile. The channel *is* the store, so this subscribes to it as
 * one rather than copying it into React state and keeping the two in step.
 *
 * Subscribed here rather than read off `useChannelStateContext`, which tracks
 * members and messages but is not obliged to re-render on channel *data*.
 *
 * Two things make this correct, and both are load-bearing:
 *
 *   • The snapshot is stable. `readSession` returns `data.cook` or a shared
 *     IDLE_SESSION constant — it never builds an object — so repeated reads are
 *     reference-equal and useSyncExternalStore doesn't spin.
 *   • The snapshot is fresh. The SDK applies the event to `channel.data` in
 *     `_handleChannelEvent` and only *then* calls listeners registered through
 *     `channel.on`, so by the time this is notified the read is current. And it
 *     reassigns `channel.data` rather than mutating it, so a changed session is
 *     a new reference and the re-render actually happens.
 */
export function useCookSession(channel: Channel): CookSession {
  const subscribe = useCallback(
    (onStoreChange: () => void) => channel.on("channel.updated", onStoreChange).unsubscribe,
    [channel],
  );
  // Reads whichever channel is current, so switching conversations needs no
  // re-seeding step.
  const snapshot = useCallback(() => readSession(channel.data), [channel]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

// ---------------------------------------------------------------------------
// the ingredient catalog
// ---------------------------------------------------------------------------
// 84 rows of reference data, identical for every user, that only changes when
// someone re-runs scripts/seed.ts. Fetched once per page load and shared by
// every component that needs to turn an id into a word.

let pending: Promise<Map<string, CatalogIngredient>> | null = null;

function loadCatalog(): Promise<Map<string, CatalogIngredient>> {
  pending ??= apiFetch<{ ingredients: CatalogIngredient[] }>("/api/cook/ingredients")
    .then((data) => new Map(data.ingredients.map((item) => [item.id, item])))
    .catch((err) => {
      pending = null; // a blip must not be cached for the life of the tab
      throw err;
    });
  return pending;
}

/** Null until it lands. Callers name ids through `nameOf`, which copes. */
export function useIngredientCatalog(): Map<string, CatalogIngredient> | null {
  const [catalog, setCatalog] = useState<Map<string, CatalogIngredient> | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadCatalog()
      .then((loaded) => {
        if (!cancelled) setCatalog(loaded);
      })
      // Swallowed on purpose: every id still renders through the fallback in
      // `nameOf`, so a failed catalog costs a little polish and nothing else.
      // The panel must not become a error screen over it.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return catalog;
}

/**
 * What this cook owns — the Items tab's kitchen, as bare ids.
 *
 * Only used to SEED the fridge picker, and that is the whole of the claim. The
 * kitchen and a room's fridge are deliberately different facts (db/schema.surql
 * is emphatic: "what you told a room on Saturday is not the same claim as what
 * you own"), so this fills the box in and the member still presses the button.
 * Nothing here submits anything.
 *
 * Null while it loads, and on failure — never []. The caller distinguishes them:
 * an empty kitchen and an unloaded one both pre-fill nothing, but only the
 * second must not be mistaken for "this cook owns nothing" if that ever starts
 * meaning something.
 *
 * Errors are swallowed like the catalog's above. A kitchen that won't load costs
 * a convenience; typing your fridge out by hand is the thing this screen was
 * always for.
 */
export function useMyKitchen(): string[] | null {
  const [kitchen, setKitchen] = useState<string[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ pantry: { ingredient: string }[] }>("/api/me/pantry")
      .then((data) => {
        if (!cancelled) setKitchen(data.pantry.map((item) => item.ingredient));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return kitchen;
}

export function nameOf(catalog: Map<string, CatalogIngredient> | null, id: string): string {
  return catalog?.get(id)?.name ?? humanizeIngredientId(id);
}
