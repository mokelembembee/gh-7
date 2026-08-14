"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { Purchase } from "@gh7/core/types";

export type { Purchase };

/**
 * How often the sales worklist refetches, in ms.
 *
 * Slower than the harvest board (useDemand, 4s) on purpose: a drop's headline
 * moves whenever anyone in the region decides what to cook, and watching it
 * climb is the point. A sale is a discrete event — one person, one basket — and
 * a stall does not need it inside four seconds. Polling for the same reason
 * though: no LIVE SELECT over the HTTP /sql endpoint (src/server/db.ts).
 */
const POLL_MS = 15000;

/**
 * Sales into this shop, and moving them along.
 *
 * Separate from `useVendor` because it has a different clock: the shop and its
 * stock change when THIS vendor touches them, so they reload on a save. This
 * changes when a stranger buys something.
 */
export function useSales(hasShop: boolean) {
  const [sales, setSales] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (signal?: { cancelled: boolean }) =>
      apiFetch<{ sales: Purchase[] }>("/api/vendor/sales")
        .then((data) => {
          if (signal?.cancelled) return;
          setSales(data.sales);
          setError(null);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (signal?.cancelled) return;
          // A failed poll keeps the last good list on screen. Blanking a
          // worklist because the wifi blinked is worse than showing it stale.
          setError(err instanceof Error ? err.message : "Could not load your sales.");
          setLoading(false);
        }),
    [],
  );

  useEffect(() => {
    if (!hasShop) return;
    const signal = { cancelled: false };
    void load(signal);
    const tick = () => {
      if (document.visibilityState === "visible") void load(signal);
    };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      signal.cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [hasShop, load]);

  /**
   * Confirm or deliver.
   *
   * Refetches rather than patching the row in place: `status` is not the only
   * thing that moved. A confirmation is what stops the buyer withdrawing (the
   * schema's `FOR delete WHERE ... status = 'pending'`), so the list a vendor
   * sees after acting has to be the list the database actually holds — not our
   * optimistic guess at it.
   */
  const setStatus = useCallback(
    async (purchase: string, status: "confirmed" | "delivered") => {
      try {
        await apiFetch(`/api/vendor/sales/${encodeURIComponent(purchase)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status }),
        });
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not update that sale.");
      }
    },
    [load],
  );

  return { sales, loading, error, setStatus, reload: load };
}
