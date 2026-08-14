"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api";
import { REGION_OPTIONS } from "@/components/prefs/use-prefs";
import { formatRupiah, rupiahDigits, type PatunganSplit } from "@gh7/core/cook";
import { cn } from "@/lib/utils";

/** What the room's region is asking per kilo — see `shoppingQuotes`. */
type Quotes = { region: string | null; quotes: Record<string, number> };

// Matches MAX_PATUNGAN_TOTAL in src/server/cook.ts, which is the real gate —
// this copy exists so the form can say so before the request fails.
const MAX_TOTAL = 100_000_000;

const fieldClasses =
  "h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs tabular-nums outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50";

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
 * Three questions, one card, and they're in the order you'd actually answer them
 * at the market: what am I getting, how are we splitting it, what did it come to.
 *
 * A bubble rather than the modal this used to be. Opening a bill is a thing you
 * say to the room, not a settings screen you visit — and the room's own answer
 * (`items`, `split`, `total`) lands as a bubble two taps later, so composing it
 * anywhere but the timeline made the money the one part of this app that stepped
 * outside the conversation to happen. It also means the thing you are costing —
 * the shopping list in the bubble directly above — stays on screen while you
 * cost it, which the modal covered up at exactly the wrong moment.
 *
 * The item list is the room's shopping list and nothing else — a patungan is for
 * the things the group already agreed it needs, so there is no free-text field
 * here to buy something nobody asked for. Items another member has already put a
 * bill up for are shown, greyed, with their name on: **one item, one buyer**
 * (see `claimedItems`), and the useful thing to say about a taken item is who
 * took it, not to hide it and let two people wonder why the chicken vanished.
 */
export function PatunganForm({
  channelId,
  shopping,
  claimed,
  memberName,
  name,
  initial,
  onClose,
  onSubmit,
}: {
  channelId: string | undefined;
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
  const [rates, setRates] = useState<Quotes | null>(null);

  // Fetched when the form opens rather than carried on the bubble: a going rate
  // is only true at the moment it is read, and the form is the only thing that
  // asks. A failure here is silent and lands as "no quotes" — this is a nicety
  // beside the field, and a room whose vendors are unreachable can still put a
  // bill up, which is what the buyer actually came to do.
  useEffect(() => {
    if (!channelId) return;
    let alive = true;
    apiFetch<Quotes>(`/api/chat/groups/${channelId}/cook/quotes`)
      .then((found) => alive && setRates(found))
      .catch(() => alive && setRates({ region: null, quotes: {} }));
    return () => {
      alive = false;
    };
  }, [channelId]);

  // Kept from the modal even though nothing is trapped here any more: this is a
  // half-filled form you can change your mind about, and Escape is what people
  // already press to drop one. It closes a card rather than a screen now, which
  // is a smaller promise and an easier one to keep.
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

  // How many of the room's items the region's vendors actually sell. Usually
  // some and rarely all — a shopping list is bought wherever it gets bought.
  const quoted = Object.keys(rates?.quotes ?? {}).length;
  // The room's region in the words the vendor form used to set it. Falls back to
  // the raw operational string rather than hiding the line: an unmapped region
  // means someone added a third market and forgot this list, and "Harga SURABAYA"
  // is ugly but true, where saying nothing would quietly drop real prices.
  const regionLabel =
    REGION_OPTIONS.find((option) => option.value === rates?.region)?.label ?? rates?.region ?? "";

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
    // The same card every Myster bubble wears (cook-bubble.tsx), because that is
    // what this is now — his side of the room asking you three questions.
    <form
      aria-label="Start a patungan"
      className="space-y-3 rounded-2xl rounded-tl-md border border-border bg-card p-3"
      onSubmit={submit}
    >
      <div className="space-y-1">
        <p className="text-sm font-medium">Patungan</p>
        <p className="text-xs text-muted-foreground">
          You buy it, the group chips in. Nothing is paid here — I just keep the tally.
        </p>
      </div>

      <section className="space-y-1.5">
        <h3 className="text-xs font-medium">What are you getting?</h3>
        <div className="flex flex-wrap gap-1.5">
          {shopping.map((id) => {
            const by = claimed.get(id);
            const on = picked.includes(id);
            const rate = rates?.quotes[id];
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
                {by ? <span className="opacity-70">· {memberName(by)}</span> : null}
                {/* The going rate, where the room is — a real number off a real
                    vendor's listing (`shoppingQuotes`), and per kilo because
                    that is the only unit it is true in. Absent, not zero, for
                    anything the region's shops aren't holding: most of a
                    shopping list is bought somewhere that never listed it. */}
                {rate !== undefined ? (
                  <span className="opacity-70 tabular-nums">· ~{formatRupiah(rate)}/kg</span>
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-1.5">
        <h3 className="text-xs font-medium">How are you splitting it?</h3>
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
        <span className="text-xs font-medium">What did it come to?</span>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Rp</span>
          {/* No autoFocus, unlike the modal this was: the total is the last of
              the three questions, and focusing it inline would scroll the room
              past the other two and open the number pad over the shopping list
              you came here to read. */}
          <input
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
            className={cn(
              "block text-[11px]",
              overMax ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {overMax ? `That's more than ${formatRupiah(MAX_TOTAL)}.` : formatRupiah(amount)}
          </span>
        ) : null}
        {/* Where those numbers came from, and — just as important — what they
            are not. The quotes are the region's vendors; the total is this
            buyer's trip, and only they were standing at the till. Saying so is
            what keeps the chips a reference rather than a promise the app
            can't keep. Shown only when there was actually something to quote. */}
        {quoted > 0 ? (
          <span className="block text-[11px] text-muted-foreground">
            Harga {regionLabel} dari vendor yang lagi jualan. Totalnya kamu yang isi — cuma kamu
            yang ke pasar.
          </span>
        ) : null}
      </label>

      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      <div className="flex gap-1 pt-0.5">
        <Button type="submit" size="xs" disabled={busy || !ready}>
          {busy ? "Sending…" : initial ? "Replace my patungan" : "Start it"}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
