"use client";

import { useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Plus, ShoppingBasket, X } from "lucide-react";
import { IngredientPhoto } from "@/components/ingredient-photo";
import { NAV_FORWARD } from "@/components/route-swap";
import { Button } from "@/components/ui/button";
import type { CatalogIngredient } from "@gh7/core/cook";
import { IngredientSearch } from "./ingredient-search";
import type { PantryItem } from "./use-pantry";

/**
 * The order a kitchen gets read in — not alphabetical.
 *
 * Sorting the section headings by name reads as neutral and isn't: it put
 * Sayuran, the entire point of the app, *last* — below the spice rack, behind a
 * scroll. What people keep is mostly produce and protein, so those come first
 * and the cupboard follows.
 *
 * This orders the kitchen you own, which is the only list in the app that still
 * has sections at all: naming an ingredient is a search everywhere it happens
 * (./ingredient-search.tsx).
 */
const CATEGORY_ORDER = [
  "SAYURAN",
  "PROTEIN_HEWANI",
  "PROTEIN_NABATI",
  "PRODUK_SUSU",
  "BUMBU_REMPAH",
  "BUAH",
  "BAHAN_POKOK",
];

const byCategory = <T extends { category: string }>(items: readonly T[]): [string, T[]][] => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    if (!groups.has(item.category)) groups.set(item.category, []);
    groups.get(item.category)!.push(item);
  }
  // A category we haven't ranked sorts last rather than first, so adding one to
  // the catalog can't silently shove the vegetables down.
  return [...groups.entries()].sort(([a], [b]) => {
    const ai = CATEGORY_ORDER.indexOf(a);
    const bi = CATEGORY_ORDER.indexOf(b);
    return (ai === -1 ? CATEGORY_ORDER.length : ai) - (bi === -1 ? CATEGORY_ORDER.length : bi);
  });
};

/**
 * What you own, grouped, every tile one tap from gone.
 *
 * The same list on both screens of this tab, because it is the same list: the
 * add screen is this plus a search box, and rendering it twice differently would
 * make adding feel like somewhere else.
 *
 * Three across, with the picture doing the identifying. A photo grid is worth
 * the room here and nowhere else in this app: this is the one screen you SCAN
 * rather than read — "have I got garlic?" is answered by a shape, and the names
 * are English now (db/schema.surql) for a kitchen that mostly isn't.
 */
function PantryList({
  pantry,
  onRemove,
}: {
  pantry: PantryItem[];
  onRemove: (id: string) => void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 md:p-4">
      {byCategory(pantry).map(([category, items]) => (
        <section key={category} className="mb-4">
          <p className="pb-2 text-xs font-medium">{items[0]?.categoryLabel ?? category}</p>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
            {items.map((item) => (
              <li key={item.ingredient}>
                <button
                  onClick={() => onRemove(item.ingredient)}
                  // Tapping removes, so the label says so rather than leaving
                  // someone to discover it.
                  aria-label={`Remove ${item.name}`}
                  className="group/tile w-full text-left"
                >
                  <div className="relative">
                    <IngredientPhoto src={item.image} alt="" />
                    {/* The X rides on the photo rather than sitting under it:
                        the tile is the target, and a separate control would
                        halve it. Always visible — hover isn't a thing on the
                        phone this is drawn for. */}
                    <span className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-background/80 text-muted-foreground backdrop-blur-sm transition-colors group-hover/tile:bg-destructive group-hover/tile:text-destructive-foreground">
                      <X aria-hidden className="size-3" />
                    </span>
                  </div>
                  <p className="truncate pt-1 text-[11px] transition-colors group-hover/tile:text-destructive">
                    {item.name}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * The add screen: name a thing, and it's in your kitchen.
 *
 * Search-only, through the same autocomplete as the cook dialog
 * (./ingredient-search.tsx). The catalog used to sit here as 84 chips under
 * collapsible headings, which meant scrolling a wall of things you do not own to
 * reach the one you just bought.
 *
 * Still not the cook dialog itself (./ingredient-picker.tsx), which looks like it
 * would fit and does not: that one also asks tonight's diet and allergies and
 * caps you at 15, because it answers "what can this ROOM cook tonight". This
 * answers "what is in my kitchen" — no constraints, no cap.
 *
 * Your kitchen stays under the box because it is the thing being changed: it is
 * how you undo a mistyped pick, and it answers "do I already have this?", which
 * three suggestions deliberately can't.
 */
function AddSheet({
  catalog,
  pantry,
  owned,
  onToggle,
  onDone,
}: {
  catalog: CatalogIngredient[];
  pantry: PantryItem[];
  owned: string[];
  onToggle: (id: string) => void;
  onDone: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col">
      <div className="flex shrink-0 items-start gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <IngredientSearch
            autoFocus
            catalog={catalog}
            chosen={owned}
            onPick={onToggle}
            placeholder="Search — wortel, telur, avokad…"
            heldNote={(name) => `${name} is already in your kitchen.`}
          />
        </div>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Done
        </Button>
      </div>

      {pantry.length === 0 ? (
        <p className="grid flex-1 place-items-center p-6 text-center text-sm text-muted-foreground">
          Nothing yet — type what you&rsquo;ve got up there.
        </p>
      ) : (
        <PantryList pantry={pantry} onRemove={onToggle} />
      )}
    </div>
  );
}

export function ItemsPanel({
  pantry,
  catalog,
  loading,
  onSave,
}: {
  pantry: PantryItem[];
  catalog: CatalogIngredient[];
  loading: boolean;
  onSave: (ingredients: string[]) => Promise<void>;
}) {
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const owned = useMemo(() => pantry.map((item) => item.ingredient), [pantry]);

  const toggle = (id: string) => {
    const next = new Set(owned);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    void onSave([...next]);
  };

  if (loading) {
    return <p className="grid flex-1 place-items-center text-sm text-muted-foreground">Loading…</p>;
  }

  if (adding) {
    return (
      <AddSheet
        catalog={catalog}
        pantry={pantry}
        owned={owned}
        onToggle={toggle}
        onDone={() => setAdding(false)}
      />
    );
  }

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 pt-3">
        <Button size="sm" variant="outline" className="flex-1" onClick={() => setAdding(true)}>
          <Plus className="size-3.5" /> Add ingredients
        </Button>
        {/* The market, reached from the thing it stocks. There is no separate
            shop entry anywhere else: what you own and where you get more are
            one question, so they are one tab. */}
        <Button
          size="sm"
          variant="outline"
          className="flex-1"
          onClick={() => navigate({ to: "/market" })}
        >
          <ShoppingBasket className="size-3.5" /> Buy at the market
        </Button>
      </div>

      {pantry.length === 0 ? (
        <div className="grid flex-1 place-items-center p-6 text-center">
          <div className="max-w-xs space-y-1">
            <p className="text-sm text-muted-foreground">Your kitchen is empty.</p>
            <p className="text-xs text-muted-foreground/80">
              Add what you already have, or buy at the market — shopping lands here on its own.
            </p>
          </div>
        </div>
      ) : (
        <PantryList pantry={pantry} onRemove={toggle} />
      )}
    </div>
  );
}
