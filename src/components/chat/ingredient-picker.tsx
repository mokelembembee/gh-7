"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CatalogIngredient } from "@/lib/cook";

// Matches the server's cap in src/server/cook.ts, which is the real gate — this
// copy only exists so the picker can stop you before the request fails.
const MAX_ITEMS = 15;

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent py-2 pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * "What's in your fridge?" — the input behind `waiting_inputs`.
 *
 * Searches names *and* aliases, because the catalog's `name` is one spelling of
 * an Indonesian ingredient and people type the others: Alpukat is also avokad
 * and apukat (db/schema.surql). The whole catalog is client-side, so this is a
 * filter over 84 rows rather than a request per keystroke.
 */
export function IngredientPicker({
  catalog,
  initial,
  onClose,
  onSubmit,
}: {
  catalog: Map<string, CatalogIngredient> | null;
  initial: string[];
  onClose: () => void;
  onSubmit: (ids: string[]) => Promise<void>;
}) {
  const [picked, setPicked] = useState<string[]>(initial);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const all = useMemo(() => [...(catalog?.values() ?? [])], [catalog]);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const hits = needle
      ? all.filter(
          (item) =>
            item.name.toLowerCase().includes(needle) ||
            item.aliases.some((alias) => alias.toLowerCase().includes(needle)),
        )
      : all;
    const byCategory = new Map<string, CatalogIngredient[]>();
    for (const item of hits) {
      const bucket = byCategory.get(item.categoryLabel);
      if (bucket) bucket.push(item);
      else byCategory.set(item.categoryLabel, [item]);
    }
    return [...byCategory.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [all, query]);

  const toggle = (id: string) =>
    setPicked((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    );

  const submit = async () => {
    if (busy || picked.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(picked);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  const full = picked.length >= MAX_ITEMS;

  return (
    // `absolute`, like every overlay here: the app lives inside the phone frame
    // in the root layout, and `fixed` would dim the whole desktop.
    <div
      role="dialog"
      aria-modal="true"
      aria-label="What's in your fridge"
      className="absolute inset-0 z-50 flex flex-col bg-black/50 p-4"
      onMouseDown={onClose}
    >
      <div
        className="flex min-h-0 w-full flex-1 flex-col gap-3 rounded-2xl border border-border bg-background p-4 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="space-y-1">
          <h2 className="text-base font-semibold">What&rsquo;s in your fridge?</h2>
          <p className="text-sm text-muted-foreground">
            Everything you&rsquo;ve already got. Si Mas pools it with everyone else&rsquo;s and finds
            something you can make between you.
          </p>
        </div>

        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <input
            autoFocus
            className={fieldClasses}
            placeholder="Search — wortel, telur, avokad…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        {picked.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {picked.map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => toggle(id)}
                className="flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs text-primary-foreground"
              >
                {catalog?.get(id)?.name ?? id}
                <X aria-hidden className="size-3 opacity-70" />
                <span className="sr-only">Remove</span>
              </button>
            ))}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {catalog === null ? (
            <p className="p-4 text-center text-sm text-muted-foreground">Loading ingredients…</p>
          ) : groups.length === 0 ? (
            <p className="p-4 text-center text-sm text-muted-foreground">
              Nothing matching “{query.trim()}”. We only know the ingredients in our catalog — try
              another spelling.
            </p>
          ) : (
            <div className="space-y-3">
              {groups.map(([category, items]) => (
                <section key={category} className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">{category}</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {items.map((item) => {
                      const on = picked.includes(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={on}
                          disabled={!on && full}
                          onClick={() => toggle(item.id)}
                          className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors disabled:opacity-40 ${
                            on
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border hover:bg-muted"
                          }`}
                        >
                          {on ? <Check aria-hidden className="size-3" /> : null}
                          {item.name}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>

        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {picked.length}/{MAX_ITEMS}
            {full ? " — that's plenty to work with" : ""}
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={submit} disabled={busy || picked.length === 0}>
              {busy ? "Sending…" : "That's what I have"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
