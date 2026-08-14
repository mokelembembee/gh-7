"use client";

// ---------------------------------------------------------------------------
// Screens, and the travel between them
// ---------------------------------------------------------------------------
// Every full-screen change in the app used to be a cut: a route swap, opening a
// group, stepping through onboarding. On a phone that reads as a flicker rather
// than a move — you cannot tell whether you went somewhere or the page reloaded
// under you. Sliding says which, and says it in the direction you travelled.
//
// The two shapes here are not variations on one thing. The difference is what
// has to be kept alive long enough to leave:
//
//   ScreenSwap    the screens are alternatives — only one exists at a time, so
//                 the outgoing one must be *held* to be slid away. The
//                 onboarding wizard (../prefs/onboarding.tsx).
//   useDeparting  the new screen is a layer over one that never left, so there
//                 is nothing to hold but the layer's own subject. The chat's
//                 conversation over its group list (../chat/chat-app.tsx).
//
// Both are CSS animations (tw-animate-css, the same vocabulary the landing's
// feature cards already use) with JS deciding only when a screen is done.
//
// Route segments are a third shape and are NOT here: their outgoing screen
// cannot be held at all, so they belong to the browser instead (../route-swap.tsx).
//
// The dashboard's tabs are a fourth, also not here, because they are the
// opposite extreme: every screen stays alive at a fixed post on one strip, so
// nothing needs holding OR unmounting — a plain `translate` transition slides
// the strip, on the same 300ms house curve (../chat/chat-app.tsx, GroupsScreen).

import { useEffect, useState, type ReactNode } from "react";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";

/**
 * How long a screen takes to cross, in ms.
 *
 * Kept in step with `duration-300` in the classes below by hand: the movement is
 * CSS but the unmount is a JS timer, and the two have to agree. Undershoot and
 * the leaving screen blinks out mid-slide; overshoot and it lingers, finished
 * and invisible, on top of the screen you actually wanted.
 *
 * `animationend` would be exact and is still the wrong tool: it bubbles, so any
 * animated child — the landing's staggered feature cards, a spinner — would end
 * the screen's transition on its own behalf, hundreds of ms early.
 */
export const SCREEN_MS = 300;

/**
 * A screen's travel, as the edge it moves against.
 *
 * The keyframes are ours (globals.css) rather than tw-animate-css's `animate-in`
 * / `animate-out`, and that is a performance fix, not a preference: those drive
 * `filter` and `opacity` alongside the transform on every slide, and an animated
 * `filter` costs the element a render surface and a full re-raster of its
 * subtree each frame. Ours move `translate` alone, which composites. See the
 * long note in globals.css.
 *
 * `both` (fill mode) on the way out is what keeps a leaving screen gone once it
 * reaches offscreen. Without it the animation ends, the element snaps back to
 * its natural place — dead centre, over the screen you wanted — and sits there
 * until the timer unmounts it.
 *
 * Easing is ONE curve for every travel — Tailwind's `ease-in-out`,
 * cubic-bezier(0.4, 0, 0.2, 1) — with one deliberate exception on the way out.
 * The route slide (globals.css, the ::view-transition rules) restates the same
 * curve by value; change either without the other and two kinds of sideways
 * travel in one app go back to feeling like different apps.
 *
 * An earlier cut keyed the curve on whether a screen travelled alone: a pair
 * glued edge to edge got `ease-out`, on the theory that two screens moving as
 * one object have no fixed reference behind them, so its violently
 * front-loaded start (84% of the distance in the first half) had nothing to be
 * measured against. But the travelling screens are never the whole picture —
 * the wizard slides between a progress bar and its own footer, and on desktop
 * everything travels inside the phone frame's bezel. Against that chrome,
 * `ease-out` reads as what "springloaded" means: first control point on the
 * origin, full speed out of a standstill, then a long decelerating settle.
 * Fired, not pushed. And with the chat's conversation already tuned off that
 * curve, every lurching screen sat next to a gliding one. `ease-in-out`
 * everywhere instead: a gentle start, a sustained middle, a soft landing — a
 * card being slid rather than let go of. What survives of the old rule is its
 * constraint: ScreenSwap's two halves MUST still share one curve, or they
 * drift apart mid-slide and open a gap between them.
 *
 * Leaving `alone` — `ease-in`, the exception. A lone layer departs across a
 * group list that never budges, so the tail of its curve is fully legible
 * against it: any decelerating finish uncovers the list quickly and then drags
 * a ~60px sliver across it for the whole back half of the animation. `ease-in`
 * keeps the house curve's gentle start and then accelerates away; nothing
 * lingers. A pair's exit has no tail to hide — the arriving half covers it —
 * which is why only a screen leaving alone takes the exception, and no arrival
 * ever does.
 */
export const slideIn = (from: "left" | "right") =>
  cn(
    "duration-300 ease-in-out motion-reduce:animate-none",
    from === "left" ? "animate-screen-in-left" : "animate-screen-in-right",
  );

