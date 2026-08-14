"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { Tabs } from "@base-ui/react/tabs";
import { cn } from "@/lib/utils";

/**
 * The shape a top-level screen takes here: a bar that frosts as you scroll, a
 * filmstrip of tabs that each open with a scene, and a nav under your thumb.
 *
 * Shared rather than copied, because nearly every number in this file is a
 * number agreeing with another number — the bar's height with the frost's
 * travel, the frost's travel with the scene's height, a panel's post on the
 * strip with its place in the nav. A second copy is a second chance for one of
 * those pairs to drift, and drift here doesn't read as a bug: the bar just goes
 * solid early, on one screen, for whoever happens to look.
 */

// Both bars' height — this one and the conversation's over in chat-app.tsx —
// and it is shared rather than restated because the two have to agree:
// ConversationScreen is an absolute layer sitting directly over this screen, so
// opening a group swaps one of these bars for the other in place. A few pixels
// between them and the whole chrome — title, controls, the line under it —
// visibly jumps on the way in and again on the way out.
//
// 56px is what the groups bar already measured: the avatar (32) plus the padding
// it used to be built from. Stated instead of left to whichever control happens
// to be tallest, so a smaller avatar can't quietly resize the app. `shrink-0`
// because both bars sit above a scrolling region that would otherwise be happy
// to squeeze them.
export const HEADER_BAR = "flex h-14 shrink-0 items-center gap-2";

// The scene's height, in px, and `h-72` below said once — the frost is measured
// against it, so the two cannot be allowed to disagree.
const SCENE_H = 288;

// How far you scroll before the bar is fully frosted: the scene each tab opens
// with, less the bar's own 56px, which is the distance from the top of the
// scroll to the moment the scene's last pixel slides under the bar.
//
// So the glass finishes arriving on the frame the scene finishes leaving, and
// that is the whole rule the bar follows: over the scene it is a photograph's
// bar and stays out of the way, past it there are cards passing underneath and a
// bar you can read the cards through is not a bar. Both states are the same bar
// honestly reporting what is behind it.
const FROST_OVER = SCENE_H - 56;

// A panel's post on the strip: full window-size, parked at its own offset
// (`left`, set from its index below), scrolling its own content.
//
// `hidden={false}` at the call site is load-bearing: Tabs stamps inactive
// kept-mounted panels `hidden`, and Tailwind's preflight makes `[hidden]`
// display:none **!important** — an important base-layer rule no utility can
// outrank, so the strip would slide a blank hole across the window instead of
// the screen you were just reading. Declining the attribute (caller props win
// Base UI's merge) keeps every panel painted at its post; being offstage is
// the clip box's job, and staying unfocusable and out of the a11y tree is the
// `inert` Base UI already puts on every inactive panel.
const TAB_PANEL = "absolute inset-y-0 w-full overflow-y-auto pb-3";

/**
 * A lucide icon, typed by the one prop the nav passes it — lucide-react declares
 * a `LucideIcon` type but does not export it, and the size comes off the tab's
 * own `[&_svg]:size-5` rather than a prop.
 */
type NavIcon = ComponentType<{ "aria-hidden"?: boolean }>;

export type ShellTab = {
  /** What `value` holds while this tab is open, and what `onValueChange` reports. */
  value: string;
  /** The nav's label for it, and the icon above that. */
  label: string;
  icon: NavIcon;
  /** The scene it opens with. The shell draws this, not the caller — see AppShell. */
  scene: { image: string; title: string; caption: ReactNode };
  /** Everything below the scene. */
  body: ReactNode;
};

/**
 * The screen.
 *
 * Controlled, because the caller usually has something to do with the switch
 * besides remember it — the chat refetches its recipe shelf on the way into that
 * tab — and a tab this screen owned privately would leave nowhere to hang that.
 *
 * `tabs` is the order, once: the nav is drawn in it and the strip is parked in
 * it, so a tab cannot be third in the nav and second on the strip. That used to
 * be three lists to keep in step (a TAB_ORDER, a hand-written `left-*` per
 * panel, and the nav's own markup) and the failure was silent — the nav would
 * light up Recipes while the strip slid to Items.
 */
