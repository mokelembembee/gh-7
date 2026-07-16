"use client";

import { useCallback, useEffect, useState } from "react";
import type { CourierId } from "@/lib/expedition";
import type { Trends } from "@/lib/trends";
import { apiFetch } from "@/lib/api";
import type { VendorListing, VendorProfile } from "@/server/vendor";

export type { VendorListing, VendorProfile };

/** The catalog behind the "add stock" picker — shared with the cook's fridge. */
export type CatalogIngredient = {
  id: string;
  name: string;
  category: string;
  categoryLabel: string;
};

type VendorState = {
  role: "client" | "tenant";
  /** Server config, not a role check — see /api/vendor/me. */
  canOpenShop: boolean;
  profile: VendorProfile | null;
  listings: VendorListing[];
  trends: Trends | null;
  catalog: CatalogIngredient[];
};

type MeResponse = { vendor: VendorProfile | null; role: "client" | "tenant"; canOpenShop: boolean };

/**
 * Everything the shop screen needs, in one round.
 *
 * Fetching is split from applying so the mount effect can put its setState in a
 * `.then` callback rather than call a setter synchronously in its body — the
 * cascading-render shape that react-hooks/set-state-in-effect exists to catch,
 * and the same idiom as useUnlockedRecipes next door. It also means the two
 * callers share one definition of what "load the shop" means.
 */
async function fetchVendorState(): Promise<VendorState> {
  const me = await apiFetch<MeResponse>("/api/vendor/me");
  const base = { role: me.role, canOpenShop: me.canOpenShop };

  // No shop yet: there is no stock to list and no region to have trends in.
  // Asking for either would just 400 — the shop form is the whole screen.
  if (!me.vendor) {
    return { ...base, profile: null, listings: [], trends: null, catalog: [] };
  }

  const [stock, market, items] = await Promise.all([
    apiFetch<{ listings: VendorListing[] }>("/api/vendor/listings"),
    apiFetch<Trends>("/api/vendor/trends"),
    apiFetch<{ ingredients: CatalogIngredient[] }>("/api/cook/ingredients"),
  ]);

  return {
    ...base,
    profile: me.vendor,
    listings: stock.listings,
    trends: market,
    catalog: items.ingredients,
  };
}

/**
 * The shop, its stock, and the market — loaded together and refetched together.
 *
 * One `reload` rather than per-panel fetching, because these three are not
 * independent: pricing a listing changes the region's surplus, which changes
 * trends, which changes whether this shop is being undercut. Refreshing only the
 * panel you touched is how a vendor drops their price and watches the trends tab
 * insist they are still the expensive one.
 */
export function useVendor() {
  const [state, setState] = useState<VendorState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((next: VendorState) => {
    setState(next);
    // A load that succeeds clears the last failure; one that throws replaces it.
    setError(null);
    setLoading(false);
  }, []);

  const fail = useCallback((err: unknown) => {
    setError(err instanceof Error ? err.message : "Could not load your shop.");
    setLoading(false);
  }, []);

  useEffect(() => {
    // Guarded because the shop screen is reachable from a tab the user can
    // leave mid-flight, and React runs this twice in development.
    let cancelled = false;
    fetchVendorState()
      .then((next) => {
        if (!cancelled) apply(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) fail(err);
      });
    return () => {
      cancelled = true;
    };
  }, [apply, fail]);

  // Called from event handlers (a save, a pause), never from an effect — so a
  // plain await is fine here.
  const reload = useCallback(async () => {
    try {
      apply(await fetchVendorState());
    } catch (err) {
      fail(err);
    }
  }, [apply, fail]);

  return {
    profile: state?.profile ?? null,
    role: state?.role ?? null,
    // Defaults false so a not-yet-loaded state never briefly renders the shop
    // form to someone who may not have one.
    canOpenShop: state?.canOpenShop ?? false,
    listings: state?.listings ?? [],
    trends: state?.trends ?? null,
    catalog: state?.catalog ?? [],
    loading,
    error,
    reload,
    setError,
  };
}

export type ShopInput = {
  name: string;
  region: string;
  address: string;
  location: [number, number] | null;
  couriers: CourierId[];
};
