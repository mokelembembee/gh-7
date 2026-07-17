"use client";

import { ViewTransition, type ReactNode } from "react";

/**
 * The app's route segments, slid rather than cut.
 *
 * Unlike the other two screen transitions (./screen-transition.tsx), this one
 * cannot be done in React alone, and the reason is worth writing down
 * because the obvious attempt looks like it works: hold the previous `children`
 * and slide it away. But a layout's `children` is not the outgoing page. It is a
 * router-driven node that renders whatever route is *current*, so a held copy of
 * it renders the incoming page a second time — two identical screens sliding
 * past each other. The old page's tree is already gone by the time we know we
 * left it. Only the browser still has it, as the snapshot the View Transitions
 * API takes, which is what this hands the job to.
 *
 * Direction is not inferred here. It is declared by whoever navigates, as a
 * `transitionTypes` on the Link or the router call, because only the caller
 * knows whether a move is progress or retreat — and the ones that are neither
 * say nothing at all. `default: "none"` is what makes that silence work: an
 * untagged navigation does not animate, which is exactly right for the app's
 * several *corrections* (a stale session bouncing to /login, a new cook bounced
 * to /onboarding, a first paint). Those are not travel. They should not look
 * like it, and now they don't have to opt out of anything to avoid it.
 */
export const NAV_FORWARD = ["nav-forward"];
export const NAV_BACK = ["nav-back"];

const DIRECTIONS = {
  "nav-forward": "nav-forward",
  "nav-back": "nav-back",
  default: "none",
} as const;

export function RouteSwap({ children }: { children: ReactNode }) {
  return (
    // No wrapper element: ViewTransition names the DOM node its child already
    // renders, so `main`'s flex contract and every page's `h-full` are untouched.
    <ViewTransition enter={DIRECTIONS} exit={DIRECTIONS} default="none">
      {children}
    </ViewTransition>
  );
}
