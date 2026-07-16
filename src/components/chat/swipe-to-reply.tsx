"use client";

import { useCallback, useRef, useState } from "react";
import { Reply } from "lucide-react";
import { useMessageComposerController, useMessageContext } from "stream-chat-react";

// Drag a bubble to the right and let go to quote it — the gesture WhatsApp and
// Telegram both use. The fast way to reply, not the only one: the Quote Reply
// item in the message actions menu is the same thing for anyone not holding a
// phone, and the only one of the two a keyboard or screen reader can reach.
//
// Pointer events rather than touch events: one code path covers a finger on a
// phone and a mouse in the desktop phone frame, and pointer capture keeps the
// drag alive when the cursor leaves the bubble mid-swipe.

// How far the bubble has to travel before letting go quotes it. Roughly a
// thumb's width — far enough that a sloppy tap or a diagonal scroll never
// trips it, close enough to reach without repositioning your hand.
const COMMIT_PX = 56;

// The bubble stops here, so pulling harder past the threshold has somewhere to
// go and still feels like dragging a real object.
const MAX_PX = 76;

// Below this the gesture is nobody's yet. Past it, the axis with the larger
// delta claims the drag for good: horizontal swipes to reply, vertical scrolls
// the list. Deciding once — rather than per move — is what stops a drifting
// scroll from wobbling the bubble sideways.
const AXIS_LOCK_PX = 10;

type Axis = "undecided" | "horizontal" | "vertical";

export function SwipeToReply({ children }: { children: React.ReactNode }) {
  const { message } = useMessageContext();
  const composer = useMessageComposerController();
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const axis = useRef<Axis>("undecided");
  // How far the bubble has travelled, mirrored out of state. Releasing has to
  // read the distance as it is *now*, and `offset` in that closure is only as
  // fresh as the last render — a flick quick enough to land its last move and
  // its release in one React batch would read 0 and quietly not reply.
  const travelled = useRef(0);

  // Deleted bubbles and the centred "… has left the group" lines are not things
  // you answer.
  const quotable = message.type === "regular" && !message.deleted_at;

  const reset = useCallback(() => {
    start.current = null;
    axis.current = "undecided";
    travelled.current = 0;
    setDragging(false);
    setOffset(0);
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      // Ignore the mouse's right/middle buttons, and anything that starts on a
      // control — a swipe that begins on the actions button is a misfire.
      if (!quotable || (e.pointerType === "mouse" && e.button !== 0)) return;
      if ((e.target as HTMLElement).closest("button, a, input, textarea")) return;
      start.current = { x: e.clientX, y: e.clientY };
      axis.current = "undecided";
    },
    [quotable],
  );

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const origin = start.current;
    if (!origin) return;
    const dx = e.clientX - origin.x;
    const dy = e.clientY - origin.y;

    if (axis.current === "undecided") {
      if (Math.hypot(dx, dy) < AXIS_LOCK_PX) return;
      axis.current = Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical";
      if (axis.current === "horizontal") {
        // Claim the pointer so the drag survives leaving the bubble, and drop
        // the transition so the bubble tracks the finger instead of easing
        // toward it.
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }
    }
    if (axis.current !== "horizontal") return;

    // Rightward only, and resisted past the stop: the last stretch moves at a
    // third speed, which reads as the bubble pulling back against you.
    const pulled = Math.max(0, dx);
    const next = pulled <= MAX_PX ? pulled : MAX_PX + (pulled - MAX_PX) / 3;
    travelled.current = next;
    setOffset(next);
  }, []);

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const committed = axis.current === "horizontal" && travelled.current >= COMMIT_PX;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (committed) {
        composer.setQuotedMessage(message);
        // The same follow-through as the SDK's own Quote action: land the caret
        // in the composer, so replying is one gesture and then typing.
        const textarea = document.getElementsByClassName("str-chat__textarea__textarea").item(0);
        if (textarea instanceof HTMLTextAreaElement) textarea.focus();
      }
      reset();
    },
    [composer, message, reset],
  );

  if (!quotable) return <>{children}</>;

  return (
    <div className="relative">
      {/* The arrow lives behind the bubble and is uncovered by the swipe, so it
          never takes part in layout — a sibling would reflow the run. It fills
          in as you approach the threshold and locks in at full strength once
          letting go would commit. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 start-0 flex items-center"
        style={{ opacity: Math.min(1, offset / COMMIT_PX) }}
      >
        <span className="grid size-7 place-items-center rounded-full bg-muted text-muted-foreground">
          <Reply className="size-4" />
        </span>
      </div>

      <div
        // pan-y hands vertical scrolling back to the browser while this keeps
        // horizontal movement — without it the list would not scroll under a
        // finger that starts on a bubble.
        className="relative touch-pan-y"
        style={{
          transform: `translate3d(${offset}px, 0, 0)`,
          transition: dragging ? undefined : "transform 160ms ease-out",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={reset}
      >
        {children}
      </div>
    </div>
  );
}
