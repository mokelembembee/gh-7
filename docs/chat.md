# Groups & chat

Messaging is built on [Stream Chat](https://getstream.io/chat/) (getstream.io)
as a headless chat backend instead of a hand-rolled message store. The
division of labor:

- **SurrealDB** owns identity (see [auth.md](auth.md)) and the read-only
  reference data the cooking session matches against (see [data.md](data.md)).
  Nothing about groups or messages is stored there.
- **Stream** is the source of truth for groups (channels of the custom
  `group` type), membership, invites, messages, media uploads and reactions —
  and for a group's **cooking session**, which rides on the channel's custom
  data (see [Cooking sessions](#cooking-sessions)).
- **The Elysia API** (`src/server/app.ts`) stays in the loop for two things:
  bridging a SurrealDB session to a Stream token, and every *group mutation*
  — so product rules (the 3-group cap, owner-only announcements, every
  transition of the cooking session) are enforced server-side with the Stream
  **server** client. The browser talks to Stream directly only to read state
  and send messages: `applyGroupGrantPolicy` (`src/server/stream.ts`) strips
  the channel-data and membership grants Stream hands every user by default,
  so a client can't edit a group's data or its members — not even the host, on
  a group they created. See [Grants](#grants-what-the-browser-may-not-do).

There is intentionally **no video/calling integration** — messaging and media
only — and **no threads**: a group conversation is one flat timeline (see
below).

## Setup

1. Create an app at [dashboard.getstream.io](https://dashboard.getstream.io)
   and copy its key/secret into `.env.local` as `STREAM_API_KEY` /
   `STREAM_API_SECRET`. Chat routes return `503` until both are set.
2. Nothing else: the custom `group` channel type is created lazily on first
   use (`ensureGroupChannelType` in `src/server/stream.ts`), which also applies
   every policy hanging off it — uploads on, threads off, quoting on, and
   pinning restricted to the host.
3. Optional, for the auto-moderation pipeline: point your Stream app's
   webhook URL at `{APP_URL}/api/stream/webhook` (Dashboard → your app →
   Webhooks). Signatures are verified with the API secret.

## The rules

- **3 groups per user, at a time.** Enforced in `src/server/groups.ts` when
  creating a group and when accepting an invite; leaving a group frees a slot
  immediately. Membership is counted live from Stream (pending invites don't
  count).
- **8 people per group** (`MAX_MEMBERS_PER_GROUP`). Like the group cap, the
  authoritative check runs where someone *becomes* a member — invite-accept and
  link-join — not where an invite is sent: eight pending invites to a group of
  seven would all be valid at send time and overflow it on acceptance.
  `inviteToGroup` checks too, but only to fail early rather than as the gate.
- **Invites — three doors, one membership.**
  - *By username*: the invitee is looked up in the SurrealDB user directory
    *as the requesting user* (the `user` table lets any signed-in user read
    public profile fields), then invited through Stream's native invite flow.
    Invitees see pending invites in the list and accept or decline; both go
    through the API.
  - *By link or QR*: any member can mint a signed invite link
    (`POST /api/groups/:id/invite-link`), which the UI also renders as a QR
    code. A link is a **bearer invite** — opening it joins directly, with no
    second approval, which is the point when someone is scanning a code across
    a table. It expires after 7 days, is idempotent if opened twice, and
    supersedes (rather than duplicates) a pending username-invite to the same
    group. Signed-out visitors are sent to `/login?next=…` and bounced back.
  - Whichever door is used, the 3-group cap is enforced server-side at *join*
    time, so no invite can push anyone past it.
- **Photos only.** Not arbitrary files — see the upload policy below.
- **Ownership.** The creator (`created_by`) is the group owner — the *host*;
  only they can send announcements, and only they can pin (see below). Empty
  groups (last member left) are deleted.
- **One cooking session per group**, and the host drives it — with one
  exception, because `created_by` keeps naming a host who has gone home. See
  [Cooking sessions](#cooking-sessions).

## Cooking sessions

A group is a room that cooks, so it has a **state machine**: five steps, held
on the channel as `channel.data.cook` and typed by `CookSession`
(`src/lib/cook.ts`). Written **only** by `src/server/cook.ts`, through the
server client.

| Step | The room is… | Leaves when |
| --- | --- | --- |
| `idle` | not cooking | the host starts |
| `waiting_inputs` | collecting what's already in everyone's fridge | **everyone still in the room has answered** (or the host overrides) |
| `waiting_ingredients` | gathering the shopping list, still not knowing what it's for | **the checklist is complete** (or the host overrides) |
| `cooking` | cooking | the host says they're done |
| `finished` | fed | the host clears the table |

Why on the channel rather than in SurrealDB — the reasons, in order:

- Every member is **already watching the channel**, so a transition arrives as
  a `channel.updated` over a socket that is already open. No polling, and no
  live query (SurrealDB has neither wired up here). The browser subscribes with
  `useSyncExternalStore` (`src/components/chat/use-cook.ts`) — the channel *is*
  the store.
- It matches where a group already lives. The `recipe`/`ingredient` tables are
  `create/update/delete NONE` at runtime, so a session could not be written
  there without a new table, new permissions, and standing credentials this app
  deliberately never holds ([auth.md](auth.md)).
- A channel with **no `cook` field reads as idle**, so every group that existed
  before the feature is already in a valid state. No migration.

### Who moves the room

Split two ways, and the split is the design:

- **Members supply facts** — what's in my fridge, I bought the tomatoes. These
  never move the room by themselves: they update the session and then ask
  whether the room's own gate has come true.
- **The host drives** — start, override a stalled gate, finish, cancel. The
  overrides are not decoration: both automatic gates wait on *people*, and one
  member who wanders off would otherwise hold a room forever.

The exception: a host can leave like anyone else, and Stream won't let us
reassign `created_by`. So the rule is **the host drives while they're in the
room; if they aren't, whoever is left can** (`requireDriver` in
`src/server/cook.ts`). Without it, a group whose host went home would freeze on
whatever step it was on — unable to advance *or* reset — and never cook again.

### Matching

Si Mas pools every member's ingredients and asks the recipe index what that can
make: `WHERE ingredients CONTAINSANY $have`, the query `recipe_ingredients` in
`db/schema.surql` is indexed for. Ranking happens in JS (`src/server/
recipes.ts`) — it's set arithmetic against the pantry, and the candidate set is
already bounded to recipes sharing an ingredient with this fridge. Best
coverage wins and the top match is taken automatically. The host can't *choose*
a dish — that would mean seeing the names — but they can refuse one: `reroll`
draws again, excluding the current dish, which is what's left of picking once
nobody is allowed to know what they're picking from.

Coverage decides between the candidates. What is *allowed* to be a candidate is
the next section, and it runs first — a dish someone can't eat is not a
low-scoring match, it's not a match.

Two honest limits:

- A dish can call for things **outside our catalog** — `ingredient_count`
  counts *lines* in the source and `ingredients` holds resolved catalog
  ingredients, and one line ("bawang merah dan bawang putih") can yield two, so
  the two aren't a fraction. The checklist covers what we can name; the reveal
  shows the method and links out to the author's page for everything around it
  ([data.md](data.md)).
- Matching is only as good as what's seeded. `bun run db:seed` defaults to
  **10** recipes of the 408 indexed; seed the lot (`--recipes 408`) or most
  fridges match nothing. Concretely, for a fridge of kubis + bawang putih +
  cabai rawit: 10 recipes makes the best match a 3-of-19 (buy sixteen things),
  408 makes it a 3-of-5 (buy two).

### What the room can eat

Every member states two things when they open the picker, not one: **what's in
their fridge, and what they can eat tonight.** The second half is this app's
dietary safety gate, and it is here rather than in a profile screen for reasons
that are worth keeping.

**It's a reconfirm, not a lookup.** `user.prefs` pre-fills it and is never
written by it. A profile is not tonight: diets lapse and resume, and the friend
at your table may have an allergy that isn't on anybody's account. Saving
through would also mean helping a friend cook quietly rewrote your own account.
So tonight's answer lives on the session (`constraints`, keyed by uid exactly
like `pantry`) and your profile keeps whatever onboarding put there.

**Each member states their own, under their own token.** The alternative — the
driver's request reading four other people's profiles out of SurrealDB — is
permitted by the schema and is still the wrong answer twice over: it would be a
fan-out, and it would be last month's diet.

**The room is pooled, and each field pools differently** (`pooledPrefs`,
`src/lib/cook.ts`; pinned in `src/lib/cook.test.ts`):

| | | |
|---|---|---|
| `avoid` | union | somebody's allergy is the room's allergy |
| `diet` | strictest | one vegan means a vegan dish, because there is one dish |
| `skillLevel` | **max** | the room's *best* cook, not its worst — they're doing this together |
| `tools` | union, but only once **everyone** has declared | one silence and the filter goes off entirely |

The two surprising ones earn their keep. **Skill is max** because MIN would tell
four friends with a chef among them to make telur dadar; it's also the
permissive direction, which is what `DEFAULT_PREFS` argues for everywhere else.
**Tools poison to null on one silence** because `null` is "we haven't said" and
`[]` is "we own none" — treating a room containing one new account as owning
nothing would delete every steamed dish from it.

A vegan who'd rather not make three friends cook vegan says so *for the cook*:
that's the escape hatch the per-cook answer buys, and why it doesn't touch their
profile.

**Constraints are visible to the room, deliberately.** A session rides on
`channel.data`, which every member's browser reads in full — so anything here is
published whether the UI draws it or not (same rule as `CookDish`). That's the
right call for people about to cook and eat one dish together, and the shopping
list half-says it anyway; but it has to be *said*, so the picker says it. It
also means this is the wrong place for anything more medical than an ingredient
someone avoids.

**A member leaving takes their allergy with them**, the same way they take their
carrots — `syncCookOnMemberLeft` drops both. A room going on cooking around the
diet of someone who went home would be a filter nobody left in it could explain.

**A dead end says which kind it is.** "Add a few more ingredients" is right for
an empty fridge and exactly wrong for a room whose every candidate was refused
on diet: more vegetables will not make the rendang vegan. `matchRecipes` returns
the rejection tally for that reason.

### The secret

**The room is never told what it's making until it's finished.** That's the
game: Si Mas matches a real recipe against the pooled fridges, hands over only
its *shopping list*, and the group cooks it out of their own heads. The reveal
at `finished` is the punchline — and the link to how it was actually meant to
go is the fun of comparing.

Keeping a secret in a chat app that publishes its state to every member is a
design constraint, not a UI decision, and it shows up in three places:

- **The session carries no title.** `CookDish` (`src/lib/cook.ts`) is `{ id,
  ingredients }` — the answer is dropped in `settleOnDish` and looked up again
  at the reveal. A session rides on `channel.data`, which every member's
  browser reads in full, so anything stored there is published whether a
  component draws it or not. "Hide it in the UI" would be no protection at all.
- **Si Mas isn't told either.** `describeRoom` (`src/server/si-mas.ts`) has no
  title to put in the prompt before `finished`. This is deliberate and it is
  the difference between a control and a wish: a model that can see the answer
  gives it away eventually — someone asks nicely, or twice, or in a way the
  instruction didn't anticipate. He keeps the secret because he doesn't have it.
- **The host can't pick.** Choosing from a list means seeing the list, so
  `reroll` replaced it (above).

What still leaks, because it has to: `dish.id` is on the wire until the reveal
— that's how the server looks the dish back up — and `cookpad_9558600` is a
decodable thing to find in devtools. Fine for a game between friends. If this
ever gets a scoreboard, encrypt the id with the key in `src/server/tokens.ts`.

### Patungan

Somebody has to actually pay for the shopping list, so **any member can put up a
patungan**: *I'll buy these, chip in.* It's `session.patungan` (`src/lib/cook.ts`),
keyed by the buyer's uid exactly like `pantry` and `constraints`.

**No money moves.** People type numbers; that's the whole feature. It is a
napkin, not a bank — the back of a receipt going round a table.

|  |  |
|---|---|
| **Split evenly** | whoever's in pays `total ÷ them`. You tap *I'm in*; you don't name a number |
| **As you want** | everyone names their own. *Seikhlasnya* |

Four things fall out of the design and each is load-bearing:

- **It is not part of the state machine.** Nothing here is a gate: a room with an
  unpaid bill cooks and eats exactly like one without. `got` says who has the
  food, a patungan says who owes for it, and the two never consult each other —
  so opening one for the chicken doesn't tick the chicken off, and ticking it off
  doesn't close the bill. You can pay before anyone fetches it, and you usually
  fetch it before anyone pays.
- **Opening needs `waiting_ingredients`; chipping in never does.** The shopping
  stops, the cooking starts, dinner happens — and the money is owed across all of
  it. A state check on `chipIn` would lock people out at exactly the moment they
  settle up. So the patungan **bubble** is the one that isn't pinned to a moment
  (`isBubbleLive`): it's live while the *bill* is open, and carries `items`,
  `split` and `total` itself so a closed one still reads in the timeline. That
  snapshot can't drift, because those three are never updated in place — changing
  any of them opens a new bill with a new `at`, and a new bubble.
- **One item, one buyer** (`claimedItems`), and **one open bill per member** —
  which is what keying by uid buys, and no real cost: you make one trip. Two
  people can't each be owed for the same chicken.
- **The remainder goes on the buyer.** Rupiah has no sen, so `50.000 ÷ 3` has two
  left over. `patunganShares` gives everyone else `floor` and the buyer the rest,
  which makes the column sum to the total *by construction* rather than by an
  argument about rounding — and puts the odd rupiah on the person holding the
  receipt instead of picking a friend to overpay for a reason nobody could
  explain. It's the one place a `split` means anything; everything else asks it.

**A member leaving takes their bill and their stake in everyone else's**, the
same way they take their carrots. That makes an equal split dearer for whoever's
left, which is the honest answer: the person who went home isn't paying.

The lifetime is the thing to look at first if this ever grows up. A patungan dies
with the session — a reroll clears it (it was for a different dinner) and so does
the host clearing the table. Right for "who owes Budi for the chicken", wrong for
a debt.

### A quirk worth knowing

**Stream stores an empty array as `null`** — `got: []` reads back as
`got: null`, at any depth, while empty *objects* survive as `{}`. Verified
against the live API, not inferred. `readSession` (`src/lib/cook.ts`) normalises
it on the way in, which is why nothing downstream has to know; it caches by
input reference because `useSyncExternalStore` spins if two reads of an
unchanged store aren't `===`.

## Pings

Three kinds, all Stream's own — the composer offers them, the message carries
them, and Stream owns the unread and notification semantics. Nothing here is
hand-rolled:

| Ping | Reaches | Needs |
| --- | --- | --- |
| `@username` | one member | nothing — `create-mention` is on a member by default |
| `@Si Mas` | the bot — and opens a listening window ([si-mas.md](si-mas.md)) | his membership |
| `@channel` | **everyone in the group** | `notify-channel` |
| `@here` | whoever is online | `notify-here` |

The room-wide two are capability-gated and **off by default**, which is why a
group had no everyone-ping until `applyGroupGrantPolicy` (`src/server/
stream.ts`) started granting `PING_GRANTS`. They go to `channel_member`, not
just the host: a 3-groups-of-8 kitchen is small enough that "everyone, look" is
an ordinary thing to need, and the host-only announcement already covers the
times it isn't.

Not granted: `notify-role` (this app's only channel role is
`channel_moderator`, which exists solely to carry the host's pin) and
`notify-group` (no user groups). Either would put a suggestion in the composer
that resolves to nobody.

> **It is spelled `@channel`, not `@all`.** That's Stream's name for the
> everyone-ping, and the SDK hardcodes it: `mentionSuggestionToEntity` returns
> a literal `{id: "channel", mentionType: "channel", name: "channel"}`, and the
> autocomplete prefix-matches on that same `name` — so typing "all" surfaces
> nothing. Renaming it means replacing the mentions middleware, not relabelling
> a string.

## Grants: what the browser may not do

`applyGroupGrantPolicy` (`src/server/stream.ts`) rewrites the `group` channel
type's grants on first use. Two rules, one read-modify-write:

1. **Pinning is the host's alone.** Stream authorizes against channel roles and
   has none for "the creator", so the host also carries `channel_moderator`
   (`promoteHost`), and that role is rebuilt from `channel_member` + `pin-message`
   — *not* trimmed from Stream's stock moderator, which would also hand over
   `update-message`, `delete-message`, `ban-channel-member` and
   `update-channel-members`.
2. **Channel data and membership are the API's alone.** Stream's stock `user`
   role — held by every browser client — ships `-owner` grants that apply to
   channels you created. Two of them are doors around this server, and both are
   stripped: `update-channel-owner` (rewrites `channel.data`, which is where the
   group's name *and* its cooking session live — the state machine is only
   authoritative if the browser can't write this) and
   `update-channel-members-owner` (adds/removes members, around the group and
   member caps).

Still granted to `user`, and therefore still a way for a host to go around the
API on a group they created: `create-channel`, `delete-channel-owner`,
`truncate-channel-owner`, `recreate-channel-owner`. Nothing in the app calls
them, but nothing stops a hand-rolled client either.

## Uploads: images only

Enforced in two places, because each catches what the other cannot:

- **Stream's upload endpoints** are the real gate. `applyImageOnlyUploadPolicy`
  (`src/server/stream.ts`) pins both `image_upload_config` *and*
  `file_upload_config` to `IMAGE_MIME_TYPES`, applied lazily next to the
  channel-type setup. Both configs matter: `/image` is what the composer calls,
  `/file` is what a hand-rolled client would reach for to get around it. A
  non-image upload comes back `400 File type … is not supported` regardless of
  which client sends it.
- **The composer** (`src/components/chat/chat-app.tsx`) sets `acceptedFiles` +
  `fileUploadFilter` via `setMessageComposerSetupFunction`, so the file picker
  never offers a PDF that would only fail later.

The MIME list is deliberately duplicated across those two files rather than
imported — the client copy has to reach the browser, and the server module
pulls in the Stream *server* client.

## No threads — replying is quoting

A group conversation is one flat timeline. `replies: false` on the `group`
channel type (`src/server/stream.ts`) withholds the `send-reply` capability, so
Stream rejects any message carrying a `parent_id` whichever client sends it, and
stream-chat-react reads that same config back to drop both the Reply action and
the thread panel on its own.

Replying is **quoting** instead (`quotes: true` — off by default on a custom
channel type, so unlike the flags around it that one is doing real work). An
answer carries the message it answers, and the conversation stays one column
deep.

Replying has **two doors**, and deliberately no third: **Quote Reply** in the
message actions menu, and a **swipe** — drag a bubble right and let go, the way
WhatsApp and Telegram do it (`src/components/chat/swipe-to-reply.tsx`). The menu
item is the one a keyboard or screen reader can reach; the swipe is the one you
actually use with a thumb.

Nothing sits on the bubble itself but the emoji button. The SDK's other `quick`
slot held its thread-reply button, and dropping `reply` empties it rather than
filling it with a second control competing for the same corner.

The swipe is pointer events rather than touch events, so one code path covers a
finger on a phone and a mouse in the desktop phone frame. Three things it is
careful about, each of which is a way the gesture fails if you skip it:

- **Axis lock.** Past ~10px the axis with the larger delta claims the drag for
  good — horizontal replies, vertical scrolls the list. Decided once rather
  than per move, or a drifting scroll wobbles the bubble sideways.
- **Release reads a ref, not state.** The commit distance lives in a ref
  alongside the state that drives the transform. A flick fast enough to land
  its last move and its release in one React batch would read a stale `0` from
  the closure and quietly not reply.
- **`touch-action: pan-y`.** Hands vertical scrolling back to the browser while
  keeping horizontal. Without it the list won't scroll under a finger that
  starts on a bubble.

Two things the config does not do by itself:

- **Correct an existing channel type.** `createChannelType` only ever runs on
  a Stream app that has never seen this one, so `ensureGroupChannelType`
  re-pins the flags with `updateChannelType` when the type already exists.
  Otherwise an app set up by an earlier build would keep threads forever.
- **Hide the "N replies" link.** The SDK draws that from `message.reply_count`
  alone, without consulting the channel config, so a message that collected
  replies *before* the switch would still show a link that now opens nothing.
  `globals.css` hides it.

## Message actions, and pinning

The SDK ships seventeen message actions; this app offers five, via a trimmed
`messageActionSet` (`src/components/chat/message-actions.tsx`): **Quote Reply**,
**Add reaction**, **Pin**, and **Edit** / **Delete** on your own messages.
Dropped: flag, mark-unread, mute, block-user, copy, download, remind-me,
save-for-later, and the thread reply. Whether the five are *offered* is still
the SDK's call — its base filter already hides edit/delete on other people's
messages; the trimmed set only narrows what it may pick from.

**Pinning is the host's alone, and Stream enforces it.** Two permissions had to
go, because either one alone leaves a door open:

| Role | Permission | Why it goes |
| --- | --- | --- |
| `channel_member` | `pin-message` | pin anyone's message |
| `user` | `pin-message-owner` | pin your own — leaving this lets everyone pin, just only their own |

Stream authorizes against channel roles and has none for "the creator", so the
host is given `channel_moderator` (`promoteHost`), the one role that keeps
`pin-message`. But Stream's stock moderator is far more than this app wants — it
also carries `update-message` (rewriting someone else's words),
`delete-message`, `ban-channel-member`, `skip-message-moderation`, and
`update-channel-members`, which would let a host edit membership straight from
the browser, around the caps above that exist to be the only door. So
`applyHostOnlyPinPolicy` **rebuilds** the role as `channel_member` + `pin-message`
rather than trimming it: on this channel type, a moderator is a member who can
also pin, and nothing else.

`message-actions.tsx` hides Pin from non-hosts as well — not as the gate, but
because the SDK doesn't consult the pin capability the way it consults
`send-reply`, and a member would otherwise be shown a Pin the server then
refuses.

Groups created before this landed have a host with no `channel_moderator` role,
who therefore cannot pin. `bun run promote-hosts` (`scripts/promote-hosts.ts`)
is the one-off backfill; it is idempotent.

## Endpoints

| Route | What it does |
| --- | --- |
| `GET /api/chat/token` | Session cookie → Stream user token + API key (+ lazy user/channel-type sync) |
| `POST /api/groups` | Create a group (cap-checked) `{ name }` |
| `POST /api/groups/:id/invites` | Invite by username `{ username }` (members only) |
| `POST /api/groups/:id/invite-link` | Mint an invite link + QR → `{ url, qr, expiresAt }` (members only) |
| `GET /api/groups/join/:token` | Preview an invite link → `{ id, name, memberCount, alreadyJoined }` |
| `POST /api/groups/join/:token` | Join via invite link (cap-checked, idempotent) |
| `POST /api/groups/:id/invites/accept` | Accept a pending invite (cap-checked) |
| `POST /api/groups/:id/invites/reject` | Decline a pending invite |
| `POST /api/groups/:id/leave` | Leave the group (posts a system notification) |
| `POST /api/groups/:id/announce` | Owner-only announcement in Si Mas's voice `{ text }` |
| `POST /api/stream/webhook` | Stream webhook → auto-moderation pass (signature-verified) |
| `GET /api/cook/ingredients` | The ingredient catalog behind the fridge picker (reference data, not per-group) |
| `POST /api/groups/:id/cook/advance` | Host: move the room to its next step — start, override a gate, finish |
| `POST /api/groups/:id/cook/reset` | Host: back to `idle` from anywhere |
| `POST /api/groups/:id/cook/pantry` | Member: what's in my fridge **and what I can eat tonight** `{ ingredients: string[] (≤15), diet, avoid: string[] }` |
| `GET /api/me/prefs` | My standing preferences + whether we've ever asked → `{ prefs, onboarded, tools }` |
| `PUT /api/me/prefs` | Replace them — every field, every time (a patch can't clear an `option<>`) |
| `POST /api/me/prefs/skip` | "Ask me later" — records that we asked, and nothing about food |
| `POST /api/groups/:id/cook/checklist` | Member: tick an ingredient off the shopping list `{ ingredient, got }` |
| `POST /api/groups/:id/cook/reroll` | Host: draw a different challenge while still shopping (no body — naming one would mean seeing the names) |

### Invite-link tokens

An invite link carries a JWT minted in `src/server/tokens.ts`. It is a bearer
credential for *joining a group* — a different job from the record-access
tokens that authenticate a user — so it is signed with its own key, derived
from `SURREAL_AUTH_JWT_KEY` via HKDF with a distinct info string. Setup stays a
single env var, but an invite token can never verify as a SurrealDB session
(and vice versa) even though both are HS512. The `aud: "gh7:group-invite"`
claim is a second, independent check on top of that.

## Si Mas

He narrates every cooking-session transition (server-initiated, works out of
the box) and, separately, joins the conversation between them — a state-aware
gate over the webhook, then one model call. That half needs
`OPENAI_API_KEY` **and a reachable webhook**, which on localhost means a
tunnel.

He is a **member of every group** so he can be `@`-ed, and is excluded from
every count the room waits on — otherwise `everyoneSubmitted` would hold every
room in `waiting_inputs` forever, waiting on a bot with no fridge. That
exclusion is `isSiMas` (`src/lib/si-mas.ts`), applied in `joinedMemberIds` and
mirrored in the cook bubble and the group card. See [si-mas.md](si-mas.md).

## Auto-moderated features (placeholder)

`src/server/moderation.ts` is the seam for everything non-human in a group.
Two voices, posted by the same bot account (`SYSTEM_USER_ID`) but deliberately
*read* as different things — and the field names follow that split rather than
the transport:

- **System notifications** (`isSystem`, always with `type: "system"`) — the
  group's own lifecycle record: created, invited, joined, left. Nobody said it;
  it just happened. stream-chat-react renders `type: "system"` as a centred
  event line with **no author**, which is exactly right for a fact about the
  group. Leaving posts one via Stream's member-mutation message parameter.
- **Si Mas** (`isAutomod`) — the app's cooking companion, the only one with a
  face, and the persona the auto-moderator speaks through. **Ordinary
  messages**, so they render as his bubble with name and avatar. He announces
  (the owner endpoint, and `bun run announce "<text>"` across every group) and
  he moderates — `isAutomod` fits both, because Si Mas *is* the automod. He
  does not narrate people joining and leaving.

Keeping the bot's id stable and changing only the display name means renaming
the persona never orphans past messages.

The cooking session speaks entirely as **Si Mas** — he suggests the dish,
announces the shopping list, and calls the meal done. Deliberately not the
system voice: the split above is *membership lifecycle* (created, invited,
joined, left) versus *the cooking companion*, and cooking is his whole job. A
member's answer to "what's in your fridge?" is neither — it's posted as **their
own message** (`cookPantry`), because that conversation is the product.

- **The moderation pipeline** — the webhook route verifies and feeds every
  new group message through `autoModerateMessage()` and applies the returned
  decision (`allow` / `flag` / `remove`, where `remove` deletes the message
  and has Si Mas own the call out loud). The bot's own messages are skipped.

What is a placeholder: `autoModerateMessage()` itself — it currently returns
`allow` for everything. Swap in real rules there (keyword blocklists,
Stream's moderation API, an LLM pass, rate limits, …) without touching any
other file.

## UI

**The app is mobile-only for now.** The root layout (`src/app/layout.tsx`) is
the phone frame, and it is the *viewport* rather than decoration around one:
screens size to the frame with `h-full` and never to `dvh`. On a real phone
(`< sm`) the bezel drops away and the app is full-bleed; above that it is a
9:17 panel, capped at the window height so a short desktop window can't push
it off-screen. Overlays are `absolute`, not `fixed`, so a dialog dims the
phone rather than the whole desktop.

`/chat` (`src/components/chat/chat-app.tsx`) renders
[stream-chat-react](https://github.com/GetStream/stream-chat-react) as a
single column: a groups screen (`ChannelList` filtered to the user's groups,
with pending invites pulled out into an Invites panel) and the open
conversation, which slides over it as a full-screen layer — so the list keeps
its scroll position and websocket subscriptions underneath. A back button
returns to the list.

Groups render as **cards**, and every element under the list is ours.
`ChannelList` is kept only for what it is actually good at — the query,
pagination, and websocket reconciliation — while three `ComponentProvider`
slots replace its entire DOM:

| Slot | Ours | Why |
| --- | --- | --- |
| `ChannelListUI` | `GroupCardList` | The container. Spacing is Tailwind, next to the markup, instead of a stylesheet rule reaching into an SDK class name. |
| `ChannelListItemUI` | `GroupCard` | The card — and what removes **pin / archive / mute**, which ship in the default row's `ChannelListItemActionButtons` hover menu and earn no place against a 3-group cap (archiving a group you can't freely leave and rejoin is a trap). |
| `ChannelListHeader` | `() => null` | The SDK's "Chats" bar; the screen header already names it. |

Each card shows its members' **profile pictures** as an avatar stack (up to
four faces, then a `+N` chip), reading `user.image` off the Stream members.
Only settled memberships get a face — a pending invitee isn't in the group yet.
Password accounts have no picture and fall back to initials.

If you ever need a layout the SDK's container can't express, the next step down
is fully headless: `client.createChannelManager()` (framework-agnostic, owns
the same event reconciliation) plus the exported `useStateStore` hook. Note
`createChannelManager` is marked `@internal`, and the conversation screen would
still need the SDK's CSS regardless. The conversation carries a toolbar for invite / announce
/ leave, and the invite sheet (`invite-dialog.tsx`) holds all three doors:
username, link, and QR.

### The room has no panel

The cooking session has no chrome of its own. Its controls are **Si Mas's own
messages**: a message tagged `rich` (see `CustomChannelData` in
`src/types/stream.d.ts`) renders through `cook-bubble.tsx` instead of as text —
the fridge picker and who-we're-waiting-on, the shopping checklist, the
finish button, the reveal. The conversation is the interface, so the room reads
as one thread rather than a chat with a dashboard bolted on top.

Three things make that work:

- **Bubbles hold no state.** Each knows *which* moment it is and reads the live
  session off the channel for the rest, so ticking an item updates every
  member's copy over the socket that's already open, and there's only ever one
  answer to "what's left to buy".
- **They retire.** `isBubbleLive` (`src/lib/cook.ts`) keeps a bubble
  interactive only while its `run` (the session's `startedAt`) and its moment
  both still match — so last Tuesday's checklist doesn't wake up when the group
  starts again, and the fridge bubble stops soliciting fridges once the room
  moves on. A spent bubble keeps its words and loses its buttons: the timeline
  is the whole UI here, so it's also the history.
- **The reveal is the exception** — it snapshots its dish into the message,
  because `session.reveal` is cleared by the next reset and a group should be
  able to scroll back next week and see what they made.

Every bubble also carries plain `text` saying the same thing, because that's
what every reader outside our own `MessageUI` sees: the group card's
last-message preview, a push notification, an export.

**Starting a cook is the one control that isn't a bubble** — `StartCookBar`
(`start-cook-bar.tsx`), a strip riding directly on top of the composer. Not
taste: an idle room has had nothing happen in it, so there's no bubble to hang
it on, and posting one at group creation wouldn't help the groups that predate
the feature. It sits on the composer rather than in the header because an idle
room has exactly one move and that belongs under the thumb, not at the far end
of the screen wearing the same weight as *back*; and it's open by default,
because a menu you must find first to discover the only thing you can do is a
puzzle rather than an interface. It renders nothing once a cook is running, and
the composer closes the gap.

**Composing a patungan is a bubble too.** `patungan-form.tsx` renders as its own
card under whichever bubble opened it — the shopping list you're costing, or the
bill you're replacing — rather than the full-screen modal it used to be. The
money was the one part of this app that stepped outside the conversation to
happen, and the modal covered up the very list you'd opened it to price. The
room's answer lands as a `patungan` bubble two taps later either way.

Nothing in the browser writes channel data, and nothing could
(see [Grants](#grants-what-the-browser-may-not-do)). `ingredient-picker.tsx`
searches names *and* aliases, because the catalog's `name` is one spelling and
people type the others — "avokad" and "apukat" both have to find Alpukat.

`/invite/[token]` (`invite-landing.tsx`) is where a shared link or scanned QR
lands. Sessions bounce to `/login` on 401 — with `?next=` so the visitor
returns to the invite after signing in; a missing Stream config renders setup
instructions instead of a broken screen.

## Items: the kitchen

The third tab. `user.pantry` — a durable, private list of what this cook has,
plus the way into `/market` to get more. Two things you own and where you get
them are one question, so they are one tab; there is no separate shop entry
anywhere in the app.

**It is NOT the pantry in a cooking session.** `CookSession.pantry`
(`src/lib/cook.ts`) is a room's pooled fridge, held in Stream, keyed by uid, and
thrown away with the session. `user.pantry` is one person's, held in SurrealDB,
and readable by nobody else. They answer different questions: what you told five
people on Saturday is a claim about tonight; this is what you own.

**Private by field permission**, like `email` and unlike `name`. The `user` table
is readable by any signed-in account — the group-invite directory needs that — so
without `FOR select WHERE id = $auth.id` on the field, every account could read
every other kitchen. Verified: another user reads `pantry: null` while still
seeing the username.

**No quantities**, on purpose. Nobody weighs what is left in their fridge, and a
number this app cannot keep honest is worse than no number. The ranker only asks
*whether* you have a thing (`pantry: string[]` in `src/lib/search.ts`).

**Buying puts the shopping away** — `buy()` (`src/server/market.ts`) unions the
purchased ingredients in. It ADDS and never removes, so withdrawing a purchase
leaves the ingredient in your kitchen: an app that reaches in and takes the
cabbage back because a sale fell through is wrong about your kitchen. The write
is also not allowed to fail the purchase — the sale is the fact the farmer acts
on; a hiccup writing the buyer's own list must not undo it.

`PUT` replaces the whole list rather than merging, because the client always
holds all of it — it is a screen of checkboxes, and a merge would make "I ran out
of carrots" unexpressible without a second verb.

The add sheet is deliberately not `ingredient-picker.tsx`, which looks like it
would fit and does not: that one also asks tonight's diet and allergies and caps
at 15, because it answers *what can this room cook tonight*. This answers *what
is in my kitchen* — no constraints, no cap. They share `CATEGORY_ORDER` (Sayuran
first, not alphabetical — see the note there) rather than repeating it.

> **Nothing connects it to a cook yet.** A room still asks every member to
> re-declare their fridge from scratch, which is the obvious next step and needs
> no permission change: pre-filling the room's picker from here is the member's
> own token reading their own field.
