"use client";

import { useState } from "react";
import Image from "next/image";
import { Check, ExternalLink, Loader2 } from "lucide-react";
import { useChannelStateContext, useChatContext } from "stream-chat-react";
import { Button } from "@/components/ui/button";
import { useMyConstraints } from "@/components/prefs/use-prefs";
import { postJson } from "@/lib/api";
import {
  claimedItems,
  formatRupiah,
  hasSubmitted,
  isBubbleLive,
  missingIngredients,
  patunganCovered,
  patunganShares,
  rupiahDigits,
  type CookRecipe,
  type CookSession,
  type RichBubble,
} from "@/lib/cook";
import { isSiMas } from "@/lib/si-mas";
import { formatQty, scaleAmount, scaleFactor } from "@/lib/quantity";
import { cn } from "@/lib/utils";
import { IngredientPicker } from "./ingredient-picker";
import { PatunganDialog } from "./patungan-dialog";
import { nameOf, useCookSession, useIngredientCatalog } from "./use-cook";
import { useClaimUnlock } from "./use-unlocked-recipes";

// ---------------------------------------------------------------------------
// Si Mas's messages, as the room's controls
// ---------------------------------------------------------------------------
// There is no cook panel. The checklist, the progress and every button live
// here, inside the bubble Si Mas posted at that moment — so the room reads as
// one conversation rather than a chat with a dashboard bolted above it.
//
// A bubble holds no state. It knows *which* moment it is (`bubble.kind`) and
// reads the rest live off the channel, which is why ticking an item updates
// every member's copy over the socket that's already open, and why there is
// only ever one answer to "what's left to buy".
//
// Nothing here writes channel data — it posts to the API, like the panel did,
// and couldn't write it anyway: no browser role holds a channel-update grant
// (src/server/stream.ts).
export function CookBubble({ bubble }: { bubble: RichBubble }) {
  const { channel, members } = useChannelStateContext();
  const { client } = useChatContext();
  const session = useCookSession(channel);
  const catalog = useIngredientCatalog();
  // Their standing profile, for pre-filling the reconfirm. Cached across every
  // bubble in the timeline (see useMyConstraints) — this mounts once per Si Mas
  // message on screen.
  const profile = useMyConstraints();
  const [picking, setPicking] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const meId = client.userID ?? "";

  // Mirrors joinedMemberIds (src/server/group-channel.ts), Si Mas included: he
  // is a member of every group so he can be `@`-ed, and he has no fridge. Left
  // in, this would read "2 of 3 answered — waiting on Si Mas" forever.
  const memberMap = members ?? channel.state.members;
  const joined = Object.entries(memberMap)
    .filter(
      ([uid, member]) =>
        (!member?.invited || Boolean(member?.invite_accepted_at)) && !isSiMas(uid),
    )
    .map(([uid]) => uid);

  // Mirrors requireDriver in src/server/cook.ts: the host runs the room while
  // they're in it, and if they've left, whoever is still here can. This copy
  // only decides whether to draw a button — the server is the gate.
  const hostId = channel.data?.created_by?.id;
  const canDrive = !hostId || !joined.includes(hostId) || hostId === meId;

  // Spent bubbles are the record of what happened — this is the whole UI, so
  // the timeline is also the history. They keep their words and lose their
  // buttons.
  const live = isBubbleLive(session, bubble);

  const post = async (path: string, body?: unknown) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/groups/${channel.id}/cook/${path}`, body);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const name = (id: string) => nameOf(catalog, id);
  const memberName = (uid: string) => memberMap[uid]?.user?.name ?? "someone";
  const shared = { session, live, canDrive, busy, post, name, meId, memberName };
  // The picker states this member's diet back to them and sends whatever is on
  // screen, so it must not open before we know what that is — see
  // useMyConstraints. Resolves in the time it takes to render the timeline, and
  // to DEFAULT_PREFS even if the request fails, so this is not a state anyone
  // sits in.
  const ready = profile !== null;

  return (
    <>
      {/* ps-10 clears the avatar column the SDK reserves beside an incoming
          bubble — a 32px avatar and its 8px gap — so this lines up with the
          real bubbles above and below it rather than hanging off the side. */}
      <div className="ps-10 pb-1">
        <div
          className={cn(
            "max-w-[85%] space-y-2 rounded-2xl rounded-tl-md border border-border bg-card p-3",
            !live && "opacity-60",
          )}
        >
          {bubble.kind === "pantry" ? (
            <PantryBubble
              {...shared}
              joined={joined}
              ready={ready}
              onPick={() => setPicking(true)}
            />
          ) : bubble.kind === "shopping" ? (
            <ShoppingBubble {...shared} onSplit={() => setSplitting(true)} />
          ) : bubble.kind === "cooking" ? (
            <CookingBubble {...shared} />
          ) : bubble.kind === "patungan" ? (
            <PatunganBubble {...shared} bubble={bubble} onEdit={() => setSplitting(true)} />
          ) : (
            <RevealBubble
              {...shared}
              dish={bubble.dish}
              channelId={channel.id}
              eaters={joined.length}
            />
          )}

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>
      </div>

      {picking && profile ? (
        <IngredientPicker
          catalog={catalog}
          initial={session.pantry[meId] ?? []}
          // Tonight's answer if they've already given one, else their standing
          // profile, else the permissive defaults. The order matters: someone
          // reopening the picker to fix their fridge must not find the diet
          // they just corrected quietly reset to what their account says.
          initialConstraints={session.constraints?.[meId] ?? profile}
          onClose={() => setPicking(false)}
          onSubmit={(ingredients, constraints) =>
            postJson(`/api/groups/${channel.id}/cook/pantry`, {
              ingredients,
              diet: constraints.diet,
              avoid: constraints.avoid,
            })
          }
        />
      ) : null}

      {splitting ? (
        <PatunganDialog
          shopping={missingIngredients(session)}
          // Their own claims aren't a conflict — opening replaces their bill
          // rather than adding a second (see `claimedItems`).
          claimed={claimedItems(session, meId)}
          memberName={memberName}
          name={name}
          initial={session.patungan?.[meId] ?? null}
          onClose={() => setSplitting(false)}
          onSubmit={(items, split, total) =>
            postJson(`/api/groups/${channel.id}/cook/patungan`, { items, split, total })
          }
        />
      ) : null}
    </>
  );
}

type BubbleProps = {
  session: CookSession;
  live: boolean;
  canDrive: boolean;
  busy: boolean;
  post: (path: string, body?: unknown) => Promise<void>;
  name: (id: string) => string;
  meId: string;
  /** A member's display name, or "someone" — they may have left. */
  memberName: (uid: string) => string;
};

// ---------------------------------------------------------------------------
// waiting_inputs
// ---------------------------------------------------------------------------

function PantryBubble({
  session,
  live,
  canDrive,
  busy,
  post,
  name,
  meId,
  memberName,
  joined,
  ready,
  onPick,
}: BubbleProps & {
  joined: string[];
  /** Their stored prefs have loaded, so the picker can state them accurately. */
  ready: boolean;
  onPick: () => void;
}) {
  const answered = joined.filter((uid) => hasSubmitted(session, uid));
  const waitingOn = joined
    .filter((uid) => !hasSubmitted(session, uid))
    .map((uid) => memberName(uid));
  const mine = session.pantry[meId];

  return (
    <>
      <p className="text-sm font-medium">What&rsquo;s in your fridge?</p>
      <p className="text-xs text-muted-foreground">
        Tell me what you&rsquo;ve already got and I&rsquo;ll set you a challenge from it.
      </p>

      {!live ? null : waitingOn.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          <span className="text-foreground">
            {answered.length} of {joined.length}
          </span>{" "}
          answered — waiting on {listOf(waitingOn)}.
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 aria-hidden className="size-3 animate-spin" />
          Everyone&rsquo;s in — finding you something to make.
        </p>
      )}

      {mine ? (
        <p className="text-xs text-muted-foreground">
          You have: <span className="text-foreground">{mine.map(name).join(", ")}</span>
        </p>
      ) : null}

      {live ? (
        <Actions>
          <Button
            size="xs"
            variant={mine ? "outline" : "default"}
            disabled={!ready}
            onClick={onPick}
          >
            {mine ? "Change my list" : "Add what I have"}
          </Button>
          {canDrive ? (
            <>
              {/* The gate waits on people, and people wander off. */}
              <Button size="xs" variant="outline" disabled={busy} onClick={() => post("advance")}>
                Go with what we have
              </Button>
              <Cancel busy={busy} post={post} />
            </>
          ) : null}
        </Actions>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// waiting_ingredients — the challenge
// ---------------------------------------------------------------------------

function ShoppingBubble({
  session,
  live,
  canDrive,
  busy,
  post,
  name,
  meId,
  onSplit,
}: BubbleProps & { onSplit: () => void }) {
  const missing = missingIngredients(session);
  const got = new Set(session.got);
  const myBill = session.patungan?.[meId];

  return (
    <>
      <p className="text-sm font-medium">Get these between you</p>
      <p className="text-xs text-muted-foreground">
        I&rsquo;m not telling you what it&rsquo;s for — that&rsquo;s the game. You&rsquo;ll find
        out when you&rsquo;re done.
      </p>

      <ul className="space-y-0.5">
        {missing.map((id) => {
          const ticked = got.has(id);
          return (
            <li key={id}>
              <button
                type="button"
                aria-pressed={ticked}
                disabled={busy || !live}
                onClick={() => post("checklist", { ingredient: id, got: !ticked })}
                className="flex w-full items-center gap-2 rounded-md py-0.5 text-left text-xs transition-colors hover:bg-muted disabled:hover:bg-transparent"
              >
                <span
                  className={cn(
                    "grid size-4 shrink-0 place-items-center rounded border",
                    ticked ? "border-primary bg-primary text-primary-foreground" : "border-input",
                  )}
                >
                  {ticked ? <Check aria-hidden className="size-2.5" /> : null}
                </span>
                <span className={cn("min-w-0 truncate", ticked && "text-muted-foreground line-through")}>
                  {name(id)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {live ? (
        <>
          <p className="text-[11px] text-muted-foreground">
            {got.size} of {missing.length} got
          </p>
          <Actions>
            {/* Not behind `canDrive`: a patungan is a member's own money, not a
                move of the room. Anyone can put one up. */}
            <Button size="xs" variant="outline" disabled={busy} onClick={onSplit}>
              {myBill ? "Change my patungan" : "Patungan"}
            </Button>
            {canDrive ? (
              <>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => post("reroll")}>
                  Different challenge
                </Button>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => post("advance")}>
                  Start cooking anyway
                </Button>
                <Cancel busy={busy} post={post} />
              </>
            ) : null}
          </Actions>
        </>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// cooking
// ---------------------------------------------------------------------------

function CookingBubble({ session, live, canDrive, busy, post, name }: BubbleProps) {
  return (
    <>
      <p className="text-sm font-medium">Cook it.</p>
      <p className="text-xs text-muted-foreground">
        No recipe, no method — work it out between you. I&rsquo;ll tell you what you were aiming at
        when you&rsquo;re done.
      </p>
      {session.dish ? (
        <p className="text-xs text-muted-foreground">
          You&rsquo;re working with:{" "}
          <span className="text-foreground">{session.dish.ingredients.map(name).join(", ")}</span>
        </p>
      ) : null}
      {live && canDrive ? (
        <Actions>
          <Button size="xs" disabled={busy} onClick={() => post("advance")}>
            We&rsquo;re done
          </Button>
          <Cancel busy={busy} post={post} />
        </Actions>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// patungan — the money half, and no part of the state machine
// ---------------------------------------------------------------------------

/**
 * "Budi's buying the chicken — who's in?"
 *
 * The one bubble that outlives its step: it stays live while the *bill* is open
 * rather than while the room is shopping (`isBubbleLive`), so it keeps its
 * buttons through cooking and dinner — which is when people actually settle up.
 *
 * It draws `items`, `split` and `total` from the bubble and the shares from the
 * session, which is not an inconsistency but the split that makes a closed bill
 * still readable: the first three can never change, and only the shares move.
 * See RichBubble.
 */
function PatunganBubble({
  session,
  live,
  busy,
  post,
  name,
  meId,
  memberName,
  bubble,
  onEdit,
}: BubbleProps & {
  bubble: Extract<RichBubble, { kind: "patungan" }>;
  onEdit: () => void;
}) {
  const bill = session.patungan?.[bubble.by];
  const mine = bubble.by === meId;
  const equal = bubble.split === "equal";

  // Shares only exist while the bill does. A closed one keeps its words and
  // loses its column — the same bargain every spent bubble here makes.
  const shares = bill ? patunganShares(bill) : {};
  const iAmIn = bill !== undefined && meId in bill.in;
  const covered = bill ? patunganCovered(bill) : 0;
  const short = bubble.total - covered;

  return (
    <>
      <p className="text-sm font-medium">
        {mine ? "Your patungan" : `${memberName(bubble.by)}'s patungan`}
      </p>
      <p className="text-xs text-muted-foreground">
        {mine ? "You're" : `${memberName(bubble.by)} is`} getting{" "}
        <span className="text-foreground">{bubble.items.map(name).join(", ")}</span> —{" "}
        <span className="text-foreground">{formatRupiah(bubble.total)}</span>.{" "}
        {equal ? "Split evenly between whoever's in." : "Put in what you like."}
      </p>

      {Object.keys(shares).length > 0 ? (
        <ul className="space-y-0.5 border-t border-border pt-1.5">
          {Object.entries(shares).map(([uid, amount]) => (
            <li key={uid} className="flex items-baseline justify-between gap-2 text-xs">
              <span className="min-w-0 truncate text-muted-foreground">
                {uid === meId ? "You" : memberName(uid)}
                {uid === bubble.by ? <span className="opacity-60"> · buying</span> : null}
              </span>
              {/* Tabular figures so a column of rupiah lines up on its digits
                  rather than wobbling on the width of a 1. */}
              <span className="shrink-0 font-medium tabular-nums">{formatRupiah(amount)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {/* Only `free` can fail to add up. An equal split always sums to the total
          by construction, so a "0 short" line there would be noise that never
          changes — see `patunganCovered`. */}
      {live && !equal ? (
        <p className="text-[11px] text-muted-foreground">
          {short > 0
            ? `${formatRupiah(covered)} in — ${formatRupiah(short)} to go.`
            : short < 0
              ? `${formatRupiah(covered)} in — ${formatRupiah(-short)} over. Rezeki.`
              : "That's the lot covered."}
        </p>
      ) : null}

      {!live ? (
        <p className="text-[11px] text-muted-foreground">This patungan is closed.</p>
      ) : mine ? (
        <Actions>
          {!equal ? <ChipIn bubble={bubble} busy={busy} post={post} mine={bill?.in[meId]} /> : null}
          <Button size="xs" variant="outline" disabled={busy} onClick={onEdit}>
            Change
          </Button>
          {/* Not "I'm out": you can't leave your own bill, because you're the
              one at the till. Calling it off is the only exit. */}
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => post("patungan/close")}>
            Call it off
          </Button>
        </Actions>
      ) : (
        <Actions>
          {equal ? (
            <Button
              size="xs"
              variant={iAmIn ? "outline" : "default"}
              disabled={busy}
              onClick={() => post("patungan/in", { by: bubble.by, amount: iAmIn ? null : 0 })}
            >
              {iAmIn ? "I'm out" : "I'm in"}
            </Button>
          ) : (
            <>
              <ChipIn bubble={bubble} busy={busy} post={post} mine={bill?.in[meId]} />
              {iAmIn ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => post("patungan/in", { by: bubble.by, amount: null })}
                >
                  I&rsquo;m out
                </Button>
              ) : null}
            </>
          )}
        </Actions>
      )}
    </>
  );
}

/**
 * Naming your own number, inline — the whole of the `free` split.
 *
 * In the bubble rather than behind a dialog because it is one number and people
 * revise it: "20k… ah, make it 25". A modal per adjustment would cost three taps
 * to change a digit.
 */
function ChipIn({
  bubble,
  busy,
  post,
  mine,
}: Pick<BubbleProps, "busy" | "post"> & {
  bubble: Extract<RichBubble, { kind: "patungan" }>;
  /** What they've already put in, if anything. */
  mine: number | undefined;
}) {
  const [draft, setDraft] = useState(mine !== undefined ? String(mine) : "");
  const amount = draft === "" ? 0 : Number(draft);

  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (amount > 0) void post("patungan/in", { by: bubble.by, amount });
      }}
    >
      <span className="text-xs text-muted-foreground">Rp</span>
      <input
        // Digits only, and `inputMode` rather than `type="number"`: this wants
        // the phone's number pad, not a spinner that a scroll can nudge.
        inputMode="numeric"
        aria-label="What you're putting in"
        placeholder="0"
        value={draft}
        onChange={(event) => setDraft(rupiahDigits(event.target.value))}
        className="h-6 w-20 rounded-md border border-input bg-transparent px-1.5 text-xs tabular-nums outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
      />
      <Button size="xs" type="submit" disabled={busy || amount <= 0 || amount === mine}>
        {mine === undefined ? "Put in" : "Change"}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// finished — the reveal
// ---------------------------------------------------------------------------

// The one bubble that renders its own data rather than the session's: a reset
// clears `session.reveal`, and a group should still be able to scroll back next
// week and see what they made.
/**
 * How much to buy, for the number of people actually eating.
 *
 * `eaters` is the joined members minus Si Mas (he has no fridge and eats
 * nothing — src/lib/si-mas.ts), which is the same list every other gate in the
 * room counts.
 *
 * The recipe's own portions are the divisor, so this only appears when the
 * author said something we could read as a headcount: "6 porsi" scales, "35
 * pcs" is a count of otak-otak and does not (db/schema.surql). When it can't
 * scale, the author's own line stays and nothing is invented — which is why
 * this returns null rather than falling back to x1.
 *
 * Amounts are scaled, never the wording: "secukupnya" is right at any
 * headcount and passes through untouched.
 */
function ScaledAmounts({
  dish,
  eaters,
  name,
}: {
  dish: CookRecipe;
  eaters: number;
  name: (id: string) => string;
}) {
  const factor = scaleFactor(dish.baseServings ?? null, eaters);
  const amounts = dish.amounts ?? [];
  if (factor === null || amounts.length === 0) return null;

  // Nothing to say when the recipe already serves exactly this many.
  const scaled = amounts.filter((amount) => amount.qty !== null || amount.toTaste);
  if (scaled.length === 0) return null;

  return (
    <details className="pt-1">
      <summary className="cursor-pointer list-none text-[11px] text-primary hover:underline">
        Buat {eaters} orang
        {factor === 1 ? "" : ` — takarannya ${factor > 1 ? "dinaikkan" : "diturunkan"}`}
      </summary>
      <ul className="mt-1 space-y-0.5">
        {scaled.map((amount) => (
          <li key={amount.ingredient} className="flex gap-1.5 text-[11px]">
            <span className="text-muted-foreground">{formatQty(scaleAmount(amount, factor))}</span>
            <span className="min-w-0 flex-1 truncate">{name(amount.ingredient)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[10px] text-muted-foreground">
        Dihitung dari {dish.servings} punya penulisnya. Cara masaknya tetap di resep aslinya.
      </p>
    </details>
  );
}

function RevealBubble({
  live,
  canDrive,
  busy,
  post,
  name,
  dish,
  channelId,
  eaters,
}: BubbleProps & { dish: CookRecipe; channelId: string | undefined; eaters: number }) {
  // Seeing the reveal is what earns the dish, so this is where it's claimed —
  // for me, by me. Gated on `live` rather than on the bubble existing: a spent
  // reveal is last week's history, and scrolling past it must not re-award
  // anything (nor could it — the server reads the room's *current* session).
  //
  // Which does mean a member who never opens the group before the host clears
  // the table doesn't get it. That is the accepted edge of everyone claiming
  // their own; the alternative was the server writing rows as people who never
  // asked it to.
  useClaimUnlock(channelId, live);

  return (
    <>
      <p className="text-sm font-medium">You were making…</p>
      <div className="flex gap-2.5">
        {dish.image ? (
          <Image
            src={dish.image}
            alt=""
            width={56}
            height={56}
            className="size-14 shrink-0 rounded-md object-cover"
            // Cookpad serves these at a fixed crop already; no round trip
            // through our optimizer for a 56px thumbnail.
            unoptimized
            referrerPolicy="no-referrer"
          />
        ) : null}
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-sm font-semibold">{dish.title}</p>
          {dish.servings ? (
            <p className="text-[11px] text-muted-foreground">{dish.servings}</p>
          ) : null}
          <ScaledAmounts dish={dish} eaters={eaters} name={name} />
          {dish.url ? (
            // We index recipes; we don't store the method (docs/data.md). This
            // link is the only place the real thing lives — and now that the
            // game is over, the fun is comparing.
            <a
              href={dish.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
            >
              How it was meant to go
              <ExternalLink aria-hidden className="size-2.5" />
            </a>
          ) : null}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">How close did you get?</p>
      {live && canDrive ? (
        <Actions>
          <Button size="xs" disabled={busy} onClick={() => post("reset")}>
            Cook something else
          </Button>
        </Actions>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// pieces
// ---------------------------------------------------------------------------

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap gap-1.5 pt-0.5">{children}</div>;
}

function Cancel({ busy, post }: Pick<BubbleProps, "busy" | "post">) {
  return (
    <Button size="xs" variant="ghost" disabled={busy} onClick={() => post("reset")}>
      Cancel
    </Button>
  );
}

function listOf(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "nobody";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
