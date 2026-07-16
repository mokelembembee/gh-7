"use client";

import { useEffect, useState } from "react";
import { ChefHat, Send, Soup } from "lucide-react";
import { cn } from "@/lib/utils";

type Speaker = "rina" | "you" | "mas";

type Line = {
  id: string;
  from: Speaker;
  text: string;
  /** ms after the thread starts that the bubble lands. */
  at: number;
  /** ms the "…" shows up, for a reply worth waiting a beat for. */
  typingFrom?: number;
  recipe?: { title: string; meta: string };
};

// Three beats: the problem, the pile-on, the payoff. The recipe is a real row
// from db/data/recipes.json, and "cocok 5 dari 8 bahan" is the phrasing
// docs/data.md picks out — the mock promises what the index can actually back.
const SCRIPT: Line[] = [
  { id: "rina", from: "rina", text: "Kulkas gue tinggal wortel sama kol 😅", at: 500 },
  { id: "you", from: "you", text: "Sawi gue sisa 2 hari lagi", at: 1500 },
  {
    id: "mas",
    from: "mas",
    text: "Cukup, kok. Coba ini:",
    at: 3400,
    typingFrom: 2300,
    recipe: { title: "Orak Arik Buncis Wortel", meta: "3 porsi · cocok 5 dari 8 bahan" },
  },
];

const PEOPLE: Record<Speaker, { name: string; initials: string; avatar: string }> = {
  rina: { name: "Rina", initials: "R", avatar: "bg-rose-100 text-rose-700" },
  you: { name: "Kamu", initials: "K", avatar: "bg-zinc-200 text-zinc-700" },
  mas: { name: "Si Mas", initials: "M", avatar: "bg-amber-500 text-white" },
};

export function ChatScene({ active }: { active: boolean }) {
  return (
    <div className="flex h-full flex-col gap-5 px-5 pt-1">
      <header className="space-y-2">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight text-zinc-900">
          Hari ini masak apa, Mas?
        </h1>
        <p className="text-sm leading-relaxed text-zinc-500">
          Kulkas tinggal sisa-sisa? Kumpulin bareng teman sekontrakan — Si Mas yang carikan
          resepnya.
        </p>
      </header>

      {/* Swiping back replays the conversation, because a chat that has already
          happened doesn't make the pitch. Re-keying remounts the thread with
          empty state, which is React's own answer to "start this over when a
          prop changes" — and keeps the reset out of an effect. */}
      <Thread key={active ? "playing" : "idle"} playing={active} />
    </div>
  );
}

function Thread({ playing }: { playing: boolean }) {
  const [shown, setShown] = useState<string[]>([]);
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const line of SCRIPT) {
      if (line.typingFrom !== undefined) {
        timers.push(setTimeout(() => setTyping(true), line.typingFrom));
      }
      timers.push(
        setTimeout(() => {
          setTyping(false);
          setShown((ids) => [...ids, line.id]);
        }, line.at),
      );
    }
    return () => timers.forEach(clearTimeout);
  }, [playing]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      <div className="flex items-center gap-2.5 border-b border-zinc-200 px-3 py-2.5">
        <div className="grid size-8 shrink-0 place-items-center rounded-full bg-zinc-900 text-[11px] font-semibold text-white">
          MB
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-zinc-900">masak-bareng</p>
          <p className="truncate text-xs text-zinc-500">3 anggota</p>
        </div>
      </div>

      {/* `justify-end` stacks the thread off the bottom, so each bubble pushes
          the one above it up the way a real thread does. */}
      <div className="flex min-h-0 flex-1 flex-col justify-end gap-2.5 overflow-hidden p-3">
        {SCRIPT.filter((line) => shown.includes(line.id)).map((line) => (
          <Bubble key={line.id} line={line} />
        ))}
        {typing ? <Typing /> : null}
      </div>

      {/* Decoration, not a composer — divs rather than a real input so there is
          nothing here to focus or submit. */}
      <div aria-hidden className="flex items-center gap-2 border-t border-zinc-200 p-2.5">
        <div className="flex-1 rounded-full bg-zinc-100 px-3 py-2 text-xs text-zinc-400">
          Tulis pesan…
        </div>
        <div className="grid size-8 shrink-0 place-items-center rounded-full bg-amber-500 text-white">
          <Send className="size-4" />
        </div>
      </div>
    </div>
  );
}

function Avatar({ from }: { from: Speaker }) {
  const person = PEOPLE[from];
  return (
    <div
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-semibold",
        person.avatar,
      )}
    >
      {from === "mas" ? <ChefHat className="size-3.5" aria-hidden /> : person.initials}
    </div>
  );
}

function Bubble({ line }: { line: Line }) {
  const mine = line.from === "you";
  const person = PEOPLE[line.from];

  return (
    <div
      className={cn(
        // The bubbles still arrive on their timers under `prefers-reduced-motion`
        // — it is the travel that goes, not the conversation.
        "flex animate-in items-end gap-2 duration-300 fade-in slide-in-from-bottom-2 motion-reduce:animate-none",
        mine && "flex-row-reverse",
      )}
    >
      {mine ? null : <Avatar from={line.from} />}
      <div className="min-w-0 max-w-[80%] space-y-1">
        {mine ? null : (
          <p className="px-1 text-[11px] font-medium text-zinc-500">{person.name}</p>
        )}
        <div
          className={cn(
            "rounded-2xl px-3 py-2 text-[13px] leading-snug",
            mine
              ? "rounded-br-sm bg-zinc-900 text-white"
              : line.from === "mas"
                ? "rounded-bl-sm border border-amber-200 bg-amber-50 text-amber-950"
                : "rounded-bl-sm border border-zinc-200 bg-white text-zinc-800",
          )}
        >
          {line.text}
          {line.recipe ? (
            <div className="mt-2 flex items-center gap-2.5 rounded-xl border border-amber-200/70 bg-white p-2">
              <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-700">
                <Soup className="size-4" aria-hidden />
              </div>
              <div className="min-w-0">
                <p className="truncate text-[12px] font-semibold text-zinc-900">
                  {line.recipe.title}
                </p>
                <p className="truncate text-[11px] text-zinc-500">{line.recipe.meta}</p>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Typing() {
  return (
    <div className="flex animate-in items-end gap-2 duration-200 fade-in motion-reduce:animate-none">
      <Avatar from="mas" />
      <div className="flex items-center gap-1 rounded-2xl rounded-bl-sm border border-amber-200 bg-amber-50 px-3 py-3">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            style={{ animationDelay: `${delay}ms` }}
            className="size-1.5 animate-bounce rounded-full bg-amber-600/70 [animation-duration:0.9s] motion-reduce:animate-none"
          />
        ))}
      </div>
    </div>
  );
}
