"use client";

import Image from "next/image";
import { ExternalLink, UtensilsCrossed } from "lucide-react";
import type { UnlockedRecipe } from "@/lib/cook";
import { useUnlockedRecipes } from "./use-unlocked-recipes";

// ---------------------------------------------------------------------------
// The shelf — every dish this user cooked their way to
// ---------------------------------------------------------------------------
// The back half of the game. While a room cooks, the dish is withheld on
// purpose (src/lib/cook.ts): no name, no photo, no method. So the shelf isn't a
// list of recipes, it's a list of *answers* — and the card gives back exactly
// what was withheld, in that order. The photo they never saw, the name they had
// to guess, and the way it was meant to go.
//
// A grid rather than the group list's cards: groups cap at three and are a
// place you go, while this only ever grows and is a thing you look at. Two
// columns of photographs is what a collection wants to look like.
export function RecipeShelf() {
  const { unlocked, failed } = useUnlockedRecipes();

  // Three branches, matching GroupCardList next door — and the order matters:
  // an unreachable shelf must never be drawn as an empty one, or the app tells
  // you it lost the dishes you cooked.
  if (failed) {
    return (
      <p className="p-6 text-center text-sm text-destructive">
        Couldn&rsquo;t load your recipes. Reopen the app to retry.
      </p>
    );
  }
  if (!unlocked) {
    return <p className="p-6 text-center text-sm text-muted-foreground">Loading recipes...</p>;
  }
  if (unlocked.length === 0) return <EmptyShelf />;

  return (
    <ul className="grid grid-cols-2 gap-2.5">
      {unlocked.map((entry) => (
        // Keyed on the pair: two groups can cook their way to the same dish,
        // and one group can cook it twice.
        <li key={`${entry.recipe.id}:${entry.unlockedAt}`}>
          <RecipeTile entry={entry} />
        </li>
      ))}
    </ul>
  );
}

function RecipeTile({ entry }: { entry: UnlockedRecipe }) {
  const { recipe, groupName, unlockedAt } = entry;
  const on = unlockedOn(new Date(unlockedAt));

  const tile = (
    <>
      <div className="relative aspect-square overflow-hidden rounded-xl border border-border bg-muted">
        {recipe.image ? (
          <Image
            src={recipe.image}
            alt=""
            fill
            sizes="(width < 40rem) 50vw, 180px"
            className="object-cover"
            // Cookpad serves these pre-cropped; no round trip through our
            // optimizer for a thumbnail (same call as the reveal bubble).
            unoptimized
            referrerPolicy="no-referrer"
          />
        ) : (
          <div className="grid h-full place-items-center">
            <UtensilsCrossed aria-hidden className="size-6 text-muted-foreground/40" />
          </div>
        )}

        {/* The scrim is doing real work, not decoration: these photos are
            user-uploaded and arrive at every exposure, so white-on-image is
            only legible with something under it. */}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-2 pt-8">
          <p className="line-clamp-2 text-[11px] leading-snug font-medium text-white">
            {recipe.title}
          </p>
        </div>

        {recipe.url ? (
          <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-black/45 text-white">
            <ExternalLink aria-hidden className="size-2.5" />
          </span>
        ) : null}
      </div>

      <p className="truncate px-0.5 pt-1.5 text-[11px] text-muted-foreground">
        {groupName} · {on}
      </p>
    </>
  );

  // We index recipes; we never stored the method (docs/data.md). `url` is the
  // only place the real thing lives, so it is the whole point of the card —
  // and an app-authored recipe with no `url` still deserves its trophy.
  if (!recipe.url) return <div>{tile}</div>;

  return (
    <a
      href={recipe.url}
      target="_blank"
      rel="noreferrer"
      aria-label={`${recipe.title} — cooked with ${groupName} on ${on}. Opens the full recipe.`}
      className="block rounded-xl transition-opacity hover:opacity-90 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {tile}
    </a>
  );
}

function EmptyShelf() {
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Nothing unlocked yet</p>
        <p className="text-xs text-muted-foreground">
          You only find out what you were making once you&rsquo;ve made it. Cook something through
          to the end and Si Mas&rsquo;s reveal lands here — photo, method and all.
        </p>
      </div>
    </div>
  );
}

// Date only, and the year only when it isn't this one. A shelf answers "when
// did we make this", and no trophy is improved by saying 19:40.
function unlockedOn(date: Date): string {
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(thisYear ? {} : { year: "numeric" }),
  });
}
