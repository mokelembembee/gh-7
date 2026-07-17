import { RouteSwap } from '@/components/route-swap'

// A template rather than part of the layout, and the distinction is the whole
// reason the slide works.
//
// Next re-mounts a template on every navigation where it would keep a layout
// standing. That is exactly what RouteSwap's <ViewTransition> needs: it animates
// its child arriving and leaving, so it has to arrive and leave itself. Held in
// the layout it never does — React sees one long-lived transition whose contents
// merely changed, calls that an *update*, and animates nothing. The only marks
// it left on the page were `vt-update="none"`.
//
// Nothing else re-mounts that wasn't already being thrown away: each route's
// page is its own tree and unmounts on the way out regardless.
export default function Template({ children }: { children: React.ReactNode }) {
  return <RouteSwap>{children}</RouteSwap>
}
