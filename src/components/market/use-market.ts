"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { inspectBasket, type BasketLine } from "@/lib/basket";
import type { CourierId } from "@/lib/expedition";
import { apiFetch } from "@/lib/api";
import type { Purchase, Shop, ShopListing } from "@/server/market";

export type { Purchase, Shop, ShopListing };

/** ingredient id -> kilograms wanted. Scoped to ONE shop — see `useBasket`. */
export type Basket = Map<string, number>;

type PrefsResponse = { prefs: { region?: string | null } };

/**
 * The market: which region, which shops, and what this cook has already bought.
 *
 * The region comes from `user.prefs.region` rather than a picker, because it is
 * already the answer to "where do you cook?" — asking twice would let the two
 * disagree, and the surplus a cook is being pushed toward is regional for the
 * same reason. A cook who never set one is asked here rather than shown an
 * arbitrary market's prices.
 */
export function useMarket() {
  const [region, setRegion] = useState<string | null>(null);
  const [askedRegion, setAskedRegion] = useState(false);
  const [shops, setShops] = useState<Shop[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<PrefsResponse>("/api/me/prefs")
      .then((data) => {
        if (cancelled) return;
        setRegion(data.prefs.region ?? null);
        setAskedRegion(true);
        // A cook with no region has no market to show, and nothing further to
        // wait for — say so now rather than spin.
        if (!data.prefs.region) setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load your profile.");
        setAskedRegion(true);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(
    (where: string) =>
      Promise.all([
        apiFetch<{ shops: Shop[] }>(`/api/market?region=${encodeURIComponent(where)}`),
        apiFetch<{ purchases: Purchase[] }>("/api/market/purchases"),
      ]),
    [],
  );

  useEffect(() => {
    if (!region) return;
    let cancelled = false;
    load(region)
      .then(([market, mine]) => {
        if (cancelled) return;
        setShops(market.shops);
        setPurchases(mine.purchases);
        setError(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load the market.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [region, load]);

  /**
   * Refetch after a buy.
   *
   * BOTH, always. A purchase moves stock (via the `sold` view), so refreshing
   * only the receipt list would leave the shop insisting it still has the kilos
   * this cook just took — the same reason useVendor reloads the shop and its
   * stock together rather than per-panel.
   */
  const reload = useCallback(async () => {
    if (!region) return;
    try {
      const [market, mine] = await load(region);
      setShops(market.shops);
      setPurchases(mine.purchases);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not refresh the market.");
    }
  }, [region, load]);

  return { region, askedRegion, shops, purchases, loading, error, setError, reload };
}

/**
 * One shop's basket, and everything wrong with it.
 *
 * Scoped to a shop because a purchase is (db/schema.surql): a courier and a
 * pickup point belong to a shop, so a basket spanning two of them is two
 * deliveries wearing one coat. Switching shops therefore clears it, rather than
 * quietly carrying kubis from one seller to another at the wrong price.
 */
export function useBasket(shop: Shop | null) {
  const [basket, setBasket] = useState<Basket>(new Map());
  const [courier, setCourier] = useState<CourierId | null>(null);

  /**
   * Move a line by a delta, never to an absolute the caller worked out.
   *
   * The caller CANNOT compute `qtyKg + 0.25` itself: it would read the quantity
   * from its render closure, so two taps landing in one tick both start from the
   * same stale number and the second silently overwrites the first instead of
   * adding to it. Observed — four rapid taps on "+" produced 0.25kg and a
   * Rp1.000 total for what should have been 1kg and Rp4.000. A person clicking
   * at human speed never sees it, which is exactly what makes it worth closing
   * here rather than trusting.
   *
   * Reading `prev` inside the updater is what makes the increments compose.
   */
  const bumpQty = useCallback((ingredient: string, delta: number, maxKg: number) => {
    setBasket((prev) => {
      const next = new Map(prev);
      // Rounded to the 100th because 0.25 + 0.25 + 0.25 is 0.7500000000000001,
      // and that renders — and would then be the qty the schema prices against.
      const wanted = Math.round(((prev.get(ingredient) ?? 0) + delta) * 100) / 100;
      // Zero is removal, not a zero-quantity line. The schema agrees:
      // `qty_kg ASSERT $value > 0`.
      if (wanted <= 0) next.delete(ingredient);
      else next.set(ingredient, Math.min(wanted, maxKg));
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    setBasket(new Map());
    setCourier(null);
  }, []);

  const lines: BasketLine[] = useMemo(() => {
    if (!shop) return [];
    return [...basket.entries()].flatMap(([ingredient, qtyKg]) => {
      const listing = shop.listings.find((row) => row.ingredient === ingredient);
      if (!listing) return [];
      return [
        {
          ingredient,
          name: listing.name,
          qtyKg,
          priceIdrPerKg: listing.priceIdrPerKg,
          shelfLifeDays: listing.shelfLifeDays,
          couriers: listing.couriers,
          remainingKg: listing.remainingKg,
        },
      ];
    });
  }, [shop, basket]);

  // The same judgement the server re-runs and the schema enforces — run here so
  // the cook is told before they tap, in a sentence, rather than after, by a
  // constraint violation.
  const verdict = useMemo(() => inspectBasket(lines, courier), [lines, courier]);

  // A courier that stops being viable — because a pakcoy just went in the bag —
  // must not stay selected. Derived rather than corrected in an effect: the
  // selection is only real if it is still on offer.
  const effectiveCourier = useMemo(
    () => (courier && verdict.couriers.available.some((c) => c.id === courier) ? courier : null),
    [courier, verdict.couriers.available],
  );

  return { basket, lines, courier: effectiveCourier, setCourier, bumpQty, clear, verdict };
}
