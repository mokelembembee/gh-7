"use client";

// ---------------------------------------------------------------------------
// Screens, and the travel between them
// ---------------------------------------------------------------------------
// Every full-screen change in the app used to be a cut: a route swap, opening a
// group, stepping through onboarding. On a phone that reads as a flicker rather
// than a move — you cannot tell whether you went somewhere or the page reloaded
// under you. Sliding says which, and says it in the direction you travelled.
//
// The two shapes here are not variations on one thing, and the difference is
// about what has to stay alive:
//
//   ScreenSwap    the screens are alternatives; only one exists at a time, so
//                 the old one must be *held* to be slid away. Routes, wizards.
//   useDeparting  the new screen is a layer over one that never left, so
//                 there's nothing to hold but the layer's own subject.
//
// Both are CSS animations (tw-animate-css, same vocabulary the landing's
// feature cards already use) with JS only deciding when a screen is done.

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
 * `[100%]` rather than the `-100` percentage shorthand: that shorthand is also a
 * valid match for the utilities' `--value(integer)` spacing branch, and which
 * one wins is a question about declaration order inside tw-animate-css. A
 * bracketed percentage only matches the one branch.
 *
 * `fill-mode-forwards` on the way out is what keeps a leaving screen gone once
 * it arrives offscreen. Without it the animation ends, the element snaps back to
 * its natural place — dead centre, over the new screen — and sits there until
 * the timer catches up.
 */
export const slideIn = (from: "left" | "right") =>
  cn(
    "animate-in duration-300 ease-out motion-reduce:animate-none",
    from === "left" ? "slide-in-from-left-[100%]" : "slide-in-from-right-[100%]",
  );

export const slideOut = (to: "left" | "right") =>
  cn(
    "animate-out fill-mode-forwards duration-300 ease-out motion-reduce:animate-none",
    to === "left" ? "slide-out-to-left-[100%]" : "slide-out-to-right-[100%]",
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
    const done = setTimeout(
      () => setSwap((current) => ({ ...current, leaving: null })),
      SCREEN_MS,
    );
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
          className={cn("absolute inset-0", screenClassName, slideOut(swap.back ? "right" : "left"))}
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
