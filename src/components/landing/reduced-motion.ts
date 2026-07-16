// Read at call time rather than cached in a hook: the landing only asks right
// before it animates, and the preference can flip mid-session. The `window`
// guard is for the module being pulled into a server render — the callers are
// all in effects and event handlers, which never run there.
export function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
