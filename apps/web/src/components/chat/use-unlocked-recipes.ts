"use client";

import { useEffect, useState } from "react";
import { apiFetch, postJson } from "@/lib/api";
import type { RecipeSet, UnlockedRecipe } from "@gh7/core/cook";

// ---------------------------------------------------------------------------
// The shelf, client side
// ---------------------------------------------------------------------------
// Reading it, and earning it. Both halves are here because they are two ends of
// one idea, and the second only makes sense next to the first.

/**
 * The shelf: what this user has unlocked, and the sets it's counted against.
 * `unlocked` is `null` while it's in flight.
 *
 * Deliberately uncached, unlike the ingredient catalog next door: that is 84
 * rows of reference data identical for every user, whereas this is yours and it
 * changes the moment you finish a cook. The recipes panel is not `keepMounted`
 * (see chat-app.tsx), so this refetches every time the tab is opened — which is
 * the cheap way to be right, since the trophy you just won is the whole reason
 * you tapped Recipes.
 *
 * The sets ride along in the same response. They are reference data and the
 * server caches them, so the extra cost here is bytes rather than a round trip
 * — and they arrive together because a set with nothing counted against it is
 * only half of what the panel draws.
 */
export function useUnlockedRecipes(): {
  unlocked: UnlockedRecipe[] | null;
  sets: RecipeSet[];
  failed: boolean;
} {
  const [unlocked, setUnlocked] = useState<UnlockedRecipe[] | null>(null);
  const [sets, setSets] = useState<RecipeSet[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ unlocked: UnlockedRecipe[]; sets: RecipeSet[] }>("/api/cook/unlocked")
      .then((data) => {
        if (cancelled) return;
        setUnlocked(data.unlocked);
        // `?? []` rather than trusting the field: a shelf whose sets failed to
        // arrive should fall back to the flat grid, not throw away the dishes.
        setSets(data.sets ?? []);
      })
      // Unlike the catalog, this cannot be swallowed: there is no fallback to
      // degrade to, and a shelf that never resolves would sit on "Loading…"
      // forever and read as "you have nothing".
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { unlocked, sets, failed };
}

/**
 * Claim the dish this room just revealed, for me.
 *
 * This is the whole client half of unlocking, and it is a fire-and-forget on
 * purpose. The server is the gate (claimUnlock, src/server/cook.ts) and it is
 * idempotent, so the honest thing this can do is say "I saw it" and stop
 * caring: React will run this twice in development, a reconnecting socket can
 * bring the reveal round again, and every other member is posting the same
 * claim for themselves at the same moment. All of that has to collapse to one
 * trophy, and it does — in the database, where `unlocked_user_recipe` (UNIQUE)
 * can actually enforce it, rather than out here in a ref nobody can trust.
 *
 * Errors are swallowed for the same reason: the reveal is the payoff of the
 * whole game, and a shelf write failing must not put an error where the dish
 * should be. The claim will go again the next time this bubble is live.
 */
export function useClaimUnlock(channelId: string | undefined, live: boolean): void {
  useEffect(() => {
    if (!live || !channelId) return;
    postJson(`/api/groups/${channelId}/cook/unlock`).catch(() => {});
  }, [channelId, live]);
}