export const slideOut = (to: "left" | "right", { alone = false } = {}) =>
  cn(
    "duration-300 motion-reduce:animate-none",
    alone ? "ease-in" : "ease-in-out",
    to === "left" ? "animate-screen-out-left" : "animate-screen-out-right",
  );

/**
 * Swaps one screen for another by pulling the pair across like a filmstrip: the
 * leaving screen exits the edge opposite the one the arriving screen came from,
 * so the two are always adjacent and never overlap. It is the same gesture the
 * landing's scroll-snap carousel teaches on the way in, which is the argument
 * for it over a cross-fade — this app has already told you sideways means "next".
 *
 * `children` is the screen for `id`. When `id` changes the previous `children`
 * is kept on stage for {@link SCREEN_MS} and slid off; `back` says which way the
 * pair travels, and is read only at the moment of the change.
 *
 * Nothing animates on first mount — arriving somewhere is not travelling.
 */
export function ScreenSwap({
  id,
  back = false,
  className,
  screenClassName,
  children,
}: {
  /** Identity of the screen `children` currently is. A change is a transition. */
  id: string;
  /** Is this a retreat? Reverses the travel. */
  back?: boolean;
  /** On the clipping box. Must give it a size — the screens inside are absolute. */
  className?: string;
  /** On each screen. Where a screen's own scrolling and padding go. */
  screenClassName?: string;
  children: ReactNode;
}) {
  // The screen as it stood one render ago, which on the render that carries a
  // new `id` is still the outgoing one — exactly the thing to keep and slide
  // away. Both of these are React's documented "adjust state during render"
  // pattern: the guard makes each a one-shot, and React re-runs this function
  // alone, discarding its output, before anything is committed or any child is
  // rendered. So it costs one extra call of this body and nothing below it.
  //
  // A ref would be the obvious home for a previous value and is the wrong one
  // here, because this previous value gets *rendered*. Refs are written after
  // commit, which would leave the outgoing screen a render stale — sliding away
  // showing the answer you gave before the one you just gave.
  const [settled, setSettled] = useState<ReactNode>(children);
  if (settled !== children) setSettled(children);

  const [swap, setSwap] = useState<{
    id: string;
    leaving: { id: string; screen: ReactNode } | null;
    back: boolean;
  }>({ id, leaving: null, back: false });

  if (swap.id !== id) {
    setSwap({
      id,
      // Someone who asked for less motion gets the cut they had before, and no
      // second screen mounted to produce it.
      leaving: prefersReducedMotion() ? null : { id: swap.id, screen: settled },
      back,
    });
  }

  useEffect(() => {
    if (!swap.leaving) return;
    const done = setTimeout(() => setSwap((current) => ({ ...current, leaving: null })), SCREEN_MS);
    return () => clearTimeout(done);
  }, [swap.leaving]);

  const leaving = swap.leaving;

  return (
    <div className={cn("relative overflow-hidden", className)}>
      {leaving ? (
        <div
          key={leaving.id}
          // A screen on its way out is scenery. `inert` takes it out of the tab
          // order and the accessibility tree and stops it answering taps, which
          // matters for the ~300ms it is still lying over the page.
          inert
          className={cn(
            "absolute inset-0",
            screenClassName,
            slideOut(swap.back ? "right" : "left"),
          )}
        >
          {leaving.screen}
        </div>
      ) : null}

      <div
        key={id}
        className={cn(
          "absolute inset-0",
          screenClassName,
          leaving && slideIn(swap.back ? "left" : "right"),
        )}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Keeps `value` around for {@link SCREEN_MS} after it goes away, so whatever it
 * describes can be animated out instead of vanishing.
 *
 * For the layer case: by the time a screen is closed the thing it was showing is
 * already null, and a layer with nothing to show cannot slide anywhere. Returns
 * the live value the instant there is one — a screen reopened mid-exit is a new
 * arrival, not a cancelled departure.
 */
export function useDeparting<T>(value: T | undefined): T | undefined {
  const [held, setHeld] = useState(value);

  // Same adjust-during-render pattern as ScreenSwap, and here it also buys the
  // ordering: `held` has to be the live value *before* the live value goes away,
  // and an effect would still be catching up at that point.
  if (value !== undefined && held !== value) setHeld(value);

  useEffect(() => {
    if (value !== undefined) return;
    // Holding a screen that has been told not to move would just be latency: it
    // would sit there, fully drawn, for the length of an animation it is not
    // playing, and only then wink out. Zero rather than a separate branch, so
    // the release stays on one path — and off the effect body, where a
    // synchronous setState would cascade.
    const done = setTimeout(() => setHeld(undefined), prefersReducedMotion() ? 0 : SCREEN_MS);
    return () => clearTimeout(done);
  }, [value]);

  return value ?? held;
}
