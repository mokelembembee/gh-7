"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { CatalogIngredient } from "@/lib/cook";
import type { PantryItem } from "@/server/pantry";

export type { PantryItem };

/**
 * This cook's kitchen, and the catalog to edit it against.
 *
 * The catalog rides along because the Items tab is useless without it — you
 * cannot add cabbage to a list that does not know cabbage exists. It is the same
 * 84 rows the cook picker loads (/api/cook/ingredients), fetched once here
 * rather than threaded down from the room: this tab is reachable without ever
 * opening a group.
 */
export function usePantry() {
  const [pantry, setPantry] = useState<PantryItem[]>([]);
  const [catalog, setCatalog] = useState<CatalogIngredient[]>([]);
  const [settled, setSettled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiFetch<{ pantry: PantryItem[] }>("/api/me/pantry"),
      apiFetch<{ ingredients: CatalogIngredient[] }>("/api/cook/ingredients"),
    ])
      .then(([mine, all]) => {
        if (cancelled) return;
        setPantry(mine.pantry);
        setCatalog(all.ingredients);
        setError(null);
        setSettled(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load your kitchen.");
        // Settled, not succeeded — a failure has to stop the spinner too, or the
        // error never gets a screen to appear on.
        setSettled(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Write the whole list.
   *
   * Optimistic on purpose: this is a checkbox, and a checkbox that waits for a
   * round trip before it ticks feels broken. The server's answer replaces the
   * guess, so a rejected write corrects itself rather than lingering.
   */
  const save = useCallback(
    async (ingredients: string[]) => {
      try {
        const { pantry: next } = await apiFetch<{ pantry: PantryItem[] }>("/api/me/pantry", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ingredients }),
        });
        setPantry(next);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not save.");
      }
    },
    [],
  );

  const reload = useCallback(async () => {
    try {
      const { pantry: next } = await apiFetch<{ pantry: PantryItem[] }>("/api/me/pantry");
      setPantry(next);
    } catch {
      // A failed refresh leaves the last good list up. Nothing was lost.
    }
  }, []);

  return { pantry, catalog, loading: !settled, error, setError, save, reload };
}
