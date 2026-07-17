"use client";

import "stream-chat-react/css/index.css";

import { useCallback, useEffect, useState, type PropsWithChildren } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Tabs } from "@base-ui/react/tabs";
import { ArrowLeft, BookOpen, LogOut, MessagesSquare, Plus, ShoppingBasket } from "lucide-react";
import {
  StreamChat,
  type Channel as StreamChannel,
  type ChannelFilters,
  type ChannelSort,
} from "stream-chat";
import {
  AIStateIndicator,
  Channel,
  ChannelList,
  Chat,
  ComponentProvider,
  MessageComposer,
  MessageList,
  Window,
  WithComponents,
  useChatContext,
  type ChannelListUIProps,
} from "stream-chat-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOnboarded } from "@/components/prefs/use-prefs";
import { NAV_BACK, NAV_FORWARD } from "@/components/route-swap";
import { SCREEN_MS, slideIn, slideOut, useDeparting } from "@/components/screen-transition";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { ApiError, apiFetch, postJson } from "@/lib/api";
import { cn } from "@/lib/utils";
import { UserAvatar } from "./avatar";
import { FormDialog } from "./form-dialog";
import { GroupCard } from "./group-card";
import { GroupMenu } from "./group-menu";
import { InvitesPanel } from "./invites-panel";
import { GroupMessageActions } from "./message-actions";
import { MessageWithSender } from "./message-with-sender";
import { StartCookBar } from "./start-cook-bar";
import { RecipeShelf } from "./recipe-shelf";

type ChatGrant = {
  apiKey: string;
  token: string;
  user: { id: string; username: string | null; name: string | null };
};

type Boot =
  | { phase: "connecting" }
  | { phase: "unconfigured"; message: string }
  | { phase: "failed"; message: string }
  | { phase: "ready"; client: StreamChat; me: ChatGrant["user"] };

const IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
];

const isImage = (file: { type?: string }) =>
  typeof file.type === "string" && IMAGE_MIME_TYPES.includes(file.type);

export function ChatApp() {
  const router = useRouter();
  const [boot, setBoot] = useState<Boot>({ phase: "connecting" });
  // Have we ever asked this cook who they are? Null while we don't know yet.
  //
  // Asked here rather than in a server component or middleware because that is
  // where the session already is: /chat is reached with a cookie the API
  // re-validates anyway, and a redirect decided on the server would have to
  // re-read prefs on every navigation to a page that mostly doesn't need them.
  //
  // Deliberately NOT a gate. It fires once, for someone who has never seen the
  // question, and `onboarded` is set even when they skip — so this can bounce a
  // person exactly once in their life and then never again. The thing that
  // actually keeps a dish off their table is the reconfirm in the cook picker,
  // which they cannot skip and still cook.
  const onboarded = useOnboarded();

  useEffect(() => {
    if (onboarded === false) router.replace("/onboarding");
  }, [onboarded, router]);

  useEffect(() => {
    let cancelled = false;
    let client: StreamChat | null = null;
    (async () => {
      try {
        const grant = await apiFetch<ChatGrant>("/api/chat/token")
        client = new StreamChat(grant.apiKey)
        client.setMessageComposerSetupFunction(({ composer }) => {
          composer.updateConfig({
            attachments: { acceptedFiles: IMAGE_MIME_TYPES, fileUploadFilter: isImage },
          })
        })
        await client.connectUser(
          { id: grant.user.id, name: grant.user.name ?? grant.user.username ?? "Member" },
          grant.token,
        );
        if (cancelled) return;
        setBoot({ phase: "ready", client, me: grant.user });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          router.replace("/login");
          return;
        }
        if (err instanceof ApiError && err.status === 503) {
          setBoot({ phase: "unconfigured", message: err.message });
          return;
        }
        setBoot({
          phase: "failed",
          message: err instanceof Error ? err.message : "Could not connect to chat.",
        });
      }
    })();
    return () => {
      cancelled = true;
      client?.disconnectUser().catch(() => {});
    };
  }, [router]);

  if (boot.phase !== "ready") return <BootScreen boot={boot} />;
  return <ChatShell client={boot.client} me={boot.me} />;
}

