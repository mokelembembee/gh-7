"use client";

// ---------------------------------------------------------------------------
// Onboarding — asking a cook who they are, once
// ---------------------------------------------------------------------------
// This fills in `user.prefs` (db/schema.surql), which until now nothing in the
// app could write, so every account sat permanently on DEFAULT_PREFS.
//
// It is a CONVENIENCE, not a safety gate, and the whole shape of the screen
// follows from that. What actually keeps a dish off someone's table is the
// reconfirm inside the cook picker (../chat/ingredient-picker.tsx): it is
// inline in a step you cannot skip and still cook, it is answered by each
// member for themselves, and it is about tonight. This is here so that answer
// arrives pre-filled instead of blank every single time.
//
// Which is why Skip is a real button rather than a dark-pattern "not now". A
// wall in front of a brand-new account buys nothing — the person who clicks
// through it at random is worse than the one who skipped honestly, because now
// there is a wrong diet on file and nobody knows it is wrong.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIngredientCatalog } from "@/components/chat/use-cook";
import { NAV_FORWARD } from "@/components/route-swap";
import { ScreenSwap } from "@/components/screen-transition";
import { DEFAULT_PREFS, type Diet, type Prefs } from "@/lib/search";
import { cn } from "@/lib/utils";
import {
  DIET_OPTIONS,
  REGION_OPTIONS,
  SKILL_OPTIONS,
  putPrefs,
  skipOnboarding,
  usePrefs,
  type CatalogTool,
} from "./use-prefs";

const STEPS = ["diet", "avoid", "skill", "kit", "region"] as const;
type Step = (typeof STEPS)[number];

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent py-2 pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function Onboarding() {
  const router = useRouter();
  const { data, error: loadError } = usePrefs();
  const [step, setStep] = useState(0);
  // Which way the last move went. Recorded here rather than worked back out of
  // the step number, because the two buttons that move it already know — and an
  // answer that is simply told to us cannot disagree with the one on screen.
  const [back, setBack] = useState(false);
  const go = (delta: 1 | -1) => {
    setBack(delta < 0);
    setStep((n) => n + delta);
  };
  const [draft, setDraft] = useState<Prefs | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // One-shot seed from the server's copy. Re-editing later (a settings screen
  // reusing this) starts from what they last said, not from the defaults.
  const prefs = draft ?? data?.prefs ?? null;
  const set = (patch: Partial<Prefs>) =>
    setDraft({ ...(prefs ?? DEFAULT_PREFS), ...patch });

  // Forward on both doors. Skip is not a retreat — it answers the question and
  // moves on into the app, same as Done.
  const leave = () => router.replace("/chat", { transitionTypes: NAV_FORWARD });

  const finish = async () => {
    if (busy || !prefs) return;
    setBusy(true);
    setError(null);
    try {
      await putPrefs(prefs);
      leave();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that.");
      setBusy(false);
    }
  };

  const skip = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await skipOnboarding();
      leave();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that.");
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <main className="grid h-full place-items-center p-5">
        <div className="space-y-3 text-center">
          <p className="text-sm text-muted-foreground">{loadError}</p>
          <Button size="sm" variant="outline" onClick={leave}>
            Skip for now
          </Button>
        </div>
      </main>
    );
  }

  if (!data || !prefs) {
    return (
      <main className="grid h-full place-items-center p-5">
        <p className="text-sm text-muted-foreground">One moment…</p>
      </main>
    );
  }

  const current: Step = STEPS[step];
  const last = step === STEPS.length - 1;

  return (
    <main className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-2 px-2">
        {step > 0 ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Back"
            className="opacity-50"
            onClick={() => go(-1)}
          >
            <ArrowLeft aria-hidden />
          </Button>
        ) : (
          <span className="size-7" />
        )}
        <div
          className="flex flex-1 gap-1"
          role="progressbar"
          aria-valuenow={step + 1}
          aria-valuemin={1}
          aria-valuemax={STEPS.length}
          aria-label={`Step ${step + 1} of ${STEPS.length}`}
        >
          {STEPS.map((name, i) => (
            <span
              key={name}
              className={cn("h-1 flex-1 rounded-full", i <= step ? "bg-primary" : "bg-muted")}
            />
          ))}
        </div>
        <Button size="sm" variant="ghost" disabled={busy} onClick={skip}>
          Skip
        </Button>
      </header>

      {/* Only the question travels. The progress bar above and Next below are
          the frame you are answering *inside*, and a wizard whose chrome slides
          out from under its own progress bar is just five pages wearing a hat.
          Each step keeps its own scrolling, which is why the padding rides on
          the screens rather than on the box holding them. */}
      <ScreenSwap
        id={current}
        back={back}
        className="min-h-0 flex-1"
        screenClassName="overflow-y-auto px-4 pb-4"
      >
        {current === "diet" ? (
          <DietStep value={prefs.diet} onChange={(diet) => set({ diet })} />
        ) : current === "avoid" ? (
          <AvoidStep value={prefs.avoid} onChange={(avoid) => set({ avoid })} />
        ) : current === "skill" ? (
          <SkillStep value={prefs.skillLevel} onChange={(skillLevel) => set({ skillLevel })} />
        ) : current === "kit" ? (
          <KitStep tools={data.tools} value={prefs.tools} onChange={(tools) => set({ tools })} />
        ) : (
          <RegionStep value={prefs.region} onChange={(region) => set({ region })} />
        )}
      </ScreenSwap>

      <footer className="shrink-0 space-y-2 border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <Button
          className="w-full"
          disabled={busy}
          onClick={() => (last ? finish() : go(1))}
        >
          {busy ? "Saving…" : last ? "Done" : "Next"}
        </Button>
      </footer>
    </main>
  );
}

