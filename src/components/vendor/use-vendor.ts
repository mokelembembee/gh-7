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

type Loaded<T> = { data: T; error: null } | { data: null; error: string };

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
  const [profile, setProfile] = useState<VendorProfile | null>(null);
  const [role, setRole] = useState<"client" | "tenant" | null>(null);
  const [listings, setListings] = useState<VendorListing[]>([]);
  const [trends, setTrends] = useState<Trends | null>(null);
  const [catalog, setCatalog] = useState<CatalogIngredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setError(null);
    try {
      const me = await apiFetch<{ vendor: VendorProfile | null; role: "client" | "tenant" }>(
        "/api/vendor/me",
      );
      setRole(me.role);
      setProfile(me.vendor);

      // No shop yet: there is no stock to list and no region to have trends in.
      // Asking for either would just 400 — the shop form is the whole screen.
      if (!me.vendor) {
        setListings([]);
        setTrends(null);
        return;
      }

      const [stock, market, items] = await Promise.all([
        apiFetch<{ listings: VendorListing[] }>("/api/vendor/listings"),
        apiFetch<Trends>("/api/vendor/trends"),
        apiFetch<{ ingredients: CatalogIngredient[] }>("/api/cook/ingredients"),
      ]);
      setListings(stock.listings);
      setTrends(market);
      setCatalog(items.ingredients);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your shop.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { profile, role, listings, trends, catalog, loading, error, reload, setError };
}

export type ShopInput = {
  name: string;
  region: string;
  address: string;
  location: [number, number] | null;
  couriers: CourierId[];
};
