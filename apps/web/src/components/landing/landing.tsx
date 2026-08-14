"use client";

import { useCallback, useRef, useState, type ComponentType } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";
import { ChatScene } from "./scene-chat";
import { FeaturesScene } from "./scene-features";
import { StartScene } from "./scene-start";

// `active` drives each scene's entrance; StartScene has no entrance and so
// declares no props, which still satisfies the signature.
const SCENES: { id: string; label: string; Scene: ComponentType<{ active: boolean }> }[] = [
  { id: "chat", label: "Group chat", Scene: ChatScene },
  { id: "features", label: "Features", Scene: FeaturesScene },
  { id: "start", label: "Start", Scene: StartScene },
];

const navButton =
  "grid size-9 place-items-center rounded-full transition disabled:pointer-events-none disabled:opacity-30";

// Paging is CSS scroll-snap rather than a carousel library or a transformed
// track: a swipe on a phone is then the browser's own, with its momentum and
// rubber-banding intact, and the dots are the only thing left to wire up.
export function Landing() {
  const trackRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const last = SCENES.length - 1;

  // Clamped here rather than at each call site, so stepping off either end is a
  // no-op for the arrows, the dots and the arrow keys alike.
  const goTo = useCallback((to: number) => {
    const track = trackRef.current;
    if (!track) return;
    const target = Math.min(Math.max(to, 0), SCENES.length - 1);
    track.scrollTo({
      left: target * track.clientWidth,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, []);

  // The snap point the track settled on *is* the active scene, so read it back
  // out of scroll position instead of keeping a second copy — a swipe and a dot
  // press can't then disagree about where we are.
  const syncIndex = () => {
    const track = trackRef.current;
    if (!track?.clientWidth) return;
    const settled = Math.round(track.scrollLeft / track.clientWidth);
    setIndex((current) => (current === settled ? current : settled));
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-gradient-to-b from-amber-50 to-white">
      <header className="flex shrink-0 items-center justify-between px-5 py-3">
        <p className="text-sm font-semibold tracking-tight text-zinc-900">
          Myster<span className="text-amber-600">eat</span>
        </p>
        <button
          type="button"
          onClick={() => goTo(last)}
          className={cn(
            "rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 transition hover:text-zinc-900",
            // `invisible` rather than unmounted: the wordmark would otherwise
            // shift when the row loses its only other item.
            index === last && "invisible",
          )}
        >
          Skip
        </button>
      </header>

      <div
        ref={trackRef}
        onScroll={syncIndex}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") goTo(index + 1);
          if (event.key === "ArrowLeft") goTo(index - 1);
        }}
        tabIndex={0}
        aria-roledescription="carousel"
        aria-label="Introducing Mystereat"
        className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden outline-none [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {SCENES.map(({ id, label, Scene }, i) => (
          <section
            key={id}
            // Off-screen scenes leave the tab order entirely: tabbing into one
            // would make the browser scroll it into view and tear the track off
            // its snap point. It also keeps screen readers on the scene in view.
            inert={i !== index}
            aria-label={`${i + 1} of ${SCENES.length}: ${label}`}
            className="w-full shrink-0 snap-center"
          >
            <Scene active={i === index} />
          </section>
        ))}
      </div>

      {/* Three columns rather than `justify-between`: it keeps the dots centred
          on the phone regardless of what the arrows either side are doing. */}
      <footer className="grid shrink-0 grid-cols-[auto_1fr_auto] items-center px-5 py-4">
        <button
          type="button"
          onClick={() => goTo(index - 1)}
          // Dimmed in place at the ends rather than hidden: an arrow that
          // vanishes reads as a bug, and the row would shift under the thumb.
          disabled={index === 0}
          aria-label="Back"
          className={cn(
            navButton,
            "border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50",
          )}
        >
          <ArrowLeft className="size-4" aria-hidden />
        </button>

        <div className="flex items-center justify-center gap-1.5">
          {SCENES.map((scene, i) => (
            <button
              key={scene.id}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`Go to ${scene.label}`}
              aria-current={i === index}
              className={cn(
                "h-1.5 rounded-full transition-all",
                i === index ? "w-5 bg-amber-500" : "w-1.5 bg-zinc-300 hover:bg-zinc-400",
              )}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => goTo(index + 1)}
          disabled={index === last}
          aria-label="Next"
          className={cn(navButton, "bg-zinc-900 text-white hover:bg-zinc-700")}
        >
          <ArrowRight className="size-4" aria-hidden />
        </button>
      </footer>
    </div>
  );
}
