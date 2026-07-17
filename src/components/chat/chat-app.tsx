"use client";

import "stream-chat-react/css/index.css";

import {
  useCallback,
  useEffect,
  useReducer,
  useState,
  type PropsWithChildren,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Carrot,
  Image as ImageIcon,
  LogOut,
  MessagesSquare,
  Plus,
} from "lucide-react";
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
import { AppShell, HEADER_BAR } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOnboarded } from "@/components/prefs/use-prefs";
import { NAV_BACK } from "@/components/route-swap";
import { SCREEN_MS, slideIn, slideOut, useDeparting } from "@/components/screen-transition";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { ApiError, apiFetch, postJson } from "@/lib/api";
import { cn } from "@/lib/utils";
import { UserAvatar } from "./avatar";
import { FormDialog } from "./form-dialog";
import { GroupCard } from "./group-card";
import { GroupMenu } from "./group-menu";
import { InvitesPanel } from "./invites-panel";
import { ItemsPanel } from "./items-panel";
import { GroupMessageActions } from "./message-actions";
import { MessageWithSender } from "./message-with-sender";
import { StartCookBar } from "./start-cook-bar";
import { RecipeShelf } from "./recipe-shelf";
import { usePantry } from "./use-pantry";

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
            placeholder="cook-together"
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
  const name = me.name ?? me.username ?? "Member";
  const kitchen = usePantry();

  // Which tab is open lives here rather than inside the shell (AppShell is
  // controlled) because the recipes epoch below has to see the switch happen.
  const [tab, setTab] = useState<DashboardTab>("groups");
  // The shelf used to refetch by simply not being kept mounted; the strip
  // keeps every panel mounted, so freshness moves here: each visit remounts
  // the shelf (key) and with it the fetch — a dish unlocked since your last
  // look still shows up. Zero means "never visited", so a shelf nobody opens
  // never fetches, same as before.
  const [recipesEpoch, setRecipesEpoch] = useState(0);
  const openTab = (next: DashboardTab) => {
    if (next === "recipes") setRecipesEpoch((epoch) => epoch + 1);
    setTab(next);
  };

  // The shell's nav rides *inside* this screen rather than beside it, and that is
  // the whole reason the conversation needs no code to hide it: ConversationScreen
  // is an absolute z-20 layer over this entire subtree (see ChatShell), so opening
  // a group covers the nav the same way it covers the list. Which is what a phone
  // does — you are in a room, not at the top level any more.
  return (
    <AppShell
      title="MasAsk"
      trailing={<ProfileMenu me={me} onSignOut={onSignOut} />}
      value={tab}
      onValueChange={(value) => openTab(value as DashboardTab)}
      tabs={[
        {
          value: "groups",
          label: "Groups",
          icon: MessagesSquare,
          scene: {
            image: "/bg-1.png",
            title: `Feelin’ lucky today, ${name}?`,
            caption: "Let’s cook a new dish!",
          },
          body: (
            <div className="px-3">
              <InvitesPanel onChanged={onInviteChanged} />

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
          ),
        },
        {
          value: "recipes",
          label: "Recipes",
          icon: BookOpen,
          // The shelf's own words, because the shelf is a different promise
          // from the group list: you don't come here to start something, you
          // come to see what you already finished.
          scene: {
            image: "/bg-2.png",
            title: `Look what you’ve made, ${name}.`,
            caption: "Every dish you cooked your way to.",
          },
          body: (
            <div className="px-3">{recipesEpoch > 0 ? <RecipeShelf key={recipesEpoch} /> : null}</div>
          ),
        },
        {
          value: "items",
          label: "Items",
          icon: Carrot,
          scene: {
            image: "/bg-1.png",
            title: `What's in the kitchen, ${name}?`,
            caption: "What you have, and where to get more.",
          },
          // The kitchen's data lives up in this screen (usePantry), so the
          // panel is a pure view and staying mounted costs it nothing.
          body: (
            <ItemsPanel
              pantry={kitchen.pantry}
              catalog={kitchen.catalog}
              loading={kitchen.loading}
              onSave={kitchen.save}
            />
          ),
        },
      ]}
    />
  );
}

type DashboardTab = "groups" | "recipes" | "items";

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
        {/* The ingredient photos are other people's work, used under CC-BY-SA
            and friends, and the credit is a condition of using them — see
            src/app/credits/page.tsx. This menu is where it can live: the app has
            no settings screen and no footer, and an unreachable credits page
            honours nothing. */}
        {/* `render`, not `asChild`: this menu is Base UI (see ui/dropdown-menu.tsx),
            same as the group menu's trigger next door. */}
        <DropdownMenuItem render={<Link href="/credits" />}>
          <ImageIcon aria-hidden />
          Photo credits
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onSignOut}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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

