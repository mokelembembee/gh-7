"use client";

import { useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  ShoppingBasket,
} from "lucide-react";
import { useChannelStateContext, useChatContext } from "stream-chat-react";
import { Button } from "@/components/ui/button";
import { useStockedIngredients } from "@/components/market/use-market";
import { useMyConstraints } from "@/components/prefs/use-prefs";
import { NAV_FORWARD } from "@/components/route-swap";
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
import { UserAvatar } from "./avatar";
import { IngredientPicker } from "./ingredient-picker";
import { PatunganForm } from "./patungan-form";
import { nameOf, useCookSession, useIngredientCatalog, useMyKitchen } from "./use-cook";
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
  // What they own, to start the fridge picker off with — see `initial` below.
  const kitchen = useMyKitchen();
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
  const memberImage = (uid: string) => memberMap[uid]?.user?.image;
  const shared = { session, live, canDrive, busy, post, name, meId, memberName };
  // The picker states this member's diet back to them and sends whatever is on
  // screen, so it must not open before we know what that is — see
  // useMyConstraints. Resolves in the time it takes to render the timeline, and
  // to DEFAULT_PREFS even if the request fails, so this is not a state anyone
  // sits in.
  const ready = profile !== null;

  return (
    <>
      {/* px-4 is the SDK's own `padding-inline: spacing-md` restated by value.
          Every spoken message gets that from `.str-chat__message`, which a rich
          message never renders — it replaces MessageUI outright
          (message-with-sender.tsx) — so without this Si Mas's cards would be
          the one thing in the room running flush to both bezels. Restating it
          is what keeps them in the same column as the bubbles around them; the
          old `ps-10` cleared an avatar column that no longer exists, now that
          the face sits at the head of the run instead of beside it. */}
      <div className="px-4 pb-1">
        {/* Uncapped, and the one bubble in the room that is: these are the
            room's controls rather than a line of talk, and a checklist, a
            shopping list and a recipe reveal each want the phone's full width.
            The SDK's own 400px message cap is no help and no obstacle here —
            it rides on `.str-chat__message-inner`, which a rich message never
            renders either. So the padding above is all that insets this. */}
        <div
          className={cn(
            "space-y-2 rounded-2xl rounded-tl-md border border-border bg-card p-3",
            !live && "opacity-60",
          )}
        >
          {bubble.kind === "pantry" ? (
            <PantryBubble
              {...shared}
              joined={joined}
              memberImage={memberImage}
              ready={ready}
              onPick={() => setPicking(true)}
            />
          ) : bubble.kind === "shopping" ? (
            <ShoppingBubble
              {...shared}
              eaters={joined.length}
              onSplit={() => setSplitting(true)}
            />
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

      {/* Its own bubble, directly under the one that opened it — the shopping
          list you're costing, or the bill you're replacing. Same px-4 column,
          so composing a patungan reads as the next thing said in the room
          rather than a screen the room went away to. */}
      {splitting ? (
        <div className="px-4 pb-1">
          <PatunganForm
            channelId={channel.id}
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
        </div>
      ) : null}

      {picking && profile ? (
        <IngredientPicker
          catalog={catalog}
          // Their answer if they've given one, otherwise their kitchen — the
          // Items tab already knows what they own, so the common case is
          // confirming a filled-in box rather than retyping it.
          //
          // `??`, not a merge, and the order is the point: once someone has told
          // this room what they have, that IS the answer. Folding the kitchen
          // back in on reopen would re-add the cabbage they just took off,
          // because owning a thing and bringing it tonight are different claims
          // (db/schema.surql). Same reasoning as initialConstraints below.
          //
          // Still only a starting point: it fills the box, they press the button.
          initial={session.pantry[meId] ?? kitchen ?? []}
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
  memberImage,
  joined,
  ready,
  onPick,
}: BubbleProps & {
  joined: string[];
  /** A member's photo, if their account carries one — password accounts don't. */
  memberImage: (uid: string) => string | undefined;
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
      <div className="relative h-32 bg-gradient-to-b from-sky-500 rounded-lg via-sky-200 to transparent">
        {live ? (
          <span aria-hidden className="absolute end-0 top-0 flex items-center -space-x-1.5">
            {joined.map((uid) => {
              const isIn = hasSubmitted(session, uid);
              const who = memberName(uid);
              return (
                <span
                  key={uid}
                  className="shrink-0"
                  title={isIn ? `${who} answered` : `Waiting on ${who}`}
                >
                  <UserAvatar
                    name={who}
                    image={memberImage(uid)}
                    className={cn(
                      "size-7 text-[10px] ring-2 ring-card",
                      !isIn && "opacity-40 grayscale",
                    )}
                  />
                </span>
              );
            })}
          </span>
        ) : null}
      </div>
      <p className="text-sm font-medium text-center">What&rsquo;s in your fridge?</p>
      <p className="text-xs text-muted-foreground">
        Tell me what you&rsquo;ve already got and I&rsquo;ll set you a challenge from it.
      </p>

      {/* The faces say this silently; a screen reader gets the sentence, because
          `alt=""` photos and initials read aloud as nothing and as gibberish. */}
      {live ? (
        <p className="sr-only">
          {waitingOn.length > 0
            ? `${answered.length} of ${joined.length} answered — waiting on ${listOf(waitingOn)}.`
            : "Everyone's in."}
        </p>
      ) : null}

      {live && waitingOn.length === 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 aria-hidden className="size-3 animate-spin" />
          Finding you something to make.
        </p>
      ) : null}

      {mine ? (
        <p className="text-xs text-muted-foreground">
          You have: <span className="text-foreground">{mine.map(name).join(", ")}</span>
        </p>
      ) : null}

      {live ? (
        <Actions>
          <Button className = {mine ? 'w-full' : 'w-full'}
            size="xs"
            variant={mine ? "outline" : "default"}
            disabled={!ready}
            onClick={onPick}
          >
            {mine ? "Change Items" : "Add Items"}
          </Button>

          {/*
          {canDrive ? (
            <>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => post("advance")}>
                Go with what we have
              </Button>
              <Cancel busy={busy} post={post} />
            </>
          ) : null}
           */}
        </Actions>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// waiting_ingredients — the challenge
// ---------------------------------------------------------------------------

/**
 * How many items a page of the shopping list holds.
 *
 * A bubble sits in a scrolling room, so this is not about fitting the screen —
 * it is about the list not burying the buttons under it. A 15-ingredient dish
 * (MAX_ITEMS in ingredient-picker.tsx is the pantry's cap, and a recipe can
 * ask for more) pushed "Patungan" off the bottom of the phone, which is where
 * the room's next move lives.
 */
const SHOPPING_PAGE_SIZE = 5;

function ShoppingBubble({
  session,
  live,
  busy,
  post,
  name,
  meId,
  eaters,
  onSplit,
}: BubbleProps & {
  /** Joined members minus Si Mas — the headcount `amounts` are scaled to. */
  eaters: number;
  onSplit: () => void;
}) {
  const missing = missingIngredients(session);
  const got = new Set(session.got);
  const myBill = session.patungan?.[meId];
  const [page, setPage] = useState(0);
  // What a shop near them has on the shelf right now — the whole basis for
  // offering to sell them any of this. Empty while it loads, so the buttons
  // arrive a beat after the list rather than being promised and withdrawn.
  const stocked = useStockedIngredients();

  // The same scaling the reveal does (ScaledAmounts), against the same divisor.
  // `null` when the author's serving text was never a headcount, and then every
  // quantity below falls back to their own wording — the amounts are scaled,
  // never invented.
  const factor = scaleFactor(session.dish?.baseServings ?? null, eaters);
  const amounts = new Map((session.dish?.amounts ?? []).map((a) => [a.ingredient, a]));
  const qtyOf = (id: string): string | null => {
    const amount = amounts.get(id);
    if (!amount) return null;
    const text = formatQty(factor === null ? amount : scaleAmount(amount, factor));
    return text.length > 0 ? text : null;
  };

  const pageCount = Math.max(1, Math.ceil(missing.length / SHOPPING_PAGE_SIZE));
  // Clamped on read rather than reset from an effect: a reroll swaps the dish
  // under this bubble and can leave `page` past the end of a shorter list, and
  // an effect would render one blank frame before correcting it. Ticking is
  // safe either way — `got` is a separate field, so the list a page slices
  // never shrinks under the reader as they check things off.
  const current = Math.min(page, pageCount - 1);
  const shown = missing.slice(current * SHOPPING_PAGE_SIZE, (current + 1) * SHOPPING_PAGE_SIZE);

  return (
    <>
      <p className="text-sm font-medium">Get these between you</p>
      <p className="text-xs text-muted-foreground">
        I&rsquo;m not telling you what it&rsquo;s for — that&rsquo;s the game. You&rsquo;ll find
        out when you&rsquo;re done.
      </p>

      <ul className="space-y-0.5">
        {shown.map((id) => {
          const ticked = got.has(id);
          const qty = qtyOf(id);
          return (
            // The row is the flex container, not the tick: a second control
            // cannot live inside the first, and the tick used to be the whole
            // width of the line.
            <li key={id} className="flex items-center gap-1">
              <button
                type="button"
                aria-pressed={ticked}
                disabled={busy || !live}
                onClick={() => post("checklist", { ingredient: id, got: !ticked })}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-0.5 text-left text-xs transition-colors hover:bg-muted disabled:hover:bg-transparent"
              >
                <span
                  className={cn(
                    "grid size-4 shrink-0 place-items-center rounded border",
                    ticked ? "border-primary bg-primary text-primary-foreground" : "border-input",
                  )}
                >
                  {ticked ? <Check aria-hidden className="size-2.5" /> : null}
                </span>
                {/* Ahead of the name, like the reveal's own amounts list, and
                    absent rather than "?" when the recipe's line carried no
                    number — a shopping list that invents a quantity is worse
                    than one that admits it doesn't know. */}
                {qty ? (
                  <span
                    className={cn(
                      "shrink-0 tabular-nums text-muted-foreground",
                      ticked && "line-through",
                    )}
                  >
                    {qty}
                  </span>
                ) : null}
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    ticked && "text-muted-foreground line-through",
                  )}
                >
                  {name(id)}
                </span>
              </button>
              {/* Gone once it's ticked — somebody already has the carrots, and
                  a shop still hawking them at that point is just noise. Gone on
                  a spent bubble too: that's the bargain every bubble here makes
                  (it keeps its words and loses its buttons), and last week's
                  list is a record, not an errand. */}
              {live && !ticked && stocked.has(id) ? (
                <BuyAtMarket ingredient={id} name={name(id)} />
              ) : null}
            </li>
          );
        })}
      </ul>

      {/* Navigation, not a move of the room — so unlike everything in Actions
          this is not behind `live` or `busy`: a spent bubble is the record of
          what the room gathered, and a record you can only read the first five
          lines of is not one. The count beside it stays the whole list's, not
          the page's: "3 of 12 got" is the question people are actually asking,
          and answering it per-page would make it drift as they turned them. */}
      {pageCount > 1 ? (
        <div className="flex items-center justify-between gap-2">
          <Button
            size="xs"
            variant="ghost"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft aria-hidden className="size-3" />
            Back
          </Button>
          <span aria-live="polite" className="text-[11px] text-muted-foreground tabular-nums">
            {current + 1} / {pageCount}
          </span>
          <Button
            size="xs"
            variant="ghost"
            disabled={current === pageCount - 1}
            onClick={() => setPage(current + 1)}
          >
            Next
            <ChevronRight aria-hidden className="size-3" />
          </Button>
        </div>
      ) : null}

      {live ? (
        <>
          <p className="text-[11px] text-muted-foreground">
            {got.size} of {missing.length} got
          </p>
          <Actions>
            {/* A patungan is a member's own money, not a move of the room —
                anyone here can put one up, driver or not. */}
            <Button size="xs" variant="outline" disabled={busy} onClick={onSplit}>
              {myBill ? "Change my patungan" : "Patungan"}
            </Button>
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
  // On the session from the moment the room entered `cooking`, and never a
  // moment before it — see `withMethod` (src/server/cook.ts) for why the method
  // waits for this state rather than riding along from the shopping list.
  //
  // Empty when the author's page had no readable method. That is ordinary rather
  // than broken (db/schema.surql), and the room simply gets the cook it would
  // have got before there was a method to hand it: work it out between you.
  const steps = session.dish?.steps ?? [];

  return (
    <>
      <p className="text-sm font-medium">Cook it.</p>
      {steps.length > 0 ? (
        // Still not naming it: the method walks them through the cooking, and
        // what they were cooking is the reveal's to say.
        <p className="text-xs text-muted-foreground">
          Follow along, one step at a time. I&rsquo;ll tell you what you were making when
          you&rsquo;re done.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          No recipe, no method — work it out between you. I&rsquo;ll tell you what you were aiming at
          when you&rsquo;re done.
        </p>
      )}
      {session.dish ? (
        <p className="text-xs text-muted-foreground">
          You&rsquo;re working with:{" "}
          <span className="text-foreground">{session.dish.ingredients.map(name).join(", ")}</span>
        </p>
      ) : null}
      {steps.length > 0 ? <StepWalker steps={steps} /> : null}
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
  // THIS bubble's bill, or none — never merely "whatever `by` has open now".
  //
  // `session.patungan` is keyed by buyer alone, so a member who replaces their
  // bill leaves the old bubble pointing at the new one's money: the Apel bubble
  // kept its own items and total (they're snapshotted — see RichBubble) but drew
  // the Wortel bill's shares underneath them, and confidently. `live` is exactly
  // the test that separates the two (`isBubbleLive`: same buyer AND same `at`),
  // so gating on it here is what makes "the bill this bubble is about" and "the
  // bill this buyer has open" stop being the same lookup.
  //
  // Everything below inherits the fix rather than each needing its own guard —
  // `shares`, `iAmIn`, `covered` all read `bill`, and a spent bubble now gets
  // the same `undefined` it would if the bill had simply been called off.
  const bill = live ? session.patungan?.[bubble.by] : undefined;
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
        For {eaters} people
        {factor === 1 ? "" : ` — amounts ${factor > 1 ? "scaled up" : "scaled down"}`}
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
        Dihitung dari {dish.servings} punya penulisnya.
      </p>
    </details>
  );
}

/**
 * How it was actually done, in the author's words.
 *
 * Folded away like the amounts above it, and for the same reason: this bubble
 * lands in a chat log that people scroll past for weeks afterwards, and an
 * eight-step method left open would bury the reveal it belongs to. Open is one
 * tap, and the room has just spent an evening earning it.
 *
 * Walked rather than listed, the same way the cooking bubble walks it. The room
 * read this a step at a time at the stove, and a reveal that dumped all eight at
 * once would make the method harder to read here than it was where it mattered
 * — for the one group most likely to be re-reading it, the one cooking it again.
 *
 * Renders nothing when the source page had no readable method — an ordinary
 * outcome (scripts/scraper/cookpad.ts), and the link below still stands.
 */
function Method({ dish }: { dish: CookRecipe }) {
  const steps = dish.steps ?? [];
  if (steps.length === 0) return null;

  return (
    <details className="pt-1">
      <summary className="cursor-pointer list-none text-[11px] text-primary hover:underline">
        Cara masaknya — {steps.length} langkah
      </summary>
      <div className="mt-1">
        <StepWalker steps={steps} />
      </div>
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
          {dish.author ? (
            // Beside the title rather than tucked under the method: the method
            // below is this person's own writing, and their name is the
            // condition on showing it (docs/data.md), not a footnote to it.
            <p className="text-[11px] text-muted-foreground">
              Recipe by{" "}
              {dish.author.url ? (
                <a
                  href={dish.author.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary hover:underline"
                >
                  {dish.author.name}
                </a>
              ) : (
                dish.author.name
              )}
            </p>
          ) : null}
          {dish.servings ? (
            <p className="text-[11px] text-muted-foreground">{dish.servings}</p>
          ) : null}
          <ScaledAmounts dish={dish} eaters={eaters} name={name} />
          <Method dish={dish} />
          {dish.url ? (
            // The steps above are the method and nothing else. The author's
            // page has the photos, the notes, and the ingredient lines we
            // couldn't resolve — and now that the game is over, the fun is
            // comparing.
            <a
              href={dish.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
            >
              See the original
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

/**
 * The method, one step at a time.
 *
 * A phone propped against a kettle is not a place to read eight paragraphs and
 * then find your place in them again after every stir. So the room gets the step
 * it is on, and a way to move: the rest is one tap away in either direction and
 * never in the way.
 *
 * Which step you're on is local, and per-member on purpose. Two people cook from
 * one method at their own pace — one still chopping while the other reads ahead
 * — and a cursor on the session would have either of them yanking the other's
 * screen mid-step. Nothing here posts; like the shopping list's pages, this is
 * navigation rather than a move of the room, which is also why it is not gated
 * on `live`: a spent bubble is the record of what the room cooked, and a record
 * you can only read the first step of is not one.
 */
function StepWalker({ steps }: { steps: string[] }) {
  const [at, setAt] = useState(0);
  // Clamped on read rather than reset from an effect, exactly like the shopping
  // list's pages: a reroll can swap a shorter method in under a reader who is on
  // step 8 of the old one, and an effect would render one wrong frame first.
  const current = Math.min(at, steps.length - 1);

  return (
    <div className="space-y-1.5 rounded-lg bg-muted/50 p-2">
      {/* The count and the step share one live region: read apart they announce
          apart, and a step announced without its number loses the one thing that
          says how much of the cooking is left. */}
      <div aria-live="polite">
        <p className="text-[11px] font-medium text-muted-foreground tabular-nums">
          Step {current + 1} of {steps.length}
        </p>
        <p className="text-xs leading-relaxed">{steps[current]}</p>
      </div>

      {steps.length > 1 ? (
        <div className="flex items-center justify-between gap-2">
          <Button
            size="xs"
            variant="ghost"
            disabled={current === 0}
            onClick={() => setAt(current - 1)}
          >
            <ChevronLeft aria-hidden className="size-3" />
            Back
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={current === steps.length - 1}
            onClick={() => setAt(current + 1)}
          >
            Next
            <ChevronRight aria-hidden className="size-3" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="flex gap-1 pt-0.5 w-full">{children}</div>;
}

/**
 * "You could just buy this" — the shopping list's shortcut into the market.
 *
 * Only ever drawn for an ingredient a shop in this cook's region has in stock
 * (`useStockedIngredients`), because a basket icon that leads to an empty shelf
 * is worse than no basket icon: it spends a trip.
 *
 * A raw button rather than <Button>, whose smallest size is a 32px tap target —
 * three times the height of the 0.5-padded line it sits on. This is a hint at
 * the end of a row, not a call to action.
 */
function BuyAtMarket({ ingredient, name }: { ingredient: string; name: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      // The icon is the whole control, so the name has to be said somewhere:
      // aria-label for a screen reader, title for a pointer.
      aria-label={`Buy ${name} at the market`}
      title={`Buy ${name} at the market`}
      onClick={() =>
        router.push(`/market?ingredient=${encodeURIComponent(ingredient)}`, {
          transitionTypes: NAV_FORWARD,
        })
      }
      className="grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <ShoppingBasket aria-hidden className="size-3" />
    </button>
  );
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
