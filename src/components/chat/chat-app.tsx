"use client";

import "stream-chat-react/css/index.css";

import { useCallback, useEffect, useState, type PropsWithChildren } from "react";
import { useRouter } from "next/navigation";
import { Tabs } from "@base-ui/react/tabs";
import { ArrowLeft, BookOpen, LogOut, MessagesSquare, Plus } from "lucide-react";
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
import { slideIn, slideOut, useDeparting } from "@/components/screen-transition";
import { ApiError, apiFetch, postJson } from "@/lib/api";
import { cn } from "@/lib/utils";
import { UserAvatar } from "./avatar";
import { FormDialog } from "./form-dialog";
import { GroupCard } from "./group-card";
import { GroupMenu } from "./group-menu";
import { GroupToolbar } from "./group-toolbar";
import { InvitesPanel } from "./invites-panel";
import { GroupMessageActions } from "./message-actions";
import { MessageWithSender } from "./message-with-sender";
import { StartCookButton } from "./start-cook-button";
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

  const signOut = useCallback(async () => {
    await postJson("/api/auth/logout").catch(() => {});
    router.replace("/login");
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
  // "New" makes a *group*, so it sits at the foot of the group list rather than
  // in the app bar. That ties it to the thing it acts on: it comes and goes with
  // the Groups tab, where the bar kept offering it over on Recipes too.
  //
  // useCallback rather than an inline arrow for the same reason GroupCardList
  // itself sits at module scope: ComponentProvider takes component *identities*,
  // and a fresh one each render would remount the list. `onCreate` is memoized
  // in ChatShell to hold up this end of it.
  const ListUI = useCallback(
    (props: ChannelListUIProps) => <GroupCardList {...props} onCreate={onCreate} />,
    [onCreate],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className={cn(HEADER_BAR, "px-4")}>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">MasAsk</p>

        <ProfileMenu me={me} onSignOut={onSignOut} />
      </header>

      <div className = "h-48 w-[calc(100%-1rem)] bg-red-500 p-4 flex m-2 rounded-xl">
        <h1 className = "text-lg font-medium text-white mt-auto flex">Feelin' lucky today, {me.name || me.username}?</h1>
      </div>

      <InvitesPanel onChanged={onInviteChanged} />

      <Tabs.Root defaultValue="groups" className="flex min-h-0 flex-1 flex-col">
        <Tabs.Panel keepMounted value="groups" className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <ComponentProvider
            value={{
              ChannelListUI: ListUI,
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
        </Tabs.Panel>

        {/* No keepMounted: the shelf is one fetch of a list that only changes
            when a cook finishes, and it holds no subscription to lose. */}
        <Tabs.Panel value="recipes" className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <RecipeShelf />
        </Tabs.Panel>

        <BottomNav />
      </Tabs.Root>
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
//
// "New" is the last thing in the stack, under the rooms: the cap is three, so
// the foot of the list is a place you can always see without scrolling, and the
// button reads as the empty slot after the groups you already have. It rides
// the same column as the cards, so it stretches to their width for free. Both
// early returns drop it, which is the point — neither a list that failed to
// load nor one still loading knows yet whether you have a slot left to fill.
function GroupCardList({
  children,
  error,
  loading,
  onCreate,
}: PropsWithChildren<ChannelListUIProps & { onCreate: () => void }>) {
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
  return (
    <div className="flex flex-col gap-2.5">
      {children}
      <Button size="sm" onClick={onCreate}>
        <Plus aria-hidden />
        New
      </Button>
    </div>
  );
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
function ConversationScreen({ meId, onLeft }: { meId: string; onLeft: () => void }) {
  const { channel, setActiveChannel } = useChatContext();
  // Back clears the active channel outright, and a layer with no room left to
  // draw cannot slide anywhere. Hold the departing one until it is off-screen.
  const room = useDeparting(channel);
  if (!room) return null;
  const leaving = !channel;

  return (
    <div
      // On the way out this is scenery lying over a live group list: `inert`
      // stops it taking the taps meant for what is now visible behind it.
      inert={leaving}
      className={cn(
        "absolute inset-0 z-20 flex min-h-0 flex-col bg-background",
        leaving ? slideOut("right") : slideIn("right"),
      )}
    >
      {/* WithComponents, not ComponentProvider: this overrides one slot inside
          Channel's subtree, and merging leaves the rest of the SDK's defaults
          standing.

          The room is named rather than left to context, which is the one thing
          holding it changes: `useChatContext().channel` is already gone on the
          way out, and this subtree has a conversation to draw for as long as any
          of it is still on screen. */}
      <Channel channel={room}>
        <WithComponents
          overrides={{ MessageUI: MessageWithSender, MessageActions: GroupMessageActions }}
        >
          <Window>
            {/* px-2, not the groups screen's px-4: this bar opens with an icon
                button, which carries its own padding, and a phone puts its back
                arrow near the edge. */}
            <header className={cn(HEADER_BAR, "px-2")}>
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

              {/* The room's controls are Si Mas's own messages
                  (cook-bubble.tsx) — the conversation is the interface, and
                  there is no cook panel. This is the one exception: an idle
                  room has no bubble to hang "start" on. Renders nothing once a
                  cook is running. */}
              <StartCookButton meId={meId} />

              <GroupMenu meId={meId} onLeft={onLeft} />
            </header>
            {/* Without a window the SDK groups purely by "same person, nothing
                in between", so a reply hours later still merges into the
                morning's run. */}
            <MessageList maxTimeBetweenGroupedMessages={GROUP_MESSAGES_WITHIN_MS} />
            {/* "Si Mas is thinking…" — driven by the ai_indicator events the
                server sends around his reply (src/server/si-mas.ts). It sits
                where a typing indicator would because that is what it is: the
                group sees him react at once and reads the answer a second
                later, which is most of what makes him feel quick. */}
            <AIStateIndicator />
            <MessageComposer focus />
          </Window>
        </WithComponents>
      </Channel>
    </div>
  );
}