export function AppShell({
  title,
  trailing,
  banner,
  tabs,
  value,
  onValueChange,
}: {
  /** The bar's own text: the name of the app you are in. */
  title: string;
  /** The bar's right-hand side — a menu, usually. */
  trailing?: ReactNode;
  /** Chrome pinned under the bar, for something that must stay readable however
   *  far you have scrolled. An alert, in practice. */
  banner?: ReactNode;
  tabs: ShellTab[];
  value: string;
  onValueChange: (value: string) => void;
}) {
  // Clamped, because findIndex answers -1 for a value no tab claims — and -1
  // does not read as "none" downstream, it reads as one screen-width to the
  // *right*, which would park the strip on blank space. Falling back to the
  // first tab at least shows a screen.
  const open = Math.max(
    tabs.findIndex((tab) => tab.value === value),
    0,
  );

  // Where the bar gets its number. Every panel shares it, so it asks the OPEN
  // one rather than trusting whoever called: offstage panels are clipped, not
  // frozen — they keep their scroll and stay focusable, so a Tab key landing in
  // one scrolls it into view and it fires a scroll event like any other. Read
  // this way those events answer with the number they'd have answered anyway,
  // instead of dragging the bar off to a screen nobody is looking at.
  //
  // Both callers matter: every scroll frame of the panel under your thumb, and
  // every landing on a new one — a tab switch fires no scroll at all, and the
  // bar would arrive over a new scene still wearing the frost it earned halfway
  // down the last one. The effect catches the second through this callback's
  // identity.
  //
  // Set on the bar rather than kept in state because this runs on every scroll
  // frame, and a setState here would re-render every panel and every card under
  // them at the display's refresh rate to restyle one element.
  const bar = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const frost = useCallback(() => {
    const panel = strip.current?.children[open];
    // Clamped low as well as high: a rubber-band overscroll at the top runs
    // scrollTop negative, and a negative blur() radius is not a small blur, it
    // is an invalid filter.
    const scrolled = Math.min(Math.max((panel?.scrollTop ?? 0) / FROST_OVER, 0), 1);
    bar.current?.style.setProperty("--scrolled", `${scrolled}`);
  }, [open]);

  useEffect(frost, [frost]);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* Floated over the strip rather than stacked above it, for the same
          reason the conversation's bar is (chat-app.tsx): backdrop-filter
          samples whatever is painted behind the element, and a bar sitting
          *above* the scrolling region in the flex column has nothing back there
          to sample. Absolute, the scene and the cards pass underneath and the
          frost has something to work with.

          What it wears is the conversation bar's glass exactly — same tint off
          the same `--background`, same `--blur-xl`, same 150% saturate, same
          `--border` hairline (keep the two in step). What differs is only that
          this one arrives: every part of that material is multiplied by
          `--scrolled`, the open panel's scroll, 0 at the top and 1 once the
          scene is gone (see FROST_OVER).

          Multiplied *together*, which is the whole trick. Any one piece landing
          early is its own kind of wrong at the top of a photograph — a hairline
          ruled across the sky, a backdrop quietly 50% more saturated than the
          scene it is sampling, a wash of background over an image with no blur
          to justify it. At 0 the material is not faint, it is absent, and the
          bar is only its own text sitting on the sky. Which is the point of
          starting there.

          The 0 in `var(--scrolled,0)` is load-bearing, not a nicety. Nothing
          sets the property until the first frost() runs, and an unset var makes
          every calc here invalid at computed-value time — the bar would mount in
          full glass over the scene and only snap clear once you touched it.

          No transition on any of it: the scroll IS the animation, and a duration
          here would put the glass a beat behind your thumb. The cost is that a
          tab switch snaps the bar to the new panel's frost while the strip is
          still sliding — the right frame to be honest about anyway, since the
          bar belongs to the panel you're going to. */}
      <header
        ref={bar}
        className={cn(
          HEADER_BAR,
          // px-5, not the conversation bar's px-2: that one opens with an icon
          // button carrying its own padding, this one opens with text. The two
          // bars are the same glass, not the same box.
          "absolute inset-x-0 top-0 z-10 px-5",
          "border-b border-[color-mix(in_oklab,var(--border)_calc(var(--scrolled,0)*60%),transparent)]",
          "backdrop-blur-[calc(var(--scrolled,0)*var(--blur-xl))]",
          "backdrop-saturate-[calc(100%_+_var(--scrolled,0)*50%)]",
          // The same two-tier tint the conversation bar uses, and for its
          // reason: without backdrop-filter there is no blur for a /70 to be
          // frosted by, so it thickens to /95 rather than leave you reading the
          // cards through the bar. Both tiers still start at 0 — transparent is
          // transparent with or without a filter behind it.
          "bg-[color-mix(in_oklab,var(--background)_calc(var(--scrolled,0)*95%),transparent)]",
          "supports-[backdrop-filter]:bg-[color-mix(in_oklab,var(--background)_calc(var(--scrolled,0)*70%),transparent)]",
        )}
      >
        <p className="min-w-0 flex-1 truncate font-semibold font-heading">{title}</p>

        {trailing}
      </header>

      {/* Under the bar and over the scene, because it has to outlive the scroll:
          in flow it would sit at the top of a panel and be gone by the time the
          save that failed is off-screen. */}
      {banner ? <div className="absolute inset-x-0 top-14 z-10 px-3 pt-2">{banner}</div> : null}

      <Tabs.Root
        value={value}
        onValueChange={(next) => onValueChange(next as string)}
        className="flex min-h-0 flex-1 flex-col"
      >
        {/* The window the strip slides behind. It takes the flex-1 the panels
            would otherwise hold; they are absolute, so only this box gives the
            row its size — and its overflow-hidden is what makes offstage panels
            offstage. */}
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {/* The tabs are a filmstrip: every screen standing shoulder to
              shoulder on one strip, and switching tabs slides the strip — the
              same gesture, on the same curve, as every other sideways move in
              the app. It is a strip rather than a swap because these screens
              must all STAY ALIVE: the chat's group list holds websocket
              subscriptions and a scroll position that unmounting would throw
              away. Sliding one element also means skips read honestly — jumping
              the first tab to the third carries the second past the window, the
              way a pager does.

              The offsets are inline styles rather than `left-*` utilities
              because Tailwind cannot generate a class from a value computed at
              runtime, and a hand-written class per panel is exactly the list
              that used to fall out of step with the nav. */}
          <div
            ref={strip}
            className="absolute inset-0 transition-[translate] duration-300 ease-in-out motion-reduce:transition-none"
            style={{ translate: `${open * -100}%` }}
          >
            {tabs.map((tab, at) => (
              <Tabs.Panel
                key={tab.value}
                keepMounted
                value={tab.value}
                hidden={false}
                onScroll={frost}
                className={TAB_PANEL}
                style={{ left: `${at * 100}%` }}
              >
                {/* Drawn here rather than handed in with the body, so the height
                    the frost is measured against (FROST_OVER) cannot be set by
                    somebody who has never heard of it. */}
                <SceneHeader {...tab.scene} />
                {/* Larger-device nav: the pill tab-bar (dashboard-tabs) rides in
                    the flow directly under this tab's scene, above its content —
                    hidden on phones, where the thumb-reach bottom bar takes over.
                    One per panel (they all keepMounted); each is driven by the
                    same `value`, so it slides with its scene when you switch. */}
                <div className="mb-3 hidden justify-center px-5 md:flex">
                  <DashboardTabs tabs={tabs} value={value} onValueChange={onValueChange} />
                </div>
                {tab.body}
              </Tabs.Panel>
            ))}
          </div>
        </div>

        {/* The bottom bar — thumb-height, where a phone's navigation goes.

            Last in the DOM, under the panels it switches, which is the order
            it's read in as well as the order it's drawn in: `Tabs` wires
            `aria-controls` both ways, so the tablist is still announced as the
            panel's control from below it.

            env() is 0 everywhere but a real notched phone, where it's the home
            indicator's strip. The frame's chrome is desktop-only for the
            mirrored reason the StatusBar is (see phone-frame.tsx): a real phone
            brings its own, and would otherwise draw it straight through these
            labels. */}
        {/* The bottom bar — thumb-height nav on a phone. Hidden from `md` up,
            where DashboardTabs in the header takes over (this used to become a
            left icon-sidebar there). */}
        <Tabs.List className="flex shrink-0 items-stretch border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
          {tabs.map((tab) => (
            <NavTab key={tab.value} value={tab.value} icon={tab.icon}>
              {tab.label}
            </NavTab>
          ))}
        </Tabs.List>
      </Tabs.Root>
    </div>
  );
}

