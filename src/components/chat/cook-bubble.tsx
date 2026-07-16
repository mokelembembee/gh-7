"use client";

import { useState } from "react";
import Image from "next/image";
import { Check, ExternalLink, Loader2 } from "lucide-react";
import { useChannelStateContext, useChatContext } from "stream-chat-react";
import { Button } from "@/components/ui/button";
import { postJson } from "@/lib/api";
import {
  hasSubmitted,
  isBubbleLive,
  missingIngredients,
  type CookRecipe,
  type CookSession,
  type RichBubble,
} from "@/lib/cook";
import { isSiMas } from "@/lib/si-mas";
import { cn } from "@/lib/utils";
import { IngredientPicker } from "./ingredient-picker";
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
  const [picking, setPicking] = useState(false);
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
  const shared = { session, live, canDrive, busy, post, name };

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
              meId={meId}
              joined={joined}
              memberMap={memberMap}
              onPick={() => setPicking(true)}
            />
          ) : bubble.kind === "shopping" ? (
            <ShoppingBubble {...shared} />
          ) : bubble.kind === "cooking" ? (
            <CookingBubble {...shared} />
          ) : (
            <RevealBubble {...shared} dish={bubble.dish} channelId={channel.id} />
          )}

          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>
      </div>

      {picking ? (
        <IngredientPicker
          catalog={catalog}
          initial={session.pantry[meId] ?? []}
          onClose={() => setPicking(false)}
          onSubmit={(ingredients) =>
            postJson(`/api/groups/${channel.id}/cook/pantry`, { ingredients })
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
  joined,
  memberMap,
  onPick,
}: BubbleProps & {
  meId: string;
  joined: string[];
  memberMap: Record<string, { user?: { name?: string } }>;
  onPick: () => void;
}) {
  const answered = joined.filter((uid) => hasSubmitted(session, uid));
  const waitingOn = joined
    .filter((uid) => !hasSubmitted(session, uid))
    .map((uid) => memberMap[uid]?.user?.name ?? "someone");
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
          <Button size="xs" variant={mine ? "outline" : "default"} onClick={onPick}>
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

function ShoppingBubble({ session, live, canDrive, busy, post, name }: BubbleProps) {
  const missing = missingIngredients(session);
  const got = new Set(session.got);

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
          {canDrive ? (
            <Actions>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => post("reroll")}>
                Different challenge
              </Button>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => post("advance")}>
                Start cooking anyway
              </Button>
              <Cancel busy={busy} post={post} />
            </Actions>
          ) : null}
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
// finished — the reveal
// ---------------------------------------------------------------------------

// The one bubble that renders its own data rather than the session's: a reset
// clears `session.reveal`, and a group should still be able to scroll back next
// week and see what they made.
function RevealBubble({
  live,
  canDrive,
  busy,
  post,
  dish,
  channelId,
}: BubbleProps & { dish: CookRecipe; channelId: string | undefined }) {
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
