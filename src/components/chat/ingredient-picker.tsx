"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DIET_OPTIONS } from "@/components/prefs/use-prefs";
import type { CatalogIngredient, MemberConstraints } from "@/lib/cook";
import { cn } from "@/lib/utils";

// Matches the server's cap in src/server/cook.ts, which is the real gate — this
// copy only exists so the picker can stop you before the request fails.
const MAX_ITEMS = 15;

/**
 * The order a fridge gets answered in — not alphabetical.
 *
 * Sorting the section headings by name reads as neutral and isn't: it put
 * Sayuran, 28 items and the entire point of the app, *last* — below 24 spices,
 * behind a scroll. The catalog is 84 rows and the answer to "what's left in
 * your fridge?" is nearly always produce and protein, so those come first and
 * the cupboard follows.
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

/**
 * Which sections start open.
 *
 * The rest are things you own but would never *itemise* — nobody answering
 * "what's in your fridge" lists salt, flour and rice. Left expanded they were
 * most of the wall you had to scroll past to reach the vegetables. Collapsed
 * they cost one tap when you do want them, and the count on the header says
 * they're still there.
 */
const OPEN_BY_DEFAULT = new Set(["SAYURAN", "PROTEIN_HEWANI", "PROTEIN_NABATI", "PRODUK_SUSU"]);

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent py-2 pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * "What's in your fridge, and what can you eat?" — the input behind
 * `waiting_inputs`, and the app's actual dietary safety gate.
 *
 * THE RECONFIRM LIVES HERE, and the reason is the whole design. Onboarding is a
 * convenience that can be skipped; this cannot, because it is inline in the one
 * step a member must complete for their group to cook at all. It is answered by
 * the person it is about, under their own token, so nothing has to go reading
 * anyone's profile. And it is about *tonight*: a diet that lapsed, or the friend
 * at the table whose allergy isn't on anybody's account.
 *
 * The two questions ride in one dialog rather than two steps because they are
 * the same act — telling the room what you're bringing to it — and a second
 * modal after this one is a thing people click through without reading, which
 * for an allergy prompt is worse than not asking.
 *
 * Searches names *and* aliases, because the catalog's `name` is one spelling of
 * an Indonesian ingredient and people type the others: Alpukat is also avokad
 * and apukat (db/schema.surql). The whole catalog is client-side, so this is a
 * filter over 84 rows rather than a request per keystroke.
 */
