"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ScreenSwap } from "./screen-transition";

/**
 * How far into the app each segment sits, which is all the swap wants from a
 * route: bigger is deeper, so /login → /chat travels forward and signing out
 * travels back. The numbers are ordinal — only their order is read.
 *
 * The order is the one the app actually walks. The landing hands off to /login
 * (scene-start.tsx); /login sends a brand-new cook to /onboarding, by way of
 * /chat bouncing them there once (chat-app.tsx); /onboarding ends at /chat.
 * /vendor is a *peer* of /chat, not a room beyond it: a tenant's sign-in lands
 * there instead, and nothing in either screen links to the other.
 */
const DEPTH: Record<string, number> = {
  "/": 0,
  "/login": 1,
  "/onboarding": 2,
  "/chat": 3,
  "/vendor": 3,
};

/**
 * /invite/<token> is a front door like /login — it is a link handed to someone
 * from outside, and it trades places with /login while it works out who they
 * are (invite-landing.tsx). Anything unrecognised is treated as the very front,
 * so an unknown route is somewhere you come *back* from, never deeper in.
 */
function depthOf(pathname: string) {
  if (pathname in DEPTH) return DEPTH[pathname];
  return pathname.startsWith("/invite/") ? 1 : 0;
}

/**
 * The app's route segments, slid rather than cut.
 *
 * Lives in the root layout, so `children` is whichever page is mounted and a
 * navigation is the only thing that changes it. Next re-renders the layout's
 * children in place on a client navigation without re-running the layout itself,
 * so this component survives the trip and can hold the outgoing page.
 */
export function RouteSwap({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  // Where we came from, and the answer it produced, both banked in one go.
  //
  // The answer has to be banked, not recomputed: adjusting state during render
  // makes React discard this render and re-run the body, and by then `nav` has
  // caught up — so a `back` derived from it on the way out would read false
  // every single time. The comparison is only true once, on the render that
  // first sees the new path, which is the same render ScreenSwap reads it on.
  const [nav, setNav] = useState({ pathname, back: false });
  if (nav.pathname !== pathname) {
    setNav({ pathname, back: depthOf(pathname) < depthOf(nav.pathname) });
  }

  return (
    <ScreenSwap id={pathname} back={nav.back} className="min-h-0 flex-1">
      {children}
    </ScreenSwap>
  );
}
