"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { MenuItem, Offer, Order } from "@/server/offers";

export type { MenuItem, Offer, Order };

/** ingredient id -> kilograms. Same shape as a shop basket, different meaning. */
export type Box = Map<string, number>;

/**
 * A region's drops, its menu, and this cook's own claims.
 *
 * Deliberately NOT the same hook as `useMarket`, even though both list things to
 * buy in a region. A drop is a pooled claim against the region's floor price with
 * no shop attached and no courier; a purchase is a named transaction with one
 * shop. Sharing a hook would mean sharing a basket, and the two cannot be the
 * same basket — see db/schema.surql.
 */
export function useDrops(region: string | null) {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<Map<string, Order>>(new Map());
  /**
   * The region we have actually finished loading, not a boolean.
   *
   * `loading` is derived from it below rather than stored, which keeps the
   * effect free of a synchronous setState (react-hooks/set-state-in-effect —
   * the same rule useVendor documents). Keying it on the region rather than
   * flipping a flag also means a region CHANGE goes back to loading on its own,
   * with no reset to remember.
   */
  const [settledFor, setSettledFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (where: string) => {
    const { offers: rows, menu: items } = await apiFetch<{ offers: Offer[]; menu: MenuItem[] }>(
      `/api/offers?region=${encodeURIComponent(where)}`,
    );
    // Every drop's own order, because "have I joined this?" is the first thing
    // the list has to answer and there is no bulk endpoint for it. Bounded by
    // how many drops a region has open at once, which is small.
    const mine = await Promise.all(
      rows.map((offer) =>
        apiFetch<{ order: Order | null }>(`/api/offers/${encodeURIComponent(offer.id)}/order`)
          .then((data) => [offer.id, data.order] as const)
          .catch(() => [offer.id, null] as const),
      ),
    );
    return {
      offers: rows,
      menu: items,
      orders: new Map(mine.flatMap(([id, order]) => (order ? [[id, order] as const] : []))),
    };
  }, []);

  useEffect(() => {
    if (!region) return;
    let cancelled = false;
    load(region)
      .then((next) => {
        if (cancelled) return;
        setOffers(next.offers);
        setMenu(next.menu);
        setOrders(next.orders);
        setError(null);
        setSettledFor(region);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load drops.");
        // Settled, not succeeded: a failure has to stop the spinner too, or the
        // error below never gets a screen to appear on.
        setSettledFor(region);
      });
    return () => {
      cancelled = true;
    };
  }, [region, load]);

  // Nothing to load without a region — the market screen already asks for one.
  const loading = region !== null && settledFor !== region;

  const reload = useCallback(async () => {
    if (!region) return;
    try {
      const next = await load(region);
      setOffers(next.offers);
      setMenu(next.menu);
      setOrders(next.orders);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not refresh drops.");
    }
  }, [region, load]);

  return { offers, menu, orders, loading, error, setError, reload };
}

/**
 * One drop's box.
 *
 * `initial` seeds it from an order this cook already placed, so "change my
 * order" opens on what they actually have rather than on an empty form they
 * have to rebuild from memory. The endpoint is idempotent by (user, offer), so
 * submitting the edited box IS the edit.
 */
export function useBox(menu: readonly MenuItem[], initial: Order | null) {
  const [box, setBox] = useState<Box>(
    () => new Map((initial?.box ?? []).map((line) => [line.ingredient, line.qtyKg])),
  );
  const [servings, setServings] = useState(initial?.servings ?? 2);

  // A delta, never an absolute the caller computed — two taps in one tick would
  // both read the same stale quantity and the second would overwrite the first.
  // Same reason as bumpQty in ./use-market.ts, where it was observed.
  const bump = useCallback((ingredient: string, delta: number) => {
    setBox((prev) => {
      const next = new Map(prev);
      const wanted = Math.round(((prev.get(ingredient) ?? 0) + delta) * 100) / 100;
      // Zero is removal. The schema agrees: `qty_kg ASSERT $value > 0`.
      if (wanted <= 0) next.delete(ingredient);
      else next.set(ingredient, wanted);
      return next;
    });
  }, []);

  const lines = useMemo(
    () =>
      [...box.entries()].flatMap(([ingredient, qtyKg]) => {
        const item = menu.find((row) => row.ingredient === ingredient);
        if (!item) return [];
        // Rounded exactly where the server rounds (placeOrder), so the total on
        // screen is the total that gets stored rather than a near-miss.
        return [{ ...item, qtyKg, priceIdr: Math.round(qtyKg * item.priceIdrPerKg) }];
      }),
    [box, menu],
  );

  const total = useMemo(() => lines.reduce((sum, line) => sum + line.priceIdr, 0), [lines]);

  return { box, servings, setServings, bump, lines, total };
}
