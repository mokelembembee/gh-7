"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { ExternalLink, Lock, UtensilsCrossed, X } from "lucide-react";
import { setProgress, type RecipeSet, type UnlockedRecipe } from "@/lib/cook";
import { formatQty } from "@/lib/quantity";
import { cn } from "@/lib/utils";
import { nameOf, useIngredientCatalog } from "./use-cook";
import { useUnlockedRecipes } from "./use-unlocked-recipes";

// ---------------------------------------------------------------------------
// The shelf — every dish this user cooked their way to, as collections
// ---------------------------------------------------------------------------
// The back half of the game. While a room cooks, the dish is withheld on
// purpose (src/lib/cook.ts): no name, no photo, no method. So the shelf isn't a
// list of recipes, it's a list of *answers* — and the card gives back exactly
// what was withheld, in that order. The photo they never saw, the name they had
// to guess, and the way it was meant to go.
//
// The sets (scripts/scraper/sets.ts) are what make it a collection rather than
// a pile: an empty slot is the whole reason to cook again. A locked slot shows
// the dish BLURRED AND UNNAMED — enough to want it, not enough to know it. The
// blur is cosmetic and the missing title is not: see SetMember in
// src/lib/cook.ts for which half is actually load-bearing.
//
// Sets are a label and nothing else — they do not change what may be cooked.
// See db/schema.surql.
export function RecipeShelf() {
  const { unlocked, sets, failed } = useUnlockedRecipes();
  // Which dish is open, by `unlocked` edge. Held here rather than per-tile so
  // only one can be open, and so it survives a tile re-render.
  const [open, setOpen] = useState<UnlockedRecipe | null>(null);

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
  if (unlocked.length === 0 && sets.length === 0) return <EmptyShelf />;

  // The newest time you made each dish. `unlocked` arrives newest-first and can
  // name one recipe more than once — two groups can cook their way to the same
  // dish, and one group can cook it twice — so first-seen wins.
  const newest = new Map<string, UnlockedRecipe>();
  for (const entry of unlocked) {
    if (!newest.has(entry.recipe.id)) newest.set(entry.recipe.id, entry);
  }

  // Everything you've earned that no set claims. Most of the index is in no set
  // at all, so this is the common case rather than the leftovers — and dropping
  // it would mean cooking a dish outside a set made your trophy disappear.
  const claimed = new Set(sets.flatMap((set) => set.recipes.map((member) => member.id)));
  const loose = unlocked.filter((entry) => !claimed.has(entry.recipe.id));

  return (
    <div className="space-y-5">
      {/* Shown above the sets rather than instead of them: a collection with
          nothing in it should still show what there is to collect. */}
      {unlocked.length === 0 ? <EmptyShelf /> : null}

      {sets.map((set) => (
        <SetSection key={set.id} set={set} unlocked={unlocked} newest={newest} onOpen={setOpen} />
      ))}

      {loose.length > 0 ? (
        <section className="space-y-2">
          <div className="h-10 items-center px-2 py-1 font-medium">
            <h2>Other Recipes</h2>
          </div>
          <ul className="grid grid-cols-2 gap-2.5">
            {loose.map((entry) => (
              // Keyed on the pair: two groups can cook their way to the same
              // dish, and one group can cook it twice.
              <li key={`${entry.recipe.id}:${entry.unlockedAt}`}>
                <RecipeTile entry={entry} onOpen={setOpen} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {open ? <RecipeDetail entry={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

/**
 * One series, in its curated order.
 *
 * Three columns rather than the two the loose grid uses: a set is meant to be
 * read whole — "two of six" should land in one glance, not over three scrolls —
 * and its slots are fixed positions, so the third tile is the same dish for
 * everyone whether or not they have it.
 */
function SetSection({
  set,
  unlocked,
  newest,
  onOpen,
}: {
  set: RecipeSet;
  unlocked: UnlockedRecipe[];
  newest: Map<string, UnlockedRecipe>;
  onOpen: (entry: UnlockedRecipe) => void;
}) {
  const { have, total } = setProgress(set, unlocked);

  return (
    <section className="space-y-2">
      <div className="flex h-10 items-center px-3 py-1 font-medium">
        <h2>{set.label}</h2>
        <span className="ml-auto text-xs">
          {have.length}/{total}
        </span>
      </div>

      <ul className="grid grid-cols-3 gap-1">
        {set.recipes.map((member) => {
          const entry = newest.get(member.id);
          return (
            <li key={member.id}>
              {entry ? (
                <RecipeTile entry={entry} onOpen={onOpen} compact />
              ) : (
                <LockedSlot image={member.image} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * A dish in this set that this cook hasn't made.
 *
 * Shows the real photo, blurred, and no name. The blur is a CSS filter over the
 * real URL — cosmetic, and anyone who opens devtools can lift it. What actually
 * withholds the dish is that its title was never sent to the browser at all
 * (SetMember, src/lib/cook.ts). Not clickable: there is nothing to open, and
 * nothing you could do about it if there were — Si Mas picks from your fridge.
 */
function LockedSlot({ image }: { image?: string }) {
  return (
    <div
      aria-label="Not unlocked yet"
      className="relative grid aspect-square place-items-center overflow-hidden rounded-xl bg-muted"
    >
      {image ? (
        <Image
          src={image}
          alt=""
          fill
          sizes="(width < 40rem) 33vw, 120px"
          // scale-110 outruns the transparent fringe `blur` leaves at the edges
          // of its own box; without it the tile has a pale border.
          className="scale-110 object-cover blur-md brightness-90"
          unoptimized
          referrerPolicy="no-referrer"
        />
      ) : null}
      <Lock aria-hidden className="relative size-5 text-white/80 drop-shadow-md" />
    </div>
  );
}

function RecipeTile({
  entry,
  onOpen,
  compact = false,
}: {
  entry: UnlockedRecipe;
  onOpen: (entry: UnlockedRecipe) => void;
  compact?: boolean;
}) {
  const { recipe, groupName, unlockedAt } = entry;
  const on = unlockedOn(new Date(unlockedAt));

  return (
    <button
      type="button"
      onClick={() => onOpen(entry)}
      aria-label={`${recipe.title} — cooked with ${groupName} on ${on}. Opens the recipe.`}
      className="block w-full rounded-xl text-left transition-opacity hover:opacity-90 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <div className="relative aspect-square overflow-hidden rounded-xl border border-border bg-muted">
        {recipe.image ? (
          <Image
            src={recipe.image}
            alt=""
            fill
            sizes={compact ? "(width < 40rem) 33vw, 120px" : "(width < 40rem) 50vw, 180px"}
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
          <p
            className={cn(
              "line-clamp-2 leading-snug font-medium text-white",
              compact ? "text-[10px]" : "text-[11px]",
            )}
          >
            {recipe.title}
          </p>
        </div>
      </div>

      {/* A set slot is a fixed position and already sits under its own heading,
          so the line that would say where it came from is noise there — the
          reveal bubble in the group is where that story lives. */}
      {compact ? null : (
        <p className="truncate px-0.5 pt-1.5 text-[11px] text-muted-foreground">
          {groupName} · {on}
        </p>
      )}
    </button>
  );
}

/**
 * The whole recipe, in the app.
 *
 * This is what the shelf is *for*: the dish was withheld all evening, so the
 * payoff should not be a tab switch to somebody else's website. The method is
 * ours to show (docs/data.md) — under two conditions this card is built to
 * meet, and which are not decoration:
 *
 *   • The author's name is on it, linked to their page.
 *   • The link out stays. `ingredients` is only the lines we could resolve
 *     against our own catalog, so this card is honest about being partial and
 *     points at the original for the rest. A shopping list that is quietly
 *     three lines short is worse than no list.
 */
function RecipeDetail({ entry, onClose }: { entry: UnlockedRecipe; onClose: () => void }) {
  const { recipe, groupName, unlockedAt } = entry;
  const catalog = useIngredientCatalog();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const steps = recipe.steps ?? [];
  const byIngredient = new Map((recipe.amounts ?? []).map((amount) => [amount.ingredient, amount]));
  const known = recipe.ingredients.length;
  const lines = recipe.ingredientCount;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={recipe.title}
      className="absolute inset-0 z-50 flex flex-col bg-black/50 p-4"
      onMouseDown={onClose}
    >
      <div
        className="m-auto flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border bg-card"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="relative shrink-0">
          {recipe.image ? (
            <div className="relative aspect-video w-full overflow-hidden bg-muted">
              <Image
                src={recipe.image}
                alt=""
                fill
                sizes="(width < 40rem) 100vw, 448px"
                className="object-cover"
                unoptimized
                referrerPolicy="no-referrer"
              />
            </div>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold">{recipe.title}</h2>
            {/* The credit, and it is a condition rather than a flourish — see
                the note above and docs/data.md. */}
            {recipe.author ? (
              <p className="text-[11px] text-muted-foreground">
                Recipe by{" "}
                {recipe.author.url ? (
                  <a
                    href={recipe.author.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary hover:underline"
                  >
                    {recipe.author.name}
                  </a>
                ) : (
                  recipe.author.name
                )}
                {recipe.servings ? ` · ${recipe.servings}` : ""}
              </p>
            ) : recipe.servings ? (
              <p className="text-[11px] text-muted-foreground">{recipe.servings}</p>
            ) : null}
          </div>

          {known > 0 ? (
            <section className="space-y-1.5">
              <h3 className="text-xs font-medium">Ingredients</h3>
              <ul className="space-y-1">
                {recipe.ingredients.map((id) => {
                  const amount = byIngredient.get(id);
                  const qty = amount ? formatQty(amount) : "";
                  return (
                    <li key={id} className="flex gap-1.5 text-[11px]">
                      <span className="min-w-14 shrink-0 text-muted-foreground">{qty || "—"}</span>
                      <span className="min-w-0 flex-1">{nameOf(catalog, id)}</span>
                    </li>
                  );
                })}
              </ul>
              {/* The honest denominator. Without it this list reads as the whole
                  shopping list and is short by however many lines we couldn't
                  name against our own catalog. */}
              {lines && lines > known ? (
                <p className="text-[10px] text-muted-foreground">
                  {known} of {lines} ingredients we recognise — the rest are in the original recipe.
                </p>
              ) : null}
            </section>
          ) : null}

          {steps.length > 0 ? (
            <section className="space-y-1.5">
              <h3 className="text-xs font-medium">Method</h3>
              <ol className="space-y-2">
                {steps.map((step, i) => (
                  // Index keys: a method is a fixed ordered list that never
                  // reorders, and step text is not unique ("Aduk rata" twice is
                  // normal).
                  <li key={i} className="flex gap-2 text-[11px]">
                    <span className="shrink-0 tabular-nums text-muted-foreground">{i + 1}.</span>
                    <span className="min-w-0 flex-1 leading-relaxed">{step}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              This recipe has no steps we could read. They&rsquo;re on the original page.
            </p>
          )}

          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-[11px] text-muted-foreground">
              Cooked with {groupName} · {unlockedOn(new Date(unlockedAt))}
            </p>
            {recipe.url ? (
              <a
                href={recipe.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
              >
                See the original recipe
                <ExternalLink aria-hidden className="size-2.5" />
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function EmptyShelf() {
  return (
    <div className="p-6 text-center">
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
