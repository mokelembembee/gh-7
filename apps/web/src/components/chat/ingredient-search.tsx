"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import type { CatalogIngredient } from "@gh7/core/cook";
import { cn } from "@/lib/utils";

/**
 * How many suggestions the autocomplete offers.
 *
 * Three, because a suggestion list is read, not scanned: past about three rows
 * people stop reading and start hunting, which is the wall this replaced. It is
 * only defensible alongside the ranking below — three rows chosen badly are
 * worse than none.
 */
const MAX_SUGGESTIONS = 3;

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent py-2 pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

/**
 * How well `item` answers `needle`, lower being better — or null for no answer.
 *
 * The ranking is what makes three rows honest. A plain `includes` filter returns
 * the catalog in map order, so "telur" can spend all three slots on compounds
 * that merely contain the word while Telur itself sits fourth, unreachable. So:
 * whole word beats prefix, prefix beats substring, and the name you'd say beats
 * an alias you might not.
 *
 * Aliases still lose to names on equal footing but are never dropped — Alpukat
 * is avokad and apukat to most people who'd type it (db/schema.surql), and a
 * search that only knows one spelling is the thing aliases exist to prevent.
 */
function matchScore(item: CatalogIngredient, needle: string): number | null {
  const name = item.name.toLowerCase();
  if (name === needle) return 0;
  if (name.startsWith(needle)) return 1;

  const aliases = item.aliases.map((alias) => alias.toLowerCase());
  if (aliases.some((alias) => alias === needle)) return 2;
  if (aliases.some((alias) => alias.startsWith(needle))) return 3;
  if (name.includes(needle)) return 4;
  if (aliases.some((alias) => alias.includes(needle))) return 5;
  return null;
}

/**
 * The catalog against what someone typed, best first.
 *
 * Returns every match rather than the top three, because the caller has to tell
 * "no such ingredient" apart from "you already have all of these" — and it can
 * only do that if it can see the ones it is about to hide.
 */
function rankCatalog(catalog: CatalogIngredient[], query: string): CatalogIngredient[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [];

  return catalog
    .flatMap((item) => {
      const score = matchScore(item, needle);
      return score === null ? [] : [{ item, score }];
    })
    .sort(
      (a, b) =>
        a.score - b.score ||
        // The shorter name is the one they meant: "Telur" over "Telur Puyuh".
        a.item.name.length - b.item.name.length ||
        a.item.name.localeCompare(b.item.name),
    )
    .map((scored) => scored.item);
}

/**
 * Type a name, take a suggestion — the only way onto any ingredient list here.
 *
 * The single spelling of "name an ingredient" in this app: the fridge and the
 * avoid list in the cook dialog (./ingredient-picker.tsx), and the kitchen in
 * the Items tab (./items-panel.tsx). They are the same act against the same 84
 * rows, and two spellings of one interaction is how you get a person who has
 * learned one screen and is stuck on the next.
 *
 * The whole catalog is already client-side, so this is a filter over 84 rows on
 * each keystroke rather than a request.
 */
export function IngredientSearch({
  catalog,
  chosen,
  onPick,
  placeholder,
  disabled = false,
  disabledNote,
  heldNote = (name) => `${name} is already on your list.`,
  autoFocus = false,
}: {
  catalog: CatalogIngredient[];
  /** Already on the list — excluded from suggestions rather than offered twice. */
  chosen: string[];
  onPick: (id: string) => void;
  placeholder: string;
  disabled?: boolean;
  /** Said in place of suggestions when `disabled` — silence would read as broken. */
  disabledNote?: string;
  /** What to say when the only match is one they already have. */
  heldNote?: (name: string) => string;
  autoFocus?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const { hits, held } = useMemo(() => {
    const matches = rankCatalog(catalog, query);
    const fresh = matches.filter((item) => !chosen.includes(item.id));
    return {
      hits: fresh.slice(0, MAX_SUGGESTIONS),
      // Matched, but they already have it. Worth its own sentence: telling
      // someone "nothing matching wortel" while a wortel chip sits above the
      // box is the search calling them a liar.
      held: matches.length > 0 && fresh.length === 0 ? matches[0]! : null,
    };
  }, [catalog, query, chosen]);

  // Clamp rather than reset: every keystroke reranks, and an active index left
  // pointing past the end would make Enter do nothing at all.
  const cursor = Math.min(active, Math.max(hits.length - 1, 0));
  const open = !disabled && query.trim() !== "";

  const take = (id: string) => {
    onPick(id);
    // Cleared and refocused so the next name can just be typed. Keeping the
    // query would leave its own suggestions on screen with the thing you picked
    // now missing from them, which reads as the pick having failed.
    setQuery("");
    setActive(0);
    inputRef.current?.focus();
  };

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          disabled={disabled}
          className={fieldClasses}
          placeholder={placeholder}
          value={query}
          role="combobox"
          aria-expanded={open && hits.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && hits[cursor] ? `${listId}-${hits[cursor].id}` : undefined}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && hits.length > 0) {
              event.preventDefault();
              setActive((current) => (current + 1) % hits.length);
            } else if (event.key === "ArrowUp" && hits.length > 0) {
              event.preventDefault();
              setActive((current) => (current - 1 + hits.length) % hits.length);
            } else if (event.key === "Enter") {
              // Never submits the surrounding form. Enter in a search box means
              // "the one I'm looking at", and if there is nothing to look at it
              // means nothing — sending the fridge because a search came up
              // empty is not a recoverable mistake.
              event.preventDefault();
              const pick = hits[cursor];
              if (pick) take(pick.id);
            } else if (event.key === "Escape" && query !== "") {
              // Dismiss the search, not whatever contains it. The window
              // listener that closes the cook dialog is one bubble away, and
              // losing a half-answered fridge to a keystroke that meant "clear
              // the box" is the kind of thing people only forgive once.
              event.stopPropagation();
              setQuery("");
              setActive(0);
            }
          }}
        />
      </div>

      {disabled && disabledNote ? (
        <p className="text-xs text-muted-foreground">{disabledNote}</p>
      ) : null}

      {open ? (
        hits.length > 0 ? (
          <ul
            id={listId}
            role="listbox"
            className="overflow-hidden rounded-lg border border-border bg-background"
          >
            {hits.map((item, index) => (
              <li
                key={item.id}
                id={`${listId}-${item.id}`}
                role="option"
                aria-selected={index === cursor}
                // Mouse down, not click: click lands after blur, and the blur
                // would have already torn the row out from under the cursor.
                onMouseDown={(event) => {
                  event.preventDefault();
                  take(item.id);
                }}
                onMouseEnter={() => setActive(index)}
                className={cn(
                  "flex cursor-pointer items-baseline justify-between gap-2 px-2.5 py-1.5 text-sm",
                  index === cursor && "bg-muted",
                )}
              >
                <span className="min-w-0 truncate">{item.name}</span>
                {/* The disambiguator: three rows reading "Telur", "Telur Asin",
                    "Telur Puyuh" are told apart by what shelf they're on. */}
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {item.categoryLabel}
                </span>
              </li>
            ))}
          </ul>
        ) : held ? (
          <p className="text-xs text-muted-foreground">{heldNote(held.name)}</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Nothing matching “{query.trim()}” — we only know our own catalog, so try another
            spelling.
          </p>
        )
      ) : null}
    </div>
  );
}