// The scene a tab opens with: a backdrop, the line that greets you, and a line
// under that.
//
// It belongs to the panel, not to the screen around it. A group list and a
// recipe shelf are two different places — one asks you to start something, the
// other shows you what you finished — and a single scene up beside the app bar
// could only ever greet you one way for both. Rendered per-panel, each tab says
// what *it* is.
//
// Riding inside the panel is also what lets it leave: it scrolls away with the
// content it introduces, instead of holding 288px of a 375px-wide phone open for
// as long as the app is running. Which is what a scene is for — it is the top of
// a page, not chrome.
function SceneHeader({ image, title, caption }: ShellTab["scene"]) {
  return (
    <div className="relative mb-2 flex h-72 flex-col justify-end overflow-hidden bg-gradient-to-b from-sky-500 via-sky-200 to-transparent md:h-80">
      <img
        src={image}
        alt=""
        className="absolute h-full w-full bottom-0 left-0 object-cover opacity-90 mask-t-from-50%"
      />
      <div className="absolute w-full h-1/4 bottom-0 left-0 bg-black/30 mask-t-from-0% backdrop-blur-sm" />

      <div className="relative max-w-5xl p-6 font-medium text-gray-900 md:p-8">
        <h1 className="text-xl leading-[1] md:text-3xl">{title}</h1>
        <span className="text-sm opacity-50">{caption}</span>
      </div>
    </div>
  );
}