export function IngredientPicker({
  catalog,
  initial,
  initialConstraints,
  onClose,
  onSubmit,
}: {
  catalog: Map<string, CatalogIngredient> | null;
  initial: string[];
  /** Tonight's answer if they've already given one, else their stored profile. */
  initialConstraints: MemberConstraints;
  onClose: () => void;
  onSubmit: (ids: string[], constraints: MemberConstraints) => Promise<void>;
}) {
  const [picked, setPicked] = useState<string[]>(initial);
  const [diet, setDiet] = useState(initialConstraints.diet);
  const [avoid, setAvoid] = useState<string[]>(initialConstraints.avoid);
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<string[]>(
    () => CATEGORY_ORDER.filter((category) => !OPEN_BY_DEFAULT.has(category)),
  );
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

  const searching = query.trim().length > 0;

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const hits = needle
      ? all.filter(
          (item) =>
            item.name.toLowerCase().includes(needle) ||
            item.aliases.some((alias) => alias.toLowerCase().includes(needle)),
        )
      : all;
    // Keyed by `category`, displayed by `categoryLabel`: the label is
    // Indonesian prose and would sort by its first letter, which is how
    // Sayuran ended up last.
    const byCategory = new Map<string, { label: string; items: CatalogIngredient[] }>();
    for (const item of hits) {
      const bucket = byCategory.get(item.category);
      if (bucket) bucket.items.push(item);
      else byCategory.set(item.category, { label: item.categoryLabel, items: [item] });
    }
    return [...byCategory.entries()]
      .map(([category, bucket]) => ({ category, ...bucket }))
      .sort((a, b) => {
        const ai = CATEGORY_ORDER.indexOf(a.category);
        const bi = CATEGORY_ORDER.indexOf(b.category);
        // A category we haven't ranked sorts last rather than first, so adding
        // one to the catalog can't silently shove the vegetables down.
        return (ai === -1 ? CATEGORY_ORDER.length : ai) - (bi === -1 ? CATEGORY_ORDER.length : bi);
      });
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
      await onSubmit(picked, { diet, avoid });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  const full = picked.length >= MAX_ITEMS;
  const toggleAvoid = (id: string) =>
    setAvoid((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    );

  return (
    // `absolute`, like every overlay here: the app lives inside the phone frame
    // in the root layout, and `fixed` would dim the whole desktop.
    <div
      role="dialog"
      aria-modal="true"
      aria-label="What's in your fridge, and what you can eat"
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
            <div className="space-y-1">
              {groups.map(({ category, label, items }) => {
                // A search that hid its own matches inside a collapsed section
                // would look like no results at all.
                const open = searching || !closed.includes(category);
                const chosen = items.filter((item) => picked.includes(item.id)).length;
                return (
                  <section key={category}>
                    <h3>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() =>
                          setClosed((current) =>
                            current.includes(category)
                              ? current.filter((other) => other !== category)
                              : [...current, category],
                          )
                        }
                        disabled={searching}
                        className="flex w-full items-center gap-1.5 rounded-md py-1.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground disabled:hover:text-muted-foreground"
                      >
                        <ChevronRight
                          aria-hidden
                          className={cn(
                            "size-3.5 shrink-0 transition-transform",
                            open && "rotate-90",
                            searching && "opacity-0",
                          )}
                        />
                        {label}
                        <span className="text-muted-foreground/60">{items.length}</span>
                        {/* Says a collapsed section still holds something of yours. */}
                        {chosen > 0 ? (
                          <span className="ml-auto rounded-full bg-primary px-1.5 py-0.5 text-[10px] leading-none text-primary-foreground">
                            {chosen}
                          </span>
                        ) : null}
                      </button>
                    </h3>
                    {open ? (
                      <div className="flex flex-wrap gap-1.5 pb-2.5">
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
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
        </div>

        <ConstraintsPanel
          catalog={catalog}
          diet={diet}
          avoid={avoid}
          editing={editing}
          onEdit={() => setEditing((open) => !open)}
          onDiet={setDiet}
          onToggleAvoid={toggleAvoid}
        />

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

/**
 * Tonight's diet and allergies — collapsed to a sentence, because for most
 * people it is already right.
 *
 * Collapsed rather than five more controls in the way of the fridge: this is
 * pre-filled from their profile and the common answer is "yes, still that", so
 * making everyone re-pick it every cook is how a safety prompt becomes noise
 * people learn to click past. It states what will be sent, in words, and opens
 * when it's wrong.
 *
 * It says the room will see it because the room will: a session rides on
 * `channel.data`, which every member's browser reads in full (see
 * MemberConstraints in src/lib/cook.ts). That's the right call for people about
 * to cook and eat one dish together — but it has to be said, not discovered.
 */
function ConstraintsPanel({
  catalog,
  diet,
  avoid,
  editing,
  onEdit,
  onDiet,
  onToggleAvoid,
}: {
  catalog: Map<string, CatalogIngredient> | null;
  diet: MemberConstraints["diet"];
  avoid: string[];
  editing: boolean;
  onEdit: () => void;
  onDiet: (diet: MemberConstraints["diet"]) => void;
  onToggleAvoid: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const dietLabel = DIET_OPTIONS.find((option) => option.value === diet)?.label ?? diet;
  const name = (id: string) => catalog?.get(id)?.name ?? id;

  const needle = query.trim().toLowerCase();
  const hits = needle
    ? [...(catalog?.values() ?? [])]
        .filter(
          (item) =>
            item.name.toLowerCase().includes(needle) ||
            item.aliases.some((alias) => alias.toLowerCase().includes(needle)),
        )
        .slice(0, 12)
    : [];

  return (
    <div className="shrink-0 space-y-2 rounded-xl border border-border bg-muted/40 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          Tonight you&rsquo;re{" "}
          <span className="font-medium text-foreground">{dietLabel.toLowerCase()}</span>
          {avoid.length > 0 ? (
            <>
              , avoiding{" "}
              <span className="font-medium text-foreground">{avoid.map(name).join(", ")}</span>
            </>
          ) : (
            ", avoiding nothing"
          )}
          .
        </p>
        <Button type="button" size="xs" variant="ghost" onClick={onEdit}>
          {editing ? "Done" : "Change"}
        </Button>
      </div>

      {editing ? (
        <div className="space-y-2.5 pt-0.5">
          <div className="flex flex-wrap gap-1.5">
            {DIET_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={diet === option.value}
                onClick={() => onDiet(option.value)}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-xs transition-colors",
                  diet === option.value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:bg-muted",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          {avoid.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {avoid.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onToggleAvoid(id)}
                  className="flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1 text-xs text-destructive"
                >
                  {name(id)}
                  <X aria-hidden className="size-3 opacity-70" />
                  <span className="sr-only">Stop avoiding</span>
                </button>
              ))}
            </div>
          ) : null}

          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <input
              className={fieldClasses}
              placeholder="Anything to avoid? — udang, kacang…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          {needle ? (
            hits.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Nothing matching “{query.trim()}” — try another spelling.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {hits.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={avoid.includes(item.id)}
                    onClick={() => onToggleAvoid(item.id)}
                    className={cn(
                      "flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                      avoid.includes(item.id)
                        ? "border-destructive bg-destructive/10 text-destructive"
                        : "border-border bg-background hover:bg-muted",
                    )}
                  >
                    {avoid.includes(item.id) ? <Check aria-hidden className="size-3" /> : null}
                    {item.name}
                  </button>
                ))}
              </div>
            )
          ) : null}

          <p className="text-[11px] text-muted-foreground">
            Just for this cook — your account keeps whatever you set in your profile. The rest of
            the group can see this.
          </p>
        </div>
      ) : null}
    </div>
  );
}
