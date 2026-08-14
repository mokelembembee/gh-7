"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DIET_OPTIONS } from "@/components/prefs/use-prefs";
import type { CatalogIngredient, MemberConstraints } from "@gh7/core/cook";
import { cn } from "@/lib/utils";
import { IngredientSearch } from "./ingredient-search";

// Matches the server's cap in src/server/cook.ts, which is the real gate — this
// copy only exists so the picker can stop you before the request fails.
const MAX_ITEMS = 15;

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
 * SEARCH ONLY: there is no browsing the catalog here. The tree that used to fill
 * this dialog answered "what ingredients exist?", and nobody standing at an open
 * fridge is asking that — they are looking at a carrot and want to say carrot.
 * The Items tab names an ingredient the same way, through the same autocomplete
 * (./ingredient-search.tsx). The only list you browse in this app is your own
 * kitchen, and that one you wrote yourself.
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
  // Trimmed to the cap, not trusted to be under it. `initial` is now a whole
  // kitchen when the member hasn't answered yet (cook-bubble.tsx), and a kitchen
  // has no 15-item limit — the Items tab is a list of what you own. Handing 40
  // of them straight to the dialog would disable the search, show "40/15", and
  // then lose the lot to a 400 from the server's own MAX_PANTRY_ITEMS when they
  // pressed the button. Capping here rather than at the caller keeps it true for
  // every caller.
  const [picked, setPicked] = useState<string[]>(() => initial.slice(0, MAX_ITEMS));
  const [diet, setDiet] = useState(initialConstraints.diet);
  const [avoid, setAvoid] = useState<string[]>(initialConstraints.avoid);
  const [editing, setEditing] = useState(false);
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

  const drop = (id: string) => setPicked((current) => current.filter((other) => other !== id));
  const add = (id: string) => setPicked((current) => [...current, id]);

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
        </div>

        {catalog === null ? (
          <p className="p-4 text-center text-sm text-muted-foreground">Loading ingredients…</p>
        ) : (
          <IngredientSearch
            autoFocus
            catalog={all}
            chosen={picked}
            onPick={add}
            placeholder="Search — wortel, telur, avokad…"
            disabled={full}
            disabledNote={`That's ${MAX_ITEMS} — plenty to work with. Take one off to add another.`}
          />
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {picked.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {picked.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => drop(id)}
                  className="flex items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-xs text-primary-foreground"
                >
                  {catalog?.get(id)?.name ?? id}
                  <X aria-hidden className="size-3 opacity-70" />
                  <span className="sr-only">Remove</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Nothing yet — type what you&rsquo;ve got up there.
            </p>
          )}
        </div>

        <ConstraintsPanel
          catalog={catalog}
          all={all}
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
  all,
  diet,
  avoid,
  editing,
  onEdit,
  onDiet,
  onToggleAvoid,
}: {
  catalog: Map<string, CatalogIngredient> | null;
  all: CatalogIngredient[];
  diet: MemberConstraints["diet"];
  avoid: string[];
  editing: boolean;
  onEdit: () => void;
  onDiet: (diet: MemberConstraints["diet"]) => void;
  onToggleAvoid: (id: string) => void;
}) {
  const dietLabel = DIET_OPTIONS.find((option) => option.value === diet)?.label ?? diet;
  const name = (id: string) => catalog?.get(id)?.name ?? id;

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

          <IngredientSearch
            catalog={all}
            chosen={avoid}
            onPick={onToggleAvoid}
            placeholder="Anything to avoid? — udang, kacang…"
          />

          <p className="text-[11px] text-muted-foreground">
            Just for this cook — your account keeps whatever you set in your profile. The rest of
            the group can see this.
          </p>
        </div>
      ) : null}
    </div>
  );
}
