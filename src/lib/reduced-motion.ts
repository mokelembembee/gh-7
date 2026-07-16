// Read at call time rather than cached in a hook: callers only ask right before
// they animate, and the preference can flip mid-session. The `window` guard is
// for the module being pulled into a server render — the callers are all in
// effects, event handlers, and the render of client-only components, none of
// which run there. Answering `false` on the server is the safe way round: it
// means the first paint is the un-animated one either way, since nothing here
// animates on mount.
export function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