// ---------------------------------------------------------------------------
// steps
// ---------------------------------------------------------------------------

function Step({
  title,
  blurb,
  children,
}: {
  title: string;
  blurb: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 pt-1">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">{blurb}</p>
      </div>
      {children}
    </section>
  );
}

/** A radio row. `aria-pressed` rather than a real radio: these are big targets. */
function Choice({
  on,
  label,
  hint,
  onClick,
}: {
  on: boolean;
  label: string;
  hint?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors",
        on ? "border-primary bg-primary/5" : "border-border hover:bg-muted",
      )}
    >
      <span
        className={cn(
          "grid size-4 shrink-0 place-items-center rounded-full border",
          on ? "border-primary bg-primary text-primary-foreground" : "border-input",
        )}
      >
        {on ? <Check aria-hidden className="size-2.5" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
    </button>
  );
}

function DietStep({ value, onChange }: { value: Diet; onChange: (diet: Diet) => void }) {
  return (
    <Step
      title="What do you eat?"
      blurb="This one filters rather than nudges — you'll never be handed a dish you can't eat, however well it scores on everything else."
    >
      <div className="space-y-2">
        {DIET_OPTIONS.map((option) => (
          <Choice
            key={option.value}
            on={value === option.value}
            label={option.label}
            hint={option.hint}
            onClick={() => onChange(option.value)}
          />
        ))}
      </div>
      {/* The group rule, said out loud here rather than discovered later. It is
          the surprising half of `pooledPrefs` and the one a cook should know
          before it starts deciding what four friends have for dinner. */}
      <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
        A group cooks one dish, so the strictest diet in the room wins. You can
        change this for a single cook when you tell Si Mas what&rsquo;s in your fridge —
        handy if you&rsquo;d rather not have everyone else cook vegan tonight.
      </p>
    </Step>
  );
}