function BootScreen({ boot }: { boot: Exclude<Boot, { phase: "ready" }> }) {
  const signOut = async () => {
    await postJson("/api/auth/logout").catch(() => {});
    window.location.href = "/login";
  };

  return (
    <main className="grid h-full place-items-center overflow-y-auto bg-muted/30 p-5">
      <div className="w-full space-y-3">
        {boot.phase === "connecting" ? (
          <p className="text-center text-sm text-muted-foreground">Connecting…</p>
        ) : (
          <>
            <h1 className="text-base font-semibold">
              {boot.phase === "unconfigured" ? "Chat isn’t set up yet" : "Couldn’t connect to chat"}
            </h1>
            <p className="text-sm text-muted-foreground">{boot.message}</p>
            <div className="flex gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
                Try again
              </Button>
              <Button size="sm" variant="ghost" onClick={signOut}>
                Sign out
              </Button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

function ChatShell({ client, me }: { client: StreamChat; me: ChatGrant["user"] }) {
  const router = useRouter();
  // Bumping the key refetches the ChannelList after mutations Stream doesn't
  // push list-update events for (accepting an invite, leaving, creating).
  const [listEpoch, setListEpoch] = useState(0);
  const refreshChannels = useCallback(() => setListEpoch((epoch) => epoch + 1), []);
  const [creating, setCreating] = useState(false);
  // Stable identity: this ends up closed over by the component GroupsScreen
  // hands to ComponentProvider, and a fresh arrow each render would remount it.
  const openCreate = useCallback(() => setCreating(true), []);

  const filters: ChannelFilters = { type: "group", members: { $in: [me.id] } };
  const sort: ChannelSort = [{ last_message_at: -1 }];

  // Channels where our membership is a pending invite stay out of the main
  // list — they live in the InvitesPanel until accepted.
  const hidePendingInvites = useCallback(
    (channels: StreamChannel[]) =>
      channels.filter((channel) => {
        const membership = channel.state.membership;
        return !(membership?.invited && !membership.invite_accepted_at);
      }),
    [],
  );

  // The one deliberate way out of the app, so the one that travels: the 401
  // bounce above lands on the same screen and stays untagged, because arriving
  // at /login by choice and being *put* there are not the same journey.
  const signOut = useCallback(async () => {
    await postJson("/api/auth/logout").catch(() => {});
    router.replace("/login", { transitionTypes: NAV_BACK });
  }, [router]);

  return (
    <Chat client={client}>
      <div className="relative flex h-full min-h-0 flex-col bg-background text-foreground">
        <GroupsScreen
          me={me}
          filters={filters}
          sort={sort}
          listEpoch={listEpoch}
          hidePendingInvites={hidePendingInvites}
          onCreate={openCreate}
          onSignOut={signOut}
          onInviteChanged={refreshChannels}
        />
        <ConversationScreen meId={me.id} onLeft={refreshChannels} />

        {creating ? (
          <FormDialog
            title="Create a group"
            description="You can be in at most 3 groups at a time creating one takes a slot."
            label="Group name"
            placeholder="masak-bareng"
            submitLabel="Create group"
            onClose={() => setCreating(false)}
            onSubmit={async (name) => {
              await postJson("/api/groups", { name });
              refreshChannels();
            }}
          />
        ) : null}
      </div>
    </Chat>
  );
}

// Both screens' top bar, and the height is here rather than on each of them
// because the two have to agree: ConversationScreen is an absolute layer sitting
// directly over GroupsScreen (see ChatShell), so opening a group swaps one of
// these bars for the other in place. A few pixels between them and the whole
// chrome — title, controls, the line under it — visibly jumps on the way in and
// again on the way out.
//
// 56px is what the groups bar already measured: the avatar (32) plus the padding
// it used to be built from. Stated now instead of left to whichever control
// happens to be tallest, so a smaller avatar can't quietly resize the app.
// `shrink-0` because both bars sit above a scrolling region that would otherwise
// be happy to squeeze them.
const HEADER_BAR = "flex h-14 shrink-0 items-center gap-2";

function GroupsScreen({
  me,
  filters,
  sort,
  listEpoch,
  hidePendingInvites,
  onCreate,
  onSignOut,
  onInviteChanged,
}: {
  me: ChatGrant["user"];
  filters: ChannelFilters;
  sort: ChannelSort;
  listEpoch: number;
  hidePendingInvites: (channels: StreamChannel[]) => StreamChannel[];
  onCreate: () => void;
  onSignOut: () => void;
  onInviteChanged: () => void;
}) {
  const router = useRouter();
  // Same fallback chain as ProfileMenu and the connectUser call — both halves of
  // the grant are nullable, and a greeting is the one place where landing on
  // nothing shows: "Feelin' lucky today, ?".
  const name = me.name ?? me.username ?? "Member";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className={cn(HEADER_BAR, "px-4")}>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">MasAsk</p>

        {/* The only way into the market, and it lives up here rather than in
            BottomNav on purpose: that bar is a Tabs.List, and a route link
            inside a tablist breaks the aria-controls pairing it depends on.
            Shopping is also not a peer of Groups and Recipes — you leave the
            kitchen to do it, and /market brings you back. */}
        <button
          onClick={() => router.push("/market", { transitionTypes: NAV_FORWARD })}
          aria-label="Pasar"
          className="rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
        >
          <ShoppingBasket className="size-5" />
        </button>

        <ProfileMenu me={me} onSignOut={onSignOut} />
      </header>

      {/* The panels carry their own scene (see SceneHeader) rather than sharing
          one hoisted up here beside the app bar, and the gutter goes with it:
          each panel pads its own content, so a scene can sit at the panel's edge
          and the list under it can be inset. */}
      <Tabs.Root defaultValue="groups" className="flex min-h-0 flex-1 flex-col">
        <Tabs.Panel keepMounted value="groups" className="min-h-0 flex-1 overflow-y-auto pb-3">
          <SceneHeader eager image="/bg-1.png" title={`Feelin’ lucky today, ${name}?`}>
            Let&rsquo;s cook a new dish!
          </SceneHeader>

          <div className="px-3">
            <InvitesPanel onChanged={onInviteChanged} />

            {/* "New" makes a *group*, so it rides the list's own heading rather
                than the app bar. That ties it to the thing it acts on: it comes
                and goes with the Groups tab, where the bar kept offering it over
                on Recipes too. */}
            <div className="mb-2 flex items-center justify-between gap-2 px-3">
              <h2 className="font-medium">Your Cooking Groups</h2>
              <Button size="sm" onClick={onCreate}>
                <Plus aria-hidden />
                New
              </Button>
            </div>
            <ComponentProvider
              value={{
                ChannelListUI: GroupCardList,
                ChannelListItemUI: GroupCard,
                ChannelListHeader: NoChannelListHeader,
              }}
            >
              <ChannelList
                key={listEpoch}
                filters={filters}
                sort={sort}
                options={{ state: true, watch: true, limit: 20 }}
                channelRenderFilterFn={hidePendingInvites}
                setActiveChannelOnMount={false}
                EmptyStateIndicator={EmptyGroups}
              />
            </ComponentProvider>
          </div>
        </Tabs.Panel>

        {/* No keepMounted: the shelf is one fetch of a list that only changes
            when a cook finishes, and it holds no subscription to lose. */}
        <Tabs.Panel value="recipes" className="min-h-0 flex-1 overflow-y-auto pb-3">
          {/* The shelf's own words, because the shelf is a different promise
              from the group list: you don't come here to start something, you
              come to see what you already finished. */}
          <SceneHeader image="/bg-2.png" title={`Look what you’ve made, ${name}.`}>
            Every dish you cooked your way to.
          </SceneHeader>

          <div className="px-3">
            <RecipeShelf />
          </div>
        </Tabs.Panel>

        <BottomNav />
      </Tabs.Root>
    </div>
  );
}

// The scene a tab opens with: a backdrop, the line that greets you, and a line
// under that.
//
// It belongs to the panel, not to the screen around it. Groups and Recipes are
// two different places — one asks you to start something, the other shows you
// what you finished — and a single scene up beside the app bar could only ever
// greet you one way for both. Rendered per-panel, each tab says what *it* is.
//
// Riding inside the panel is also what lets it leave: it scrolls away with the
// content it introduces, instead of holding 192px of a 375px-wide phone open for
// as long as the app is running. Which is what a scene is for — it is the top of
// a page, not chrome.
function SceneHeader({
  image,
  title,
  eager,
  children,
}: PropsWithChildren<{ image: string; title: string; eager?: boolean }>) {
  return (
    <div className="relative m-2 flex h-48 flex-col justify-end overflow-hidden rounded-xl">
      {/* `fill` is what gives object-cover something to do — it is the frame:
          a bare absolutely-positioned img with no box of its own lays out at the
          file's natural 1536×1024 and object-fit has nothing to fit it to.
          `sizes` is the screen, and the screen is a phone either way: the frame's
          375px on a desktop (phone-frame.tsx), the viewport on a real one.
          Optimized rather than `unoptimized` — the opposite call from the recipe
          tiles next door, because these are ours and they are 2MB PNGs of a
          gradient, where Cookpad's arrive pre-cropped and already small.

          `eager` is for the scene you arrive on. next/image lazy-loads by
          default, which is right for the shelf's — its panel doesn't mount until
          you reach for the tab — and wrong for the one already under your thumb
          at /chat, where lazy costs it a layout pass before it may even start
          and the backdrop pops in behind text that is already there. */}
      <Image
        src={image}
        alt=""
        fill
        priority={eager}
        sizes="(width < 40rem) 100vw, 375px"
        className="object-cover"
      />

      {/* Positioned, so the words paint over the backdrop rather than under it.
          Both are z-index:auto, so they're drawn in tree order — which only puts
          this on top while it is positioned at all, and only while it comes
          second. On the wrapper rather than the heading so the subtitle is
          lifted too; static text would be painted beneath the img. */}
      <div className="relative p-4 font-medium text-foreground">
        <h1 className="text-xl leading-[1]">{title}</h1>
        <span className="text-sm opacity-50">{children}</span>
      </div>
    </div>
  );
}

// You, and the one setting this app has. The avatar is the trigger, and that is
// what buys the header back its room: the name and handle used to sit out on the
// bar spending a third of a 375px screen on text you already know, and they are
// only ever read to answer "who am I signed in as" — which is the question you
// are asking when you go looking for Sign out anyway.
function ProfileMenu({ me, onSignOut }: { me: ChatGrant["user"]; onSignOut: () => void }) {
  const { client } = useChatContext();
  const name = me.name ?? me.username ?? "Member";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account and settings"
        className="shrink-0 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {/* Read off the connected client, not the token grant: the grant carries
            id/name/username, while `image` is synced onto the *Stream* user
            server-side (upsertStreamUser), so `client.user` is where it lands. */}
        <UserAvatar name={name} image={client.user?.image} className="size-8 text-[11px]" />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-52">
        <div className="px-1.5 py-1">
          <p className="truncate text-sm font-medium">{name}</p>
          {me.username ? (
            <p className="truncate text-xs text-muted-foreground">@{me.username}</p>
          ) : null}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={onSignOut}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The bottom bar — thumb-height, where a phone's navigation goes.
//
// Last in the DOM, under the panels it switches, which is the order it's read
// in as well as the order it's drawn in: `Tabs` wires `aria-controls` both ways,
// so the tablist is still announced as the panel's control from below it.
//
// It is *inside* the groups screen rather than beside it, and that is the whole
// reason the conversation needs no code to hide it: ConversationScreen is an
// absolute z-20 layer over this entire subtree (see ChatShell), so opening a
// group covers the bar the same way it covers the list. Which is what a phone
// does — you are in a room, not at the top level any more.
function BottomNav() {
  return (
    <Tabs.List
      // env() is 0 everywhere but a real notched phone, where it's the home
      // indicator's strip. The frame's chrome is desktop-only for the mirrored
      // reason the StatusBar is (see phone-frame.tsx): a real phone brings its
      // own, and would otherwise draw it straight through these labels.
      className="flex shrink-0 items-stretch border-t border-border bg-background pb-[env(safe-area-inset-bottom)]"
    >
      <NavTab value="groups" icon={MessagesSquare}>
        Groups
      </NavTab>
      <NavTab value="recipes" icon={BookOpen}>
        Recipes
      </NavTab>
    </Tabs.List>
  );
}

// No sliding indicator down here. An underline is a top-tab idiom — at the
// bottom the icon itself is the indicator, which is why the pair is drawn as
// one unit and lights up together.
function NavTab({
  value,
  icon: Icon,
  children,
}: PropsWithChildren<{ value: string; icon: typeof BookOpen }>) {
  return (
    <Tabs.Tab
      value={value}
      className="flex flex-1 cursor-default flex-col items-center gap-0.5 py-2 text-muted-foreground transition-colors select-none hover:text-foreground focus-visible:outline-none data-[active]:text-foreground [&_svg]:size-5"
    >
      <Icon aria-hidden />
      <span className="text-[10px] font-medium">{children}</span>
    </Tabs.Tab>
  );
}

// Module scope, not inline arrows: a fresh component identity on every render
// would remount these subtrees each time.
const NoChannelListHeader = () => null;

// The list container. `children` is already the rendered GroupCards, so this
// only has to say how they stack — and the loading/error states the SDK would
// otherwise have drawn for us.
function GroupCardList({
  children,
  error,
  loading,
}: PropsWithChildren<ChannelListUIProps>) {
  if (error) {
    return (
      <p className="p-6 text-center text-sm text-destructive">
        Couldn’t load your groups. Pull down or reopen the app to retry.
      </p>
    );
  }
  if (loading) {
    return <p className="p-6 text-center text-sm text-muted-foreground">Loading groups...</p>;
  }
  return <div className="flex flex-col gap-2.5">{children}</div>;
}

function EmptyGroups() {
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div className="space-y-1.5">
        <p className="text-sm font-medium">No groups yet</p>
        <p className="text-xs text-muted-foreground">
          Create one and invite a friend — by username, link, or QR — to start cooking through
          what’s left in the fridge.
        </p>
      </div>
    </div>
  );
}

// How long a gap can be and still leave two messages from the same person in
// one run. Below it they read as one thought typed in bursts; above it, as
// someone coming back later, which deserves its own name and timestamp.
const GROUP_MESSAGES_WITHIN_MS = 5 * 60 * 1000;

// The open conversation. Slides over the group list as a full-screen layer so
// the list keeps its scroll position and websocket subscriptions underneath.
//
// It travels against the right edge in both directions, and the list never moves
// at all. That asymmetry is the point, and it is why this is a layer rather than
// a ScreenSwap: a room opens *over* where you were and leaves the way it came,
// which is the claim the screen is making — you stepped into a room, you did not
// go to another page. The pair sliding past each other would say the opposite.
//
// The layer travels light. Mounting Stream's list and composer is the heaviest
// commit this app makes — most of a second of blocked main thread on a dev
// build — and it used to sit between the tap and the first painted frame: a
// dead screen, then a lurch, while every other screen in the app answers its
// tap within a frame. (An earlier cut assembled the full room offscreen first,
// which spared the animation but not the wait — the freeze just happened
// parked, tap → nothing → whoosh.) So the tap now mounts only what this file
// owns — the chrome and a skeleton, a one-frame commit — and the slide starts
// immediately; Stream's furniture mounts once the layer has LANDED, when
// nothing is moving and a long commit has nothing to jank. Time to readable
// messages is unchanged; the dead time is spent showing an arriving room
// instead of a frozen list.
function ConversationScreen({ meId, onLeft }: { meId: string; onLeft: () => void }) {
  const { channel, setActiveChannel } = useChatContext();
  // Back clears the active channel outright, and a layer with no room left to
  // draw cannot slide anywhere. Hold the departing one until it is off-screen.
  const room = useDeparting(channel);

  // Has this room's slide landed, so the furniture may move in? Reset per room
  // (adjust-during-render, ScreenSwap's pattern) — without the reset, a room
  // reopened later would remember it was furnished and pay the whole mount in
  // the tap's commit again, which is the exact freeze this exists to prevent.
  const [furnished, setFurnished] = useState(false);
  const [seen, setSeen] = useState(room?.cid);
  if (seen !== room?.cid) {
    setSeen(room?.cid);
    setFurnished(false);
  }

  // Fallback for the paths that never fire animationend on the layer: reduced
  // motion (animate-none) and anything else that swallows the animation. The
  // timer starts after the mount commit, so it always lands past the slide.
  const cid = room?.cid;
  useEffect(() => {
    if (cid == null) return;
    const landed = setTimeout(
      () => setFurnished(true),
      prefersReducedMotion() ? 0 : SCREEN_MS + 80,
    );
    return () => clearTimeout(landed);
  }, [cid]);

  if (!room) return null;
  const leaving = !channel;

  return (
    <div
      // On the way out this is scenery lying over a live group list: `inert`
      // stops it taking the taps meant for what is now visible behind it.
      inert={leaving}
      // The arrival is the layer's own animation, so its end is the moment the
      // screen stops moving. animationend bubbles (the landing's cards, the
      // furniture's own fade) — hence both guards.
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && event.animationName === "screen-in-right") {
          setFurnished(true);
        }
      }}
      className={cn(
        "absolute inset-0 z-20 flex min-h-0 flex-col bg-background",
        // `alone` on the way out, because the list underneath never moves: this
        // layer is the only thing travelling, so it leaves on the departure curve
        // rather than the arrival one it came in on. 300ms either way.
        leaving ? slideOut("right", { alone: true }) : slideIn("right"),
      )}
    >
      {/* WithComponents, not ComponentProvider: this overrides one slot inside
          Channel's subtree, and merging leaves the rest of the SDK's defaults
          standing.

          The room is named rather than left to context, which is the one thing
          holding it changes: `useChatContext().channel` is already gone on the
          way out, and this subtree has a conversation to draw for as long as any
          of it is still on screen.

          Channel itself rides in the tap's commit — it is the light part (the
          list already watches every channel here, so there is nothing to fetch)
          and the header's controls need its context during the slide. */}
      <Channel channel={room}>
        <WithComponents
          overrides={{ MessageUI: MessageWithSender, MessageActions: GroupMessageActions }}
        >
          <Window>
            {/* px-2, not the groups screen's px-4: this bar opens with an icon
                button, which carries its own padding, and a phone puts its back
                arrow near the edge.

                Floated over the room rather than stacked above it, and that is
                what the glass is made of: backdrop-filter samples whatever is
                painted behind the element, and a bar sitting *above* the list in
                the flex column has only the layer's own bg-background back there
                — the frost would be a white rectangle on white, which is to say
                nothing at all. Absolute, the messages pass underneath and the
                blur finally has something to blur.

                `.str-chat__main-panel` (Window's own div) is already
                position:relative, so this hangs off the room and not off the
                sliding layer.

                The 56px is load-bearing twice over now: it is this bar's height
                AND the message list's top inset below, so h-14 and pt-14 move
                together or the oldest message ends up parked under the glass at
                the top of the scroll. */}
            <header
              className={cn(
                HEADER_BAR,
                "absolute inset-x-0 top-0 z-10 px-2",
                "border-b border-border/60 backdrop-blur-xl backdrop-saturate-150",
                // Opaque by default and translucent only where the blur will
                // actually land: without backdrop-filter, /70 is not frosted
                // glass, it is just a bar you can read the messages through.
                "bg-background/95 supports-[backdrop-filter]:bg-background/70",
              )}
            >
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Back to groups"
                className="opacity-50"
                onClick={() => setActiveChannel(undefined)}
              >
                <ArrowLeft aria-hidden />
              </Button>
              <p className="min-w-0 flex-1 truncate text-sm font-medium">
                {room.data?.name ?? "Group"}
              </p>

              <GroupMenu meId={meId} onLeft={onLeft} />
            </header>

            {furnished ? (
              // The fade is the furniture arriving in a place that already
              // exists — opacity only, so the long mount commit it rides in
              // never has to raster more than once.
              //
              // The pt-14 is the floating header's rent: the list now runs the
              // full height of the room, so without it the oldest message (and
              // the load-more spinner above it) sits under the glass once you
              // reach the top of the scroll. Reaching into the SDK's class the
              // way group-card.tsx reaches into its rendered markdown — Stream
              // sets no padding on this element, so nothing is being fought
              // here. That matters more than it looks: the SDK's ~1300 rules are
              // unlayered (see globals.css) and would beat a Tailwind utility on
              // cascade layer alone, whatever the specificity.
              //
              // The \_\_ is not decoration. Tailwind reads `_` in an arbitrary
              // variant as a space, so the BEM `__` in Stream's class silently
              // compiles to `.str-chat  message-list` — a selector that matches
              // nothing, emits no rule, and fails as a no-op rather than an
              // error. Escaped, it stays an underscore.
              <div className="flex min-h-0 flex-1 flex-col animate-in fade-in duration-200 motion-reduce:animate-none [&_.str-chat\_\_message-list]:pt-14">
                {/* Without a window the SDK groups purely by "same person,
                    nothing in between", so a reply hours later still merges
                    into the morning's run. */}
                <MessageList maxTimeBetweenGroupedMessages={GROUP_MESSAGES_WITHIN_MS} />
                {/* "Si Mas is thinking…" — driven by the ai_indicator events the
                    server sends around his reply (src/server/si-mas.ts). It sits
                    where a typing indicator would because that is what it is: the
                    group sees him react at once and reads the answer a second
                    later, which is most of what makes him feel quick. */}
                <AIStateIndicator />
                {/* The room's controls are Si Mas's own messages
                    (cook-bubble.tsx) — the conversation is the interface, and
                    there is no cook panel. This is the one exception, and it
                    sits here rather than in the header because an idle room's
                    only move belongs under the thumb, not beside "back".
                    Renders nothing once a cook is running. */}
                <StartCookBar meId={meId} />
                <MessageComposer focus />
              </div>
            ) : (
              <RoomSkeleton />
            )}
          </Window>
        </WithComponents>
      </Channel>
    </div>
  );
}

// What a conversation looks like from across the room: grey geometry where the
// last messages and the composer will be. It rides the slide so the layer
// arrives as a place rather than a blank sheet, and it is deliberately inert —
// nothing pulses or shimmers, so it neither competes with the slide nor fires
// animationend at the layer that is waiting for its own.
function RoomSkeleton() {
  return (
    <div aria-hidden className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col items-start justify-end gap-2.5 overflow-hidden px-4 py-3">
        <div className="h-9 w-40 rounded-2xl bg-muted" />
        <div className="h-14 w-56 rounded-2xl bg-muted" />
        <div className="h-9 w-32 self-end rounded-2xl bg-muted/70" />
        <div className="h-9 w-44 rounded-2xl bg-muted" />
      </div>
      <div className="shrink-0 border-t border-border p-3">
        <div className="h-10 rounded-full bg-muted" />
      </div>
    </div>
  );
}
