"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatRupiah, rupiahDigits, type PatunganSplit } from "@/lib/cook";
import { cn } from "@/lib/utils";

// Matches MAX_PATUNGAN_TOTAL in src/server/cook.ts, which is the real gate —
// this copy exists so the dialog can say so before the request fails.
const MAX_TOTAL = 100_000_000;

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * The two ways a bill divides, in the words the room would use.
 *
 * Both blurbs say who names the number, because that is the only difference that
 * matters once you've tapped one and the whole group has to live with it.
 */
const SPLIT_OPTIONS: { value: PatunganSplit; label: string; blurb: string }[] = [
  {
    value: "equal",
    label: "Split it evenly",
    blurb: "Whoever's in pays the same — I do the maths.",
  },
  {
    value: "free",
    label: "As you want",
    blurb: "Everyone puts in whatever they like. Seikhlasnya.",
  },
];

/**
 * "I'll buy these — who's in?"
 *
 * Three questions, one dialog, and they're in the order you'd actually answer
 * them at the market: what am I getting, how are we splitting it, what did it
 * come to.
 *
 * The item list is the room's shopping list and nothing else — a patungan is for
 * the things the group already agreed it needs, so there is no free-text field
 * here to buy something nobody asked for. Items another member has already put a
 * bill up for are shown, greyed, with their name on: **one item, one buyer**
 * (see `claimedItems`), and the useful thing to say about a taken item is who
 * took it, not to hide it and let two people wonder why the chicken vanished.
 */
export function PatunganDialog({
  shopping,
  claimed,
  memberName,
  name,
  initial,
  onClose,
  onSubmit,
}: {
  /** The room's shopping list, in `missingIngredients` order. */
  shopping: string[];
  /** ingredient id -> the uid already covering it, this caller excluded. */
  claimed: Map<string, string>;
  memberName: (uid: string) => string;
  name: (id: string) => string;
  /** Their open bill, if they're replacing one rather than opening a first. */
  initial: { items: string[]; split: PatunganSplit; total: number } | null;
  onClose: () => void;
  onSubmit: (items: string[], split: PatunganSplit, total: number) => Promise<void>;
}) {
  const [picked, setPicked] = useState<string[]>(initial?.items ?? []);
  const [split, setSplit] = useState<PatunganSplit>(initial?.split ?? "equal");
  // Digits only, held as a string: a number would turn a half-typed field into
  // 0 or NaN and fight the user for the cursor.
  const [total, setTotal] = useState(initial ? String(initial.total) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const amount = total === "" ? 0 : Number(total);
  const overMax = amount > MAX_TOTAL;
  const ready = picked.length > 0 && amount > 0 && !overMax;

  const toggle = (id: string) =>
    setPicked((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(picked, split, amount);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  return (
    // `absolute`, like every overlay here: the app lives inside the phone frame
    // in the root layout, and `fixed` would dim the whole desktop.
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Start a patungan"
      className="absolute inset-0 z-50 flex flex-col bg-black/50 p-4"
      onMouseDown={onClose}
    >
      <form
        className="flex min-h-0 w-full flex-1 flex-col gap-3 rounded-2xl border border-border bg-background p-4 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <div className="space-y-1">
          <h2 className="text-base font-semibold">Patungan</h2>
          <p className="text-sm text-muted-foreground">
            You buy it, the group chips in. Nothing is paid here — I just keep the tally.
          </p>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
          <section className="space-y-1.5">
            <h3 className="text-sm font-medium">What are you getting?</h3>
            <div className="flex flex-wrap gap-1.5">
              {shopping.map((id) => {
                const by = claimed.get(id);
                const on = picked.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    disabled={by !== undefined}
                    title={by ? `${memberName(by)} is already covering this` : undefined}
                    onClick={() => toggle(id)}
                    className={cn(
                      "flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors disabled:opacity-40",
                      on
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border hover:bg-muted",
                    )}
                  >
                    {on ? <Check aria-hidden className="size-3" /> : null}
                    {name(id)}
                    {by ? (
                      <span className="opacity-70">· {memberName(by)}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-1.5">
            <h3 className="text-sm font-medium">How are you splitting it?</h3>
            <div className="grid gap-1.5">
              {SPLIT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={split === option.value}
                  onClick={() => setSplit(option.value)}
                  className={cn(
                    "rounded-xl border px-3 py-2 text-left transition-colors",
                    split === option.value
                      ? "border-primary bg-primary/5"
                      : "border-border hover:bg-muted",
                  )}
                >
                  <span className="flex items-center gap-1.5 text-xs font-medium">
                    <span
                      className={cn(
                        "grid size-3.5 shrink-0 place-items-center rounded-full border",
                        split === option.value ? "border-primary bg-primary" : "border-input",
                      )}
                    >
                      {split === option.value ? (
                        <span className="size-1.5 rounded-full bg-primary-foreground" />
                      ) : null}
                    </span>
                    {option.label}
                  </span>
                  <span className="block pt-0.5 ps-5 text-[11px] text-muted-foreground">
                    {option.blurb}
                  </span>
                </button>
              ))}
            </div>
          </section>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">What did it come to?</span>
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">Rp</span>
              <input
                autoFocus
                // `inputMode` rather than `type="number"`: this wants the phone's
                // number pad, not the spinner, the scroll-wheel-eats-your-value
                // bug, or a field that lets you type `1e9` and calls it a digit.
                inputMode="numeric"
                className={fieldClasses}
                placeholder="60000"
                value={total}
                onChange={(event) => setTotal(rupiahDigits(event.target.value))}
              />
            </div>
            {amount > 0 ? (
              <span
                className={cn("block text-xs", overMax ? "text-destructive" : "text-muted-foreground")}
              >
                {overMax ? `That's more than ${formatRupiah(MAX_TOTAL)}.` : formatRupiah(amount)}
              </span>
            ) : null}
          </label>
        </div>

        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={busy || !ready}>
            {busy ? "Sending…" : initial ? "Replace my patungan" : "Start it"}
          </Button>
        </div>
      </form>
    </div>
  );
}
