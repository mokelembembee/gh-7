"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ImagePlus, Send, UserPlus, LogOut, MoreVertical } from "lucide-react";
import {
  everyoneSubmitted,
  missingIngredients,
  type CookSession,
  type MemberConstraints,
} from "@gh7/core/cook";
import { DEFAULT_PREFS } from "@gh7/core/search";
import { apiFetch, postJson } from "@/lib/api";
import { recordId, type ChatMessage } from "@gh7/core/chat";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "./avatar";
import { IngredientPicker } from "./ingredient-picker";
import { PatunganForm } from "./patungan-form";
import { InviteDialog } from "./invite-dialog";
import { useMessages } from "./use-messages";
import {
  useCook,
  useMembers,
  useIngredientCatalog,
  useMyKitchen,
  nameOf,
  type Member,
} from "./use-cook";

export type Group = { id: string; name: string; host: string };

export function Conversation({
  group,
  meId,
  onBack,
  onLeft,
}: {
  group: Group;
  meId: string;
  onBack: () => void;
  onLeft: () => void;
}) {
  const gid = recordId(group.id);
  const messages = useMessages(group.id);
  const members = useMembers(group.id);
  const session = useCook(group.id);
  const isHost = group.host === meId;
  const nameFor = useMemo(() => {
    const map = new Map(members.map((m) => [m.id, m.name] as const));
    return (uid: string) => map.get(uid) ?? "Member";
  }, [members]);

  const [invite, setInvite] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [quoted, setQuoted] = useState<ChatMessage | null>(null);

  const leave = async () => {
    await postJson(`/api/chat/groups/${gid}/leave`).catch(() => {});
    onLeft();
  };

  return (
    <div className="absolute inset-0 z-20 flex min-h-0 flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border/60 px-2">
        <Button size="icon-sm" variant="ghost" aria-label="Back" onClick={onBack}>
          <ArrowLeft aria-hidden />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{group.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {members.filter((m) => m.status === "joined").length} member
            {members.filter((m) => m.status === "joined").length === 1 ? "" : "s"}
          </p>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Invite" onClick={() => setInvite(true)}>
          <UserPlus aria-hidden />
        </Button>
        <div className="relative">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Menu"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <MoreVertical aria-hidden />
          </Button>
          {menuOpen ? (
            <div
              className="absolute right-0 top-9 z-30 w-40 rounded-md border border-border bg-popover p-1 shadow-md"
              onMouseLeave={() => setMenuOpen(false)}
            >
              <button
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm text-destructive hover:bg-muted"
                onClick={leave}
              >
                <LogOut aria-hidden className="size-4" /> Leave group
              </button>
            </div>
          ) : null}
        </div>
      </header>

      <Timeline
        messages={messages}
        meId={meId}
        nameFor={nameFor}
        onQuote={setQuoted}
        isHost={isHost}
        gid={gid}
      />

      <CookBar
        session={session}
        gid={gid}
        meId={meId}
        isHost={isHost}
        members={members}
        nameFor={nameFor}
      />

      <Composer gid={gid} quoted={quoted} clearQuote={() => setQuoted(null)} nameFor={nameFor} />

      {invite ? <InviteDialog groupId={gid} onClose={() => setInvite(false)} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// timeline
// ---------------------------------------------------------------------------

function Timeline({
  messages,
  meId,
  nameFor,
  onQuote,
  isHost,
  gid,
}: {
  messages: ChatMessage[] | null;
  meId: string;
  nameFor: (uid: string) => string;
  onQuote: (m: ChatMessage) => void;
  isHost: boolean;
  gid: string;
}) {
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  if (messages === null)
    return <div className="flex-1 p-6 text-center text-sm text-muted-foreground">Loading…</div>;

  const byId = new Map(messages.map((m) => [m.id, m] as const));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 py-3">
      {messages.length === 0 ? (
        <p className="m-auto text-sm text-muted-foreground">No messages yet — say hello.</p>
      ) : null}
      {messages.map((m) => (
        <MessageRow
          key={m.id}
          m={m}
          meId={meId}
          nameFor={nameFor}
          quotedMsg={m.quoted ? byId.get(m.quoted) : undefined}
          onQuote={onQuote}
          isHost={isHost}
          gid={gid}
        />
      ))}
      <div ref={bottom} />
    </div>
  );
}

function MessageRow({
  m,
  meId,
  nameFor,
  quotedMsg,
  onQuote,
  isHost,
  gid,
}: {
  m: ChatMessage;
  meId: string;
  nameFor: (uid: string) => string;
  quotedMsg?: ChatMessage;
  onQuote: (m: ChatMessage) => void;
  isHost: boolean;
  gid: string;
}) {
  const [acting, setActing] = useState(false);
  const mine = m.sender === meId;

  if (m.kind === "system")
    return <p className="my-1 text-center text-xs text-muted-foreground">{m.text}</p>;

  const isMyster = m.kind === "automod";
  const deleted = Boolean(m.deleted_at);

  return (
    <div className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
      {!mine ? (
        <span className="mb-0.5 ml-1 text-[11px] text-muted-foreground">
          {isMyster ? "Myster" : nameFor(m.sender)}
        </span>
      ) : null}
      <div
        className={cn(
          "group relative max-w-[78%] rounded-2xl px-3 py-2 text-sm",
          deleted
            ? "bg-muted text-muted-foreground italic"
            : isMyster
              ? "bg-secondary text-secondary-foreground"
              : mine
                ? "bg-[var(--brand-primary,#5978ff)] text-white"
                : "bg-secondary text-secondary-foreground",
        )}
        onClick={() => !deleted && setActing((v) => !v)}
      >
        {quotedMsg ? (
          <div className="mb-1 rounded-md border-l-2 border-current/40 bg-black/5 px-2 py-1 text-xs opacity-80">
            <span className="font-medium">{nameFor(quotedMsg.sender)}</span>:{" "}
            {quotedMsg.text || "(deleted)"}
          </div>
        ) : null}
        {m.attachments?.length ? (
          <div className="mb-1 flex flex-wrap gap-1">
            {m.attachments.map((url) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={url} src={url} alt="" className="max-h-48 rounded-lg" />
            ))}
          </div>
        ) : null}
        <span className="whitespace-pre-wrap break-words">
          {deleted ? "This message was deleted" : m.text}
        </span>
        {m.edited_at && !deleted ? (
          <span className="ml-1 text-[10px] opacity-60">(edited)</span>
        ) : null}
        {m.pinned ? <span className="ml-1 text-[10px] opacity-70">📌</span> : null}
      </div>
      {acting && !deleted ? (
        <MessageActions
          m={m}
          mine={mine}
          isHost={isHost}
          gid={gid}
          onQuote={() => {
            onQuote(m);
            setActing(false);
          }}
          onDone={() => setActing(false)}
        />
      ) : null}
    </div>
  );
}

const REACTIONS = ["👍", "❤️", "😂", "🔥", "🎉"];

function MessageActions({
  m,
  mine,
  isHost,
  gid,
  onQuote,
  onDone,
}: {
  m: ChatMessage;
  mine: boolean;
  isHost: boolean;
  gid: string;
  onQuote: () => void;
  onDone: () => void;
}) {
  const mid = recordId(m.id);
  const react = (emoji: string) =>
    postJson(`/api/chat/messages/${mid}/react`, { emoji, on: true }).catch(() => {});
  const del = () =>
    postJson(`/api/chat/messages/${mid}/delete`)
      .then(onDone)
      .catch(() => {});
  const edit = async () => {
    const text = prompt("Edit message", m.text);
    if (text != null && text.trim())
      await postJson(`/api/chat/messages/${mid}/edit`, { text }).catch(() => {});
    onDone();
  };
  const pin = () =>
    postJson(`/api/chat/groups/${gid}/pin`, { messageId: m.id, pinned: !m.pinned })
      .then(onDone)
      .catch(() => {});

  return (
    <div className="mt-0.5 flex items-center gap-1 rounded-full border border-border bg-popover px-1.5 py-1 text-sm shadow-sm">
      {REACTIONS.map((e) => (
        <button
          key={e}
          className="rounded px-1 hover:bg-muted"
          onClick={() => react(e).then(onDone)}
        >
          {e}
        </button>
      ))}
      <button className="rounded px-1.5 text-xs hover:bg-muted" onClick={onQuote}>
        Reply
      </button>
      {mine ? (
        <>
          <button className="rounded px-1.5 text-xs hover:bg-muted" onClick={edit}>
            Edit
          </button>
          <button className="rounded px-1.5 text-xs text-destructive hover:bg-muted" onClick={del}>
            Delete
          </button>
        </>
      ) : null}
      {isHost ? (
        <button className="rounded px-1.5 text-xs hover:bg-muted" onClick={pin}>
          {m.pinned ? "Unpin" : "Pin"}
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// composer
// ---------------------------------------------------------------------------

function Composer({
  gid,
  quoted,
  clearQuote,
  nameFor,
}: {
  gid: string;
  quoted: ChatMessage | null;
  clearQuote: () => void;
  nameFor: (uid: string) => string;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const send = async (attachments?: string[]) => {
    const body = {
      text: text.trim(),
      ...(quoted ? { quoted: quoted.id } : {}),
      ...(attachments ? { attachments } : {}),
    };
    if (!body.text && !attachments?.length) return;
    setBusy(true);
    try {
      await postJson(`/api/chat/groups/${gid}/messages`, body);
      setText("");
      clearQuote();
    } catch {
      /* surfaced by the timeline not updating; keep the text */
    } finally {
      setBusy(false);
    }
  };

  const upload = async (file: File) => {
    try {
      const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
      const { uploadUrl, publicUrl } = await apiFetch<{ uploadUrl: string; publicUrl: string }>(
        "/api/chat/upload",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ contentType: file.type, ext }),
        },
      );
      await fetch(uploadUrl, { method: "PUT", headers: { "content-type": file.type }, body: file });
      await send([publicUrl]);
    } catch {
      alert("Image uploads aren't set up on this server.");
    }
  };

  return (
    <div className="shrink-0 border-t border-border p-2">
      {quoted ? (
        <div className="mb-1 flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-xs">
          <span className="min-w-0 flex-1 truncate">
            Replying to <b>{nameFor(quoted.sender)}</b>: {quoted.text}
          </span>
          <button className="text-muted-foreground" onClick={clearQuote}>
            ✕
          </button>
        </div>
      ) : null}
      <div className="flex items-end gap-1.5">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
        />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Add image"
          onClick={() => fileRef.current?.click()}
        >
          <ImagePlus aria-hidden />
        </Button>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          rows={1}
          placeholder="Message…"
          className="max-h-28 min-h-9 flex-1 resize-none rounded-2xl border border-border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring/40"
        />
        <Button
          size="icon"
          aria-label="Send"
          disabled={busy || !text.trim()}
          onClick={() => send()}
        >
          <Send aria-hidden />
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// the cook bar — the room's controls, reading the live session
// ---------------------------------------------------------------------------

function CookBar({
  session,
  gid,
  meId,
  isHost,
  members,
  nameFor,
}: {
  session: CookSession;
  gid: string;
  meId: string;
  isHost: boolean;
  members: Member[];
  nameFor: (uid: string) => string;
}) {
  const catalog = useIngredientCatalog();
  const kitchen = useMyKitchen();
  const [picker, setPicker] = useState(false);
  const [patungan, setPatungan] = useState(false);
  const [busy, setBusy] = useState(false);
  const myUid = recordId(meId);

  const post = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      await postJson(`/api/chat/groups/${gid}/cook/${path}`, body);
    } catch (e) {
      alert(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  const joined = members.filter((m) => m.status === "joined").map((m) => m.id);
  const name = (id: string) => nameOf(catalog, id);

  let body: React.ReactNode = null;
  switch (session.state) {
    case "idle":
      body = isHost ? (
        <Bar
          label="Ready to cook?"
          action={
            <Btn busy={busy} onClick={() => post("advance")}>
              Start a cook
            </Btn>
          }
        />
      ) : null;
      break;
    case "waiting_inputs": {
      const answered = Object.keys(session.pantry ?? {}).length;
      body = (
        <Bar
          label={`Collecting fridges — ${answered}/${joined.length} in`}
          action={
            <>
              <Btn onClick={() => setPicker(true)}>What's in my fridge</Btn>
              {isHost && everyoneSubmitted(session, joined) ? (
                <Btn busy={busy} onClick={() => post("advance")}>
                  Pick the dish
                </Btn>
              ) : null}
            </>
          }
        />
      );
      break;
    }
    case "waiting_ingredients": {
      const missing = missingIngredients(session);
      const got = session.got ?? [];
      body = (
        <div className="space-y-2 px-3 py-2">
          <p className="text-xs font-medium text-muted-foreground">
            Shopping list — I'm not telling you what it's for yet.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {missing.map((id) => {
              const have = got.includes(id);
              return (
                <button
                  key={id}
                  onClick={() => post("checklist", { ingredient: id, got: !have })}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs",
                    have ? "border-green-500 bg-green-500/10 line-through" : "border-border",
                  )}
                >
                  {have ? "✓ " : ""}
                  {name(id)}
                </button>
              );
            })}
            {missing.length === 0 ? (
              <span className="text-xs text-muted-foreground">Nothing left to buy.</span>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Btn onClick={() => setPatungan(true)}>Patungan</Btn>
            {isHost ? (
              <>
                <Btn busy={busy} onClick={() => post("reroll")}>
                  Different dish
                </Btn>
                <Btn busy={busy} onClick={() => post("advance")}>
                  Start cooking
                </Btn>
              </>
            ) : null}
          </div>
        </div>
      );
      break;
    }
    case "cooking":
      body = (
        <div className="space-y-1.5 px-3 py-2">
          <p className="text-sm">
            You've got what you need — cook it out between you. I'll tell you what it was after.
          </p>
          {session.dish?.steps?.length ? (
            <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
              {session.dish.steps.slice(0, 12).map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          ) : null}
          {isHost ? (
            <Btn busy={busy} onClick={() => post("advance")}>
              We're done
            </Btn>
          ) : null}
        </div>
      );
      break;
    case "finished":
      body = (
        <div className="space-y-1.5 px-3 py-2">
          {session.reveal ? (
            <p className="text-sm">
              You were making <b>{session.reveal.title}</b>. Selamat makan!{" "}
              {session.reveal.url ? (
                <a href={session.reveal.url} target="_blank" rel="noreferrer" className="underline">
                  See how it was meant to go
                </a>
              ) : null}
            </p>
          ) : (
            <p className="text-sm">Done. Selamat makan!</p>
          )}
          <div className="flex gap-1.5">
            <Btn busy={busy} onClick={() => post("unlock")}>
              Add to my shelf
            </Btn>
            {isHost ? (
              <Btn busy={busy} onClick={() => post("reset")}>
                Clear the table
              </Btn>
            ) : null}
          </div>
        </div>
      );
      break;
  }

  if (!body) return null;
  return (
    <div className="shrink-0 border-t border-border bg-muted/30">
      {body}
      {picker ? (
        <IngredientPicker
          catalog={catalog}
          initial={session.pantry?.[myUid] ?? kitchen ?? []}
          initialConstraints={
            (session.constraints?.[myUid] as MemberConstraints) ?? {
              diet: DEFAULT_PREFS.diet,
              avoid: DEFAULT_PREFS.avoid,
            }
          }
          onClose={() => setPicker(false)}
          onSubmit={async (ids, constraints) => {
            await postJson(`/api/chat/groups/${gid}/cook/pantry`, {
              ingredients: ids,
              diet: constraints.diet,
              avoid: constraints.avoid,
            });
            setPicker(false);
          }}
        />
      ) : null}
      {patungan ? (
        <PatunganForm
          channelId={gid}
          shopping={missingIngredients(session)}
          claimed={(() => {
            const map = new Map<string, string>();
            for (const [by, bill] of Object.entries(session.patungan ?? {})) {
              if (by === myUid) continue;
              for (const item of bill.items) map.set(item, by);
            }
            return map;
          })()}
          memberName={nameFor}
          name={name}
          initial={
            session.patungan?.[myUid]
              ? {
                  items: session.patungan[myUid].items,
                  split: session.patungan[myUid].split,
                  total: session.patungan[myUid].total,
                }
              : null
          }
          onClose={() => setPatungan(false)}
          onSubmit={async (items, split, total) => {
            await postJson(`/api/chat/groups/${gid}/cook/patungan`, { items, split, total });
            setPatungan(false);
          }}
        />
      ) : null}
    </div>
  );
}

function Bar({ label, action }: { label: string; action: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2">
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      <div className="flex gap-1.5">{action}</div>
    </div>
  );
}

function Btn({
  children,
  onClick,
  busy,
}: {
  children: React.ReactNode;
  onClick: () => void;
  busy?: boolean;
}) {
  return (
    <Button size="sm" disabled={busy} onClick={onClick}>
      {children}
    </Button>
  );
}

// keep the avatar import used (member stacks) — re-exported for group cards
export { UserAvatar };
