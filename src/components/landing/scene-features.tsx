"use client";

import { ChefHat, Refrigerator, Soup, Users } from "lucide-react";
import { cn } from "@/lib/utils";

// Each card is a feature the backend already has a seam for: groups + the
// 3-group cap and the three invite doors (docs/chat.md), the ingredient catalog
// with FoodKeeper storage life, the Cookpad match index, and Si Mas
// (src/server/moderation.ts). Nothing here is aspirational.
const FEATURES = [
  {
    icon: Users,
    title: "Grup masak",
    body: "Ajak lewat username, link, atau QR. Maksimal 3 grup, biar nggak kemana-mana.",
  },
  {
    icon: Refrigerator,
    title: "Bahan sisa",
    body: "Catat apa yang masih ada di kulkas. Kami yang ingat kapan wortelmu harus segera dimasak.",
  },
  {
    icon: Soup,
    title: "Resep yang cocok",
    body: "Resep diurutkan dari yang paling pas sama isi kulkas — “cocok 5 dari 8 bahan”.",
  },
  {
    icon: ChefHat,
    title: "Si Mas",
    body: "Teman masak yang nyeletuk di grup pas kalian bingung mau masak apa.",
  },
];

export function FeaturesScene({ active }: { active: boolean }) {
  return (
    <div className="h-full overflow-y-auto px-5 pt-1 pb-2">
      <header className="space-y-2">
        <h2 className="text-2xl leading-tight font-semibold tracking-tight text-zinc-900">
          Masak bareng, nggak mubazir.
        </h2>
        <p className="text-sm leading-relaxed text-zinc-500">
          Empat hal yang MasAsk urus buat kamu.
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
