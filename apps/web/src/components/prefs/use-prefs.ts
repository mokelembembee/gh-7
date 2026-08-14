"use client";

// ---------------------------------------------------------------------------
// The cook's preferences, client side
// ---------------------------------------------------------------------------
// Shared by the two screens that touch them, which want opposite things and are
// both right:
//
//   • onboarding (./onboarding.tsx) writes the standing profile, once.
//   • the cook picker (../chat/ingredient-picker.tsx) only READS it, as the
//     pre-fill for tonight's answer, and writes to the session instead. A
//     reconfirm that saved through to the profile would make "vegan just for
//     tonight" inexpressible, and would rewrite your account every time you
//     helped a friend cook — see MemberConstraints in src/lib/cook.ts.
//
// So there is deliberately no "save my prefs" the picker could reach for by
// accident: `putPrefs` is the profile, and the picker does not call it.
import { useEffect, useState } from "react";
import { apiFetch, postJson } from "@/lib/api";
import { DEFAULT_PREFS, type Diet, type Prefs } from "@gh7/core/search";
import type { MemberConstraints } from "@gh7/core/cook";

export type CatalogTool = {
  id: string;
  name: string;
  description: string;
  whyRequired: string;
};

export type PrefsPayload = {
  prefs: Prefs;
  /**
   * Whether we've ever ASKED — not whether they set anything. The two are
   * different facts and only `prefs.onboarded_at` can tell them apart, because
   * every default is the permissive end: a cook who finished onboarding and
   * genuinely eats anything looks exactly like one who was never asked. See
   * db/schema.surql.
   */
  onboarded: boolean;
};

/** The GET, which carries the tool catalog as `prefs.tools`'s vocabulary. */
export type PrefsBundle = PrefsPayload & { tools: CatalogTool[] };

// ---------------------------------------------------------------------------
// the cache
// ---------------------------------------------------------------------------
// Fetched once per page load and shared, the same way useIngredientCatalog does
// it — and for a sharper reason than saving a request: CookBubble mounts once
// per bubble in the timeline, so an uncached fetch here would mean a round trip
// per Myster message on screen.
//
// Unlike the ingredient catalog this data CAN change under us, so every writer
// below drops it. That is not hypothetical: onboarding finishes with a client
// navigation to /chat, which keeps this module alive — without the invalidate,
// the picker would spend the rest of the session pre-filling from the prefs the
// user had *before* they filled them in.

let pending: Promise<PrefsBundle> | null = null;

/**
 * Exported for the one caller outside this module that needs the *cache* rather
 * than a hook: `useStockedIngredients` (../market/use-market.ts) asks the market
 * which region to open, and it asks from inside the chat timeline, where a
 * second uncached GET would be one per Myster message.
 */
export function loadPrefs(): Promise<PrefsBundle> {
  // A failed load must not be cached, or one blip poisons the tab.
  pending ??= apiFetch<PrefsBundle>("/api/me/prefs").catch((err: unknown) => {
    pending = null;
    throw err;
  });
  return pending;
}

function invalidate(): void {
  pending = null;
}

