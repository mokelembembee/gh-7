"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { inspectBasket, type BasketLine } from "@gh7/core/basket";
import type { CourierId } from "@gh7/core/expedition";
import { apiFetch } from "@/lib/api";
import { loadPrefs } from "@/components/prefs/use-prefs";
import type { Purchase, Shop, ShopListing } from "@gh7/core/types";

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
    // The chat's "you could just buy this" reads a cached copy of this same
    // shelf (`loadStocked`), and whatever called this just moved it. Dropped
    // here rather than at the two call sites because this is already the one
    // place a buy and a withdraw agree on: stock changed.
    dropStocked();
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

// ---------------------------------------------------------------------------
// what the market has, for the rest of the app
// ---------------------------------------------------------------------------

/** Shared, so an unloaded, a regionless and a failed market are one reference. */
const NOTHING: ReadonlySet<string> = new Set();

/**
 * Keyed by region, and pointedly NOT memoised for a cook who has none.
 *
 * The region and the shelf hanging off it go stale for different reasons, and
 * keying on it is what covers both. A cook who moves JAKARTA -> BANDUNG stops
 * being offered Jakarta's stock. And one who has no region — the onboarding
 * default is "somewhere else" — gets asked again the moment they pick one,
 * rather than spending the session behind a cached empty shelf: `putPrefs` drops
 * the prefs cache but cannot reach this one, because use-prefs importing this
 * module back is the import cycle this module's own `loadPrefs` call creates.
 */
let stocked: { region: string; ids: Promise<ReadonlySet<string>> } | null = null;

function loadStocked(): Promise<ReadonlySet<string>> {
  // `loadPrefs` is itself cached and dropped by its own writers, so the region
  // read here is always the current one — this is a cache lookup, not a fetch.
  return loadPrefs().then(({ prefs }) => {
    const region = prefs.region;
    // No region, no market — the same answer /market itself gives, rather than
    // another city's shelves. See useMarket.
    if (!region) return NOTHING;
    if (stocked?.region !== region) stocked = { region, ids: fetchStocked(region) };
    return stocked.ids;
  });
}

function fetchStocked(region: string): Promise<ReadonlySet<string>> {
  return apiFetch<{ shops: Shop[] }>(`/api/market?region=${encodeURIComponent(region)}`)
    .then(({ shops }) =>
      // `remainingKg`, not `quantityKg`. browseRegion drops a shop whose whole
      // shelf is spoken for, but a shop with one kilo of kubis left still
      // carries its sold-out pakcoy listing — and sold-out is not buyable.
      shops.flatMap((shop) =>
        shop.listings.filter((row) => row.remainingKg > 0).map((row) => row.ingredient),
      ),
    )
    .then((ids) => new Set(ids))
    .catch((err: unknown) => {
      // Only if it is still OURS. A blip must not be cached for the life of the
      // tab, but nor should a failed JAKARTA drop a good BANDUNG that replaced
      // it while this was in flight.
      if (stocked?.region === region) stocked = null;
      throw err;
    });
}

/**
 * Forget the shelf. Called whenever stock moves — see `reload`.
 *
 * Unlike the ingredient catalog, which only changes when someone re-runs the
 * seed, this goes stale the moment anyone buys anything. The bubbles refetch on
 * their next mount, which a /market -> /chat navigation gives us for free.
 */
function dropStocked(): void {
  stocked = null;
}

/**
 * The ingredients some shop in this cook's region actually has, right now.
 *
 * Cached at module scope, like the ingredient catalog and the prefs — its
 * caller is the shopping list inside CookBubble, which mounts once per Myster
 * message on screen, so an uncached fetch would open a market per bubble.
 *
 * Empty until it lands, and empty if it fails. That asymmetry is the point: it
 * feeds an offer to save someone a trip, so being wrong the quiet way costs one
 * missing button, while being wrong the loud way — claiming a shelf the market
 * never confirmed — sends them across town for nothing.
 */
export function useStockedIngredients(): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(NOTHING);

  useEffect(() => {
    let cancelled = false;
    loadStocked()
      .then((loaded) => {
        if (!cancelled) setIds(loaded);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return ids;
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