// The three ways a room ends under the person standing in it: they left it, a
// host removed them, or the group was deleted (which leaveGroup does itself
// when the last member out turns off the lights — see src/server/groups.ts).
//
// Stream answers all three the same way, and that is why they are one list
// here: `_handleClientEvent` marks the Channel object `disconnected`, and from
// that moment every use of it throws. See ConversationScreen.
const ROOM_ENDED = [
  "notification.removed_from_channel",
  "channel.deleted",
  "notification.channel_deleted",
] as const;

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
  const { channel, client, setActiveChannel } = useChatContext();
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

  // A room can end while you are still standing in it (see ROOM_ENDED), and
  // Stream's answer is to mark the Channel object `disconnected`. Every use of
  // it then throws "You can't use a channel after client.disconnect() was
  // called" — which is the SDK's message and not the truth: nothing
  // disconnected the client, the socket is fine and every other room still
  // works. This one channel is dead, and the error only names disconnect()
  // because that is the other way to kill one.
  //
  // Leaving is the case that made this load-bearing: the server removes the
  // membership, so the event lands on the *open* room, a beat before the
  // request that caused it even answers.
  //
  // Watching the client rather than the channel is the whole reason this works,
  // and it is an ordering argument, not a preference. Stream's own <Channel>
  // reads channel.getConfig() on every render, and its channel-level listener
  // answers this same event by dispatching — that is, by re-rendering the
  // subtree that is about to throw. dispatchEvent runs client listeners before
  // channel listeners, so ours lands first and in the same batch: React renders
  // parents first, `ended` below has already pulled <Channel> out by then, and
  // the update that would have thrown is discarded along with it.
  //
  // Keyed to the DEPARTING room, not the open one — leaving clears the active
  // channel on the way out, and a subscription torn down at that moment would
  // never hear its own room end.
  const [, roomEnded] = useReducer((ticks: number) => ticks + 1, 0);
  useEffect(() => {
    if (cid == null) return;
    const watching = ROOM_ENDED.map((type) =>
      client.on(type, (event) => {
        if (event.cid !== cid) return;
        // Re-render now, so `ended` is read on the frame the room dies rather
        // than whenever something else happens to render us next.
        roomEnded();
        // Nothing left to stand in. A no-op for the person who left — that path
        // closes the room on its way out — and the way out for everyone else.
        setActiveChannel(undefined);
      }),
    );
    return () => watching.forEach((subscription) => subscription.unsubscribe());
  }, [cid, client, setActiveChannel]);

  if (!room) return null;
  const leaving = !channel;
  // A dead room cannot be handed to Stream's <Channel> at all (see above), so
  // one that ends mid-exit finishes its slide the way every room begins one:
  // its own chrome, and a skeleton where the messages were. Only a *dead* room
  // loses its furniture — back out of a live one and it still slides away fully
  // drawn, which is the entire point of holding it.
  const ended = room.disconnected;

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
      {ended ? (
        // The room's own `relative` box, standing in for the one Window draws
        // (`.str-chat__main-panel`) so the header still has something to hang
        // off. Nothing in here needs a channel: the name is plain data on the
        // dead object, and `back` belongs to the chat, not the room.
        <div className="relative flex min-h-0 flex-1 flex-col">
          <RoomHeader room={room} onBack={() => setActiveChannel(undefined)} />
          <RoomSkeleton />
        </div>
      ) : (
      /* WithComponents, not ComponentProvider: this overrides one slot inside
          Channel's subtree, and merging leaves the rest of the SDK's defaults
          standing.

          The room is named rather than left to context, which is the one thing
          holding it changes: `useChatContext().channel` is already gone on the
          way out, and this subtree has a conversation to draw for as long as any
          of it is still on screen.

          Channel itself rides in the tap's commit — it is the light part (the
          list already watches every channel here, so there is nothing to fetch)
          and the header's controls need its context during the slide. */
        <Channel channel={room}>
          <WithComponents
            overrides={{ MessageUI: MessageWithSender, MessageActions: GroupMessageActions }}
          >
            <Window>
              <RoomHeader room={room} onBack={() => setActiveChannel(undefined)}>
                <GroupMenu meId={meId} onLeft={onLeft} />
              </RoomHeader>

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
      )}
    </div>
  );
}

// The room's bar: back, the group's name, and whatever the room wants beside it.
//
// px-2, not the groups screen's px-5: this bar opens with an icon button, which
// carries its own padding, and a phone puts its back arrow near the edge.
//
// Floated over the room rather than stacked above it, and that is what the glass
// is made of: backdrop-filter samples whatever is painted behind the element,
// and a bar sitting *above* the list in the flex column has only the layer's own
// bg-background back there — the frost would be a white rectangle on white,
// which is to say nothing at all. Absolute, the messages pass underneath and the
// blur finally has something to blur. Whatever it hangs off must be positioned:
// `.str-chat__main-panel` (Window's own div) already is, and the dead room's
// stand-in box says `relative` for the same reason.
//
// The 56px is load-bearing twice over: it is this bar's height AND the message
// list's top inset, so h-14 and pt-14 move together or the oldest message ends
// up parked under the glass at the top of the scroll.
//
// `room` is read, never used — the name is plain data that outlives the channel
// it came on, which is what lets a room that has ended still say what it was on
// the way out.
function RoomHeader({
  room,
  onBack,
  children,
}: PropsWithChildren<{ room: StreamChannel; onBack: () => void }>) {
  return (
    <header
      className={cn(
        HEADER_BAR,
        "absolute inset-x-0 top-0 z-10 px-2",
        "border-b border-border/60 backdrop-blur-xl backdrop-saturate-150",
        // Opaque by default and translucent only where the blur will actually
        // land: without backdrop-filter, /70 is not frosted glass, it is just a
        // bar you can read the messages through.
        "bg-background/95 supports-[backdrop-filter]:bg-background/70",
      )}
    >
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Back to groups"
        className="opacity-50"
        onClick={onBack}
      >
        <ArrowLeft aria-hidden />
      </Button>
      <p className="min-w-0 flex-1 truncate text-sm font-medium">{room.data?.name ?? "Group"}</p>

      {children}
    </header>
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