// The larger-device nav: a pill tab-bar with a sliding indicator (the pattern
// the dashboard uses), controlled by the same `value` as the bottom bar. Plain
// buttons rather than Base UI `Tabs.Tab` on purpose — one `Tabs.List` (the
// bottom bar) already owns the roving-tabindex and registration for this
// `Tabs.Root`, and a second list of the same values would double it; these just
// call `onValueChange`. The indicator is measured off the active button so it
// tracks labels of different widths, and re-measures on resize/font reflow.
function DashboardTabs({
  tabs,
  value,
  onValueChange,
}: {
  tabs: ShellTab[];
  value: string;
  onValueChange: (value: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ left: number; width: number } | null>(null);
  const active = Math.max(
    tabs.findIndex((tab) => tab.value === value),
    0,
  );

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => {
      // child 0 is the indicator; the buttons follow.
      const tab = el.children[active + 1] as HTMLElement | undefined;
      if (tab) setBox({ left: tab.offsetLeft, width: tab.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, tabs]);

  return (
    <div ref={list} className="relative flex items-center gap-1 rounded-full bg-muted p-1.5">
      <span
        aria-hidden
        className="pointer-events-none absolute top-1.5 bottom-1.5 left-0 rounded-full bg-foreground transition-[translate,width] duration-200 ease-in-out"
        style={box ? { translate: `${box.left}px`, width: box.width } : { opacity: 0 }}
      />
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <button
            key={tab.value}
            type="button"
            onClick={() => onValueChange(tab.value)}
            className={cn(
              "relative z-10 flex cursor-default items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors select-none [&_svg]:size-4",
              tab.value === value
                ? "text-background"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon aria-hidden />
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// No sliding indicator down here. An underline is a top-tab idiom — at the
// bottom the icon itself is the indicator, which is why the pair is drawn as
// one unit and lights up together.
function NavTab({
  value,
  icon: Icon,
  children,
}: {
  value: string;
  icon: NavIcon;
  children: ReactNode;
}) {
  return (
    <Tabs.Tab
      value={value}
      className="flex flex-1 cursor-default flex-col items-center justify-center gap-0.5 py-2 text-muted-foreground transition-colors select-none hover:text-foreground focus-visible:outline-none data-[active]:text-foreground md:flex-none md:gap-1 md:px-2 md:py-4 [&_svg]:size-5"
    >
      <Icon aria-hidden />
      <span className="text-[10px] font-medium">{children}</span>
    </Tabs.Tab>
  );
}
