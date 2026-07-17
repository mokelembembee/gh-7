"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { Demand } from "@/server/demand";
import type { Offer } from "@/server/offers";

export type { Demand };

/**
 * How often the harvest board refetches, in ms.
 *
 * POLLED, NOT LIVE, and that is a decision rather than a shortcut. `LIVE SELECT`
 * is unavailable over the HTTP /sql endpoint this app's SDK talks (src/server/
 * db.ts), so a live board would mean a second transport, a socket held open per
 * vendor, and a reconnect story — for a number that moves when a stranger
 * decides what to cook. `demand` is an incrementally-maintained view, so a poll
 * is one indexed read of a handful of rows. Nobody watching can tell.
 */
const POLL_MS = 4000;

/**
 * The harvest board: which drops this region has, and what one of them wants.
 *
 * Two fetches with different lifetimes, which is why this is not part of
 * `useVendor`. The offer LIST changes when ops opens a drop — rare, so it loads
 * once per region. The DEMAND changes every time anyone in Jakarta places an
 * order, which is the entire point of the screen, so it polls. Folding both into
 * the shop's reload would either poll the whole shop every four seconds or never
 * move the number.
 *
 * Every setState below lands in a `.then` callback rather than an effect body —
 * the same shape as useVendor next door, and for the same reason: setting state
 * synchronously in an effect is the cascading-render bug that
 * react-hooks/set-state-in-effect exists to catch.
 */
export function useDemand(region: string | null) {
  const [offers, setOffers] = useState<Offer[]>([]);
  const [offer, setOffer] = useState<string | null>(null);
  const [demand, setDemand] = useState<Demand | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Whether the offer list has come back — success or failure, but settled. */
  const [listed, setListed] = useState(false);

  useEffect(() => {
    if (!region) return;
    let cancelled = false;
    apiFetch<{ offers: Offer[] }>(`/api/offers?region=${encodeURIComponent(region)}`)
      .then((next) => {
        if (cancelled) return;
        setOffers(next.offers);
        // Soonest drop, because that is the one being harvested for. The list is
        // already ordered by the API; choosing here keeps that endpoint a plain
        // list rather than one with an opinion.
        setOffer((prev) => prev ?? next.offers[0]?.id ?? null);
        setListed(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load drops.");
        setListed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [region]);

  useEffect(() => {
    if (!offer) return;
    let cancelled = false;

    const load = () =>
      apiFetch<Demand>(`/api/vendor/demand?offer=${encodeURIComponent(offer)}`)
        .then((next) => {
          if (cancelled) return;
          setDemand(next);
          setError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          // A failed poll leaves the last good numbers on screen and says so.
          // Blanking the board every time a market stall's wifi hiccups is worse
          // than four-second-old data.
          setError(err instanceof Error ? err.message : "Could not refresh demand.");
        });

    void load();

    const tick = () => {
      // Nothing to show a backgrounded tab, and a stall's phone is backgrounded
      // most of the day. The visibilitychange listener means coming back is
      // instant rather than up to POLL_MS late.
      if (document.visibilityState === "visible") void load();
    };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [offer]);

  const selectOffer = useCallback((next: string) => {
    // Clearing the board is the point: holding the previous drop's numbers under
    // the new drop's title for one poll is a wrong answer, not a stale one.
    setOffer((prev) => (prev === next ? prev : next));
    setDemand((prev) => (offer === next ? prev : null));
  }, [offer]);

  // Derived rather than stored, which is what keeps the effects above free of a
  // synchronous setLoading. Nothing to load without a region; nothing to wait
  // for once the list is in and empty.
  const loading =
    region !== null && (!listed || (offer !== null && demand === null && error === null));

  return { offers, offer, demand, selectOffer, loading, error };
}
