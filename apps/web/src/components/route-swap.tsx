import type { ReactNode } from "react";

/**
 * Route transitions were driven by React's experimental <ViewTransition> plus
 * Next's `transitionTypes` on navigations. In the Vite/TanStack Router SPA that
 * machinery is retired for now (plain navigations); this stays as a passthrough
 * so every caller that imports NAV_FORWARD/NAV_BACK/RouteSwap keeps compiling.
 * View transitions can be layered back on TanStack Router's `viewTransition`
 * option later.
 */
export const NAV_FORWARD = undefined;
export const NAV_BACK = undefined;

export function RouteSwap({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
