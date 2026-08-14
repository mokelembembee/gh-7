"use client";

import { ChefHat, Refrigerator, Soup, Users } from "lucide-react";
import { cn } from "@/lib/utils";

// Each card is a feature the backend already has a seam for: groups + the
// 3-group cap and the three invite doors (docs/chat.md), the ingredient catalog
// with FoodKeeper storage life, the Cookpad match index, and Myster
// (src/server/moderation.ts). Nothing here is aspirational.
const FEATURES = [
  {
    icon: Users,
    title: "Cook groups",
    body: "Invite by username, link, or QR. Three groups at most, so it stays somewhere you go.",
  },
  {
    icon: Refrigerator,
    title: "What's left over",
    body: "Note what's still in the fridge. We'll be the ones remembering your carrots need cooking.",
  },
  {
    icon: Soup,
    title: "Recipes that fit",
    body: "Ranked by how much of your fridge they already use — “5 of 8 ingredients”.",
  },
  {
    icon: ChefHat,
    title: "Myster",
    body: "A cooking companion who chimes in when nobody can decide what to make.",
  },
];

export function FeaturesScene({ active }: { active: boolean }) {
  return (
    <div className="h-full overflow-y-auto px-5 pt-1 pb-2">
      <header className="space-y-2">
        <h2 className="text-2xl leading-tight font-semibold tracking-tight text-zinc-900">
          Cook together, waste nothing.
        </h2>
        <p className="text-sm leading-relaxed text-zinc-500">
          Four things Mystereat handles for you.
        </p>
      </header>

      <ul className="mt-5 space-y-2.5">
        {FEATURES.map(({ icon: Icon, title, body }, i) => (
          <li
            key={title}
            // `fill-mode-backwards` holds the card at its start frame through the
            // stagger delay; without it every card would flash in at once first.
            // The delay is per-index, so it has to be inline — Tailwind only
            // emits classes it can find as literal strings.
            style={active ? { animationDelay: `${i * 80}ms` } : undefined}
            className={cn(
              "flex gap-3 rounded-2xl border border-zinc-200 bg-white p-3.5",
              active &&
                "animate-in duration-500 fade-in slide-in-from-bottom-3 fill-mode-backwards motion-reduce:animate-none",
            )}
          >
            <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-700">
              <Icon className="size-4" aria-hidden />
            </div>
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-zinc-900">{title}</p>
              <p className="text-xs leading-relaxed text-zinc-500">{body}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