function AvoidStep({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const catalog = useIngredientCatalog();
  const [query, setQuery] = useState("");

  const all = [...(catalog?.values() ?? [])];
  const needle = query.trim().toLowerCase();
  const hits = needle
    ? all.filter(
        (item) =>
          item.name.toLowerCase().includes(needle) ||
          item.aliases.some((alias) => alias.toLowerCase().includes(needle)),
      )
    : [];

  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((other) => other !== id) : [...value, id]);

  return (
    <Step
      title="Anything you can't have?"
      blurb="Allergies, or things you simply won't eat. Excluded outright, never just ranked down."
    >
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <input
          className={fieldClasses}
          placeholder="Search — udang, kacang, santan…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {value.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {value.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => toggle(id)}
              className="flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1 text-xs text-destructive"
            >
              {catalog?.get(id)?.name ?? id}
              <X aria-hidden className="size-3 opacity-70" />
              <span className="sr-only">Remove</span>
            </button>
          ))}
        </div>
      ) : null}

      {catalog === null ? (
        <p className="text-sm text-muted-foreground">Loading ingredients…</p>
      ) : needle && hits.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing matching “{query.trim()}”. We can only exclude ingredients in our catalog — try
          another spelling.
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {hits.slice(0, 30).map((item) => {
            const on = value.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(item.id)}
                className={cn(
                  "flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                  on
                    ? "border-destructive bg-destructive/10 text-destructive"
                    : "border-border hover:bg-muted",
                )}
              >
                {on ? <Check aria-hidden className="size-3" /> : null}
                {item.name}
              </button>
            );
          })}
        </div>
      )}

      {!needle && value.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing? Leave it empty — most people do. You&rsquo;ll be asked again each time you cook,
          so a guest&rsquo;s allergy never has to live on your account.
        </p>
      ) : null}
    </Step>
  );
}

function SkillStep({ value, onChange }: { value: number; onChange: (level: number) => void }) {
  return (
    <Step
      title="How much cooking have you done?"
      blurb="Nothing harder than this gets suggested. Cooking with friends, we go by whoever's most confident — so a beginner in a group still gets to make the good stuff."
    >
      <div className="space-y-2">
        {SKILL_OPTIONS.map((option) => (
          <Choice
            key={option.value}
            on={value === option.value}
            label={option.label}
            hint={option.hint}
            onClick={() => onChange(option.value)}
          />
        ))}
      </div>
    </Step>
  );
}

/**
 * The one step where "skip" and "none" must not collapse into each other.
 *
 * `Prefs.tools` keeps null ("hasn't told us" — don't filter) apart from []
 * ("owns none of them" — drop every oven dish), so this offers both answers as
 * separate buttons rather than reading an empty selection as either. Getting it
 * wrong in the [] direction silently deletes a third of the catalog from
 * someone who just wanted to get on with it.
 */
function KitStep({
  tools,
  value,
  onChange,
}: {
  tools: CatalogTool[];
  value: string[] | null;
  onChange: (tools: string[] | null) => void;
}) {
  const declared = value !== null;
  const toggle = (id: string) => {
    const owned = value ?? [];
    onChange(owned.includes(id) ? owned.filter((other) => other !== id) : [...owned, id]);
  };

  return (
    <Step
      title="Got any of these?"
      blurb="Only the kit a recipe is genuinely stuck without — no one needs telling they need a knife. Most dishes need none of it."
    >
      <div className="space-y-2">
        {tools.map((tool) => {
          const on = value?.includes(tool.id) ?? false;
          return (
            <Choice
              key={tool.id}
              on={on}
              label={tool.name}
              hint={tool.whyRequired}
              onClick={() => toggle(tool.id)}
            />
          );
        })}
      </div>

      <div className="flex items-center gap-2 pt-1">
        <Button
          size="sm"
          variant={value?.length === 0 ? "default" : "outline"}
          onClick={() => onChange([])}
        >
          None of them
        </Button>
        <Button
          size="sm"
          variant={declared ? "ghost" : "default"}
          onClick={() => onChange(null)}
        >
          Rather not say
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {declared
          ? value.length === 0
            ? "Nothing that needs equipment will be suggested."
            : "Dishes needing anything else are out."
          : "We won't filter on equipment at all — you might get the odd dish you can't quite make."}
      </p>
    </Step>
  );
}

function RegionStep({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (region: string | undefined) => void;
}) {
  return (
    <Step
      title="Where are you cooking?"
      blurb="We push what your local markets have too much of — which is cheap because it's about to go to waste, and the whole point of this app."
    >
      <div className="space-y-2">
        {REGION_OPTIONS.map((option) => (
          <Choice
            key={option.value}
            on={value === option.value}
            label={option.label}
            onClick={() => onChange(option.value)}
          />
        ))}
        <Choice
          on={value === undefined}
          label="Somewhere else"
          hint="We'll go on your kitchen alone — no local glut to work from"
          onClick={() => onChange(undefined)}
        />
      </div>
    </Step>
  );
}
