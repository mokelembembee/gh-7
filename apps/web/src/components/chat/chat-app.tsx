"use client";

import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useNavigate } from "@tanstack/react-router";
import { BookOpen, Carrot, Image as ImageIcon, LogOut, MessagesSquare, Plus } from "lucide-react";
import { AppShell } from "@/components/app-shell";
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
import { postJson } from "@/lib/api";
import { recordId, type ChatGroup } from "@gh7/core/chat";
import { UserAvatar } from "./avatar";
import { FormDialog } from "./form-dialog";
import { ItemsPanel } from "./items-panel";
import { RecipeShelf } from "./recipe-shelf";
import { usePantry } from "./use-pantry";
import { SurrealProvider, useSurreal, useLiveQuery, type Boot } from "./surreal-provider";
import { useGroups } from "./use-groups";
import { Conversation, type Group } from "./conversation";

export function ChatApp() {
  return (
    <SurrealProvider fallback={(boot) => <BootScreen boot={boot} />}>
      <ChatShell />
    </SurrealProvider>
  );
}

function BootScreen({ boot }: { boot: Exclude<Boot, { phase: "ready" }> }) {
  const signOut = async () => {
    await postJson("/api/auth/logout").catch(() => {});
    window.location.href = "/login";
  };
  return (
    <main className="grid h-full place-items-center overflow-y-auto bg-muted/30 p-5">
      <div className="w-full space-y-3">
        {boot.phase === "loading" ? (
          <p className="text-center text-sm text-muted-foreground">Connecting…</p>
        ) : (
          <>
            <h1 className="text-base font-semibold">Couldn’t connect to chat</h1>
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

function ChatShell() {
  const navigate = useNavigate();
  const { me } = useSurreal();
  const name = me.name ?? me.username ?? "Member";
  const onboarded = useOnboarded();
  useEffect(() => {
    if (onboarded === false) navigate({ to: "/onboarding", replace: true });
  }, [onboarded, navigate]);

  const [tab, setTab] = useState<"groups" | "recipes" | "items">("groups");
  const [recipesEpoch, setRecipesEpoch] = useState(0);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<Group | null>(null);
  const kitchen = usePantry();

  const signOut = async () => {
    await postJson("/api/auth/logout").catch(() => {});
    navigate({ to: "/login", replace: true });
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-background text-foreground">
      <AppShell
        title="Mystereat"
        trailing={<ProfileMenu name={name} username={me.username} onSignOut={signOut} />}
        value={tab}
        onValueChange={(v) => {
          if (v === "recipes") setRecipesEpoch((e) => e + 1);
          setTab(v as typeof tab);
        }}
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
              <div className="mx-auto w-full max-w-6xl px-3 md:px-6">
                <GroupsList meId={me.id} onOpen={setOpen} onCreate={() => setCreating(true)} />
              </div>
            ),
          },
          {
            value: "recipes",
            label: "Recipes",
            icon: BookOpen,
            scene: {
              image: "/bg-2.png",
              title: `Look what you’ve made, ${name}.`,
              caption: "Every dish you cooked your way to.",
            },
            body: (
              <div className="mx-auto w-full max-w-6xl px-3 md:px-6">
                {recipesEpoch > 0 ? <RecipeShelf key={recipesEpoch} /> : null}
              </div>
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

      {open ? (
        <Conversation
          group={open}
          meId={me.id}
          onBack={() => setOpen(null)}
          onLeft={() => setOpen(null)}
        />
      ) : null}

      {creating ? (
        <FormDialog
          title="Create a group"
          description="You can be in at most 3 groups at a time — creating one takes a slot."
          label="Group name"
          placeholder="cook-together"
          submitLabel="Create group"
          onClose={() => setCreating(false)}
          onSubmit={async (name) => {
            await postJson("/api/chat/groups", { name });
          }}
        />
      ) : null}
    </div>
  );
}

function useMyMemberships(meId: string): Map<string, "invited" | "joined"> {
  const rows = useLiveQuery<{ out: string; status: "invited" | "joined" }>(
    "SELECT out, status FROM member WHERE in = type::record('user', $uid)",
    { uid: recordId(meId) },
    ["member"],
  );
  return useMemo(() => new Map((rows ?? []).map((r) => [r.out, r.status])), [rows]);
}

function GroupsList({
  meId,
  onOpen,
  onCreate,
}: {
  meId: string;
  onOpen: (g: Group) => void;
  onCreate: () => void;
}) {
  const groups = useGroups();
  const mine = useMyMemberships(meId);
  const joined = (groups ?? []).filter((g) => mine.get(g.id) === "joined");
  const invited = (groups ?? []).filter((g) => mine.get(g.id) === "invited");

  const accept = (g: ChatGroup) =>
    postJson(`/api/chat/groups/${recordId(g.id)}/invites/accept`).catch(() => {});
  const reject = (g: ChatGroup) =>
    postJson(`/api/chat/groups/${recordId(g.id)}/invites/reject`).catch(() => {});

  return (
    <>
      {invited.length > 0 ? (
        <div className="mb-3 space-y-2">
          <h2 className="px-3 text-sm font-medium">Invites</h2>
          {invited.map((g) => (
            <div key={g.id} className="flex items-center gap-2 rounded-lg border border-border p-3">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{g.name}</span>
              <Button size="sm" onClick={() => accept(g)}>
                Accept
              </Button>
              <Button size="sm" variant="ghost" onClick={() => reject(g)}>
                Decline
              </Button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="mb-2 flex items-center justify-between gap-2 px-3">
        <h2 className="font-medium">Your Cooking Groups</h2>
        <Button size="sm" onClick={onCreate}>
          <Plus aria-hidden />
          New
        </Button>
      </div>

      {groups === null ? (
        <p className="p-6 text-center text-sm text-muted-foreground">Loading groups…</p>
      ) : joined.length === 0 ? (
        <div className="grid place-items-center p-6 text-center">
          <div className="space-y-1.5">
            <p className="text-sm font-medium">No groups yet</p>
            <p className="text-xs text-muted-foreground">
              Create one and invite a friend — by username, link, or QR — to start cooking through
              what’s left in the fridge.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {joined.map((g) => {
            const state = (g.cook as { state?: string } | undefined)?.state;
            return (
              <button
                key={g.id}
                onClick={() => onOpen({ id: g.id, name: g.name, host: g.host })}
                className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 text-left transition hover:border-primary/40"
              >
                <UserAvatar name={g.name} className="size-10" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{g.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {state && state !== "idle"
                      ? `Cooking — ${state.replace(/_/g, " ")}`
                      : "Tap to open"}
                  </p>
                </div>
                {g.host === meId ? (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    host
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

function ProfileMenu({
  name,
  username,
  onSignOut,
}: {
  name: string;
  username?: string;
  onSignOut: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Account and settings"
        className="shrink-0 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <UserAvatar name={name} className="size-8 text-[11px]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <div className="px-1.5 py-1">
          <p className="truncate text-sm font-medium">{name}</p>
          {username ? <p className="truncate text-xs text-muted-foreground">@{username}</p> : null}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link to="/credits" />}>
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