/** The full profile plus the tool catalog. For the form that edits them. */
export function usePrefs(): { data: PrefsBundle | null; error: string | null } {
  const [data, setData] = useState<PrefsBundle | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPrefs()
      .then((loaded) => {
        if (!cancelled) setData(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Couldn't load that.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { data, error };
}

/**
 * Just the two fields a cook restates per meal, for pre-filling the reconfirm.
 *
 * NULL UNTIL IT LANDS, and callers must not open the picker without it. The
 * picker seeds React state from this once, on mount, so a default standing in
 * for "not loaded yet" would not be corrected when the real answer arrived — it
 * would sit there saying "tonight you're bebas" to a vegan, who would then send
 * exactly that. A pre-fill that is silently wrong is worse than no pre-fill: it
 * is a claim about someone's diet, made on their behalf, that they have every
 * reason to read past because it is usually right.
 *
 * The window is small (this resolves while the timeline renders, and the picker
 * needs a click) and that is the point — a race this rare is one nobody would
 * ever reproduce, which is why it has to be unrepresentable rather than
 * unlikely.
 *
 * A failed load resolves to DEFAULT_PREFS rather than staying null: the picker
 * would otherwise never open and the group could not cook. That is the one case
 * where the permissive answer shows, and it shows *to the person it is about*,
 * on screen, above a button they have to press.
 */
export function useMyConstraints(): MemberConstraints | null {
  const [constraints, setConstraints] = useState<MemberConstraints | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPrefs()
      .then(({ prefs }) => {
        if (!cancelled) setConstraints({ diet: prefs.diet, avoid: prefs.avoid });
      })
      .catch(() => {
        if (!cancelled) setConstraints({ diet: DEFAULT_PREFS.diet, avoid: DEFAULT_PREFS.avoid });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return constraints;
}

/** Whether we've asked this cook yet. Null while we don't know. */
export function useOnboarded(): boolean | null {
  const [onboarded, setOnboarded] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPrefs()
      .then((loaded) => {
        if (!cancelled) setOnboarded(loaded.onboarded);
      })
      // Swallowed: a blip loading preferences must not be the thing that stops
      // someone reaching their groups. They stay un-onboarded and get asked on
      // the next load, which is the cheapest possible way to be wrong here.
      .catch(() => {
        if (!cancelled) setOnboarded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return onboarded;
}

// ---------------------------------------------------------------------------
// writes
// ---------------------------------------------------------------------------

/** Replace the standing profile. Every field, every time — the API is a PUT. */
export async function putPrefs(prefs: Prefs): Promise<PrefsPayload> {
  const saved = await apiFetch<PrefsPayload>("/api/me/prefs", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      skillLevel: prefs.skillLevel,
      diet: prefs.diet,
      region: prefs.region ?? null,
      avoid: prefs.avoid,
      tools: prefs.tools,
    }),
  });
  invalidate();
  return saved;
}

/** "Ask me later" — records that we asked, and nothing about food. */
export async function skipOnboarding(): Promise<PrefsPayload> {
  const saved = await postJson<PrefsPayload>("/api/me/prefs/skip");
  invalidate();
  return saved;
}

// ---------------------------------------------------------------------------
// labels
// ---------------------------------------------------------------------------

/**
 * The diets, for humans. Ordered permissive -> strict, which is how the
 * question reads rather than a fact anything uses: `strictestDiet`
 * (src/lib/search.ts) derives its own ordering from DIET_ALLOWS and would not
 * notice if this list were shuffled.
 */
// `value` is the stored `user.prefs.diet` and the key into DIET_ALLOWS
// (src/lib/search.ts), so it stays Indonesian — it is data, and every account
// that has answered already holds one of these strings. Only `label` is read.
export const DIET_OPTIONS: Array<{ value: Diet; label: string; hint: string }> = [
  { value: "bebas", label: "Anything", hint: "I'll eat anything" },
  { value: "pescatarian", label: "Pescatarian", hint: "Fish and seafood, no meat" },
  { value: "vegetarian", label: "Vegetarian", hint: "No meat or fish; eggs and dairy fine" },
  { value: "vegan", label: "Vegan", hint: "Nothing from an animal at all" },
];

/**
 * 1..5, the same scale as `skill.difficulty_label` in the seeded data.
 *
 * The scale is "how likely is a first-timer to get an acceptable result
 * unaided" (db/schema.surql), so these describe the cook, not the dish.
 *
 * `value` is the number that gets stored and compared against `recipe.difficulty`
 * — the labels are read by nobody but the person picking one, so they say it in
 * English. The dishes named in the hints keep their own names: rendang is called
 * rendang in any language, and a hint that renamed it would stop being a hint.
 */
export const SKILL_OPTIONS: Array<{ value: number; label: string; hint: string }> = [
  { value: 1, label: "Beginner", hint: "Boiling, fried eggs, instant noodles" },
  { value: 2, label: "Basic", hint: "Stir-fries, grinding a simple spice paste" },
  { value: 3, label: "Intermediate", hint: "Coconut milk, ungkep, layered frying" },
  { value: 4, label: "Skilled", hint: "Spice paste from scratch, roasting, pressure cooking" },
  { value: 5, label: "Expert", hint: "Rendang, dendeng — anything at all" },
];

/**
 * The markets that exist, as the vendor shop form offers them.
 *
 * Hardcoded for the same reason it is there: regions are operational strings,
 * not an enum the schema asserts (it checks shape only), so a third market
 * needs no migration — just this list. "Somewhere else" is a real answer and
 * the default: a cook with no region ranks on their own kitchen rather than on
 * another city's glut.
 */
export const REGION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "JAKARTA", label: "Jakarta" },
  { value: "BANDUNG", label: "Bandung" },
];
