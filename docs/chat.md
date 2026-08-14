# Groups & chat

Messaging is built **natively on SurrealDB** — the same database that owns
identity ([auth.md](auth.md)) and the cooking reference data ([data.md](data.md)).
There is no third-party chat backend. (This replaced a Stream Chat integration;
the migration is why so much of the design is stated in terms of *permissions*.)

The division of labour:

- **SurrealDB** is the source of truth for groups, membership, invites,
  messages, reactions and each group's **cooking session** (which rides on the
  group row's `cook` field). Four tables carry it — `group`, `member`,
  `message`, `reaction` — defined in [`db/schema.surql`](../db/schema.surql).
- **The browser reads directly.** The chat UI opens its own authenticated
  SurrealDB WebSocket and runs `LIVE SELECT` queries — the realtime store. It
  only ever *reads*; the record-access permissions guarantee it is pushed only
  rows it may `SELECT`.
- **The Elysia API owns every write.** Sending a message, creating a group,
  advancing the cook session — all go through `src/server/chat/*`, so the
  product rules (the 3-group cap, host-only actions, the state machine,
  pre-send moderation) are enforced server-side.

No video/calling, and **no threads** — a group is one flat timeline; replying is
quoting.

## The two actors

Every write runs under one of two record-access tokens, and the split is the
whole security model (`src/server/chat/context.ts`):

- **The user's own token** — their personal expressions: send/edit/soft-delete
  their own message, react, open a group, mark-read, leave.
- **The Myster token** — Myster (`user:myster`) is the app's *system actor*.
  The API mints its token from the same `SURREAL_AUTH_JWT_KEY` it already holds
  (no new credential, see [auth.md](auth.md)) to do the writes the schema
  reserves to it: add/accept members, drive the cook session, pin, moderate, and
  speak the system/automod voice. **Browsers never receive this token**, so the
  API is the only path to those writes — the SurrealDB equivalent of the grants
  a hosted backend would strip from a client. The cook session is authoritative
  precisely because a member's token cannot write it.

## Realtime

`src/lib/surreal-live.ts` is a thin SurrealDB WebSocket RPC client (JSON
subprotocol): connect → `authenticate` → `live`, dispatching notification
frames. We speak the protocol directly because the `surrealdb` JS SDK's
`.live()` does not deliver notifications against a SurrealDB 3.x server (the
server emits them correctly on the wire; the SDK drops the frame). Queries and
auth ride the same socket, so the browser bundle needs no SDK.

`SurrealProvider` (`src/components/chat/surreal-provider.tsx`) opens one shared
connection from a descriptor served by `GET /api/chat/realtime`, and exposes
`useLiveQuery(sql, vars, tables)` — it runs a `SELECT` and re-runs it whenever
any watched table changes. The live query is the *signal*; the permission-
filtered re-read is the authoritative state.

## The rules

- **3 groups per user, 8 members per group.** Enforced *in the database* — the
  `member` create permission counts joined edges with a correlated subquery
  (`$parent.in` / `$parent.out`) — and re-checked in the API for a friendly
  error. Invited (not-yet-joined) edges don't count.
- **Invites — three doors, one membership.** The `member` table is both
  membership and invitation: a pending invite is a `status: 'invited'` edge,
  accepting flips it to `joined`, declining/leaving deletes it. Invite by
  username, or by a signed link/QR (`src/server/tokens.ts`, an HKDF-derived
  bearer JWT — kept as-is from before). All adds run via Myster after the API
  has verified the requester/link.
- **Ownership.** `group.host` is the creator; only they pin, rename, and drive
  the cook — except that if the host has left, whoever is still in the room can
  (`requireDriver`). An empty group is deleted.
- **Images only** for uploads (below). **Host-only pin** (the `pinned` field is
  Myster-write; the API checks host-ship first).

## Cooking sessions

A group is a room that cooks, so it has a five-step state machine held on
`group.cook` and typed by `CookSession` (`src/lib/cook.ts`). Written **only** by
`src/server/chat/cook.ts`, under the Myster token.

| Step | The room is… | Leaves when |
| --- | --- | --- |
| `idle` | not cooking | the host starts |
| `waiting_inputs` | collecting everyone's fridge | everyone has answered (or the host overrides) |
| `waiting_ingredients` | gathering the shopping list | the checklist is complete (or the host overrides) |
| `cooking` | cooking | the host says they're done |
| `finished` | fed | the host clears the table |

The pooling, matching, patungan arithmetic and dietary gate are all the pure
functions in `src/lib/cook.ts` (reused verbatim); `cook.ts` only supplies the
plumbing. **The dish is a secret until the reveal** — the session carries only a
shopping list (`CookDish` = `{ id, ingredients }`), and the title is looked up
again at `finished`. Members claim the finished dish to their own shelf under
their own token (`unlocked`, [data.md](data.md)) — the one cook write that isn't
Myster's.

Reference data behind the picker (the ingredient catalog) and the shelf are read
via `GET /api/cook/ingredients` and `/api/cook/unlocked` (`src/server/chat/catalog.ts`).

## Myster

Myster **narrates** every transition (`cook.ts` calls the `voice.ts` helpers)
and, separately, **chimes in** on the conversation between transitions —
*nimbrung* (`src/server/chat/nimbrung.ts`). A pure, sub-millisecond gate decides
whether he has anything to say; if so, one OpenAI call, given the room's state.
Fired (not awaited) from the create-message handler. Needs `OPENAI_API_KEY` —
silent without it, and he still narrates. He is deliberately never told the dish.

## Moderation

`autoModerateMessage` (`src/server/chat/voice.ts`) runs **pre-send**, inside the
create-message handler — something the old webhook could not do. It's a
placeholder returning `allow`; swap real rules (keyword lists, an LLM pass, rate
limits) in there without touching another file.

## Uploads: images only

SurrealDB is not a blob store, so uploaded photos go to **S3-compatible storage**
(AWS S3 / MinIO / Cloudflare R2). `POST /api/chat/upload` returns a presigned PUT
URL; the browser uploads the image straight to the bucket and sends a message
whose `attachments` carry the public URL. The server never proxies the bytes.
Image-only is enforced by content-type. Configure with `S3_*` (see
`.env.example`); the endpoint returns 503 until set, and `next.config.ts` allows
the bucket host for `next/image` automatically.

## Endpoints (all under `/api/chat`)

| Route | What it does |
| --- | --- |
| `GET /chat/realtime` | Session cookie → `{ user, surreal: { url, namespace, database, token } }` for the browser's live-query connection |
| `POST /chat/groups` | Create a group `{ name }` (cap-checked) |
| `POST /chat/groups/:id/rename` | Host renames `{ name }` |
| `POST /chat/groups/:id/leave` | Leave (deletes the group if empty) |
| `POST /chat/groups/:id/invites` | Invite by username `{ username }` |
| `POST /chat/groups/:id/invite-link` | Mint an invite link + QR |
| `GET/POST /chat/groups/join/:token` | Preview / join via link |
| `POST /chat/groups/:id/invites/accept|reject` | Accept / decline a pending invite |
| `POST /chat/groups/:id/messages` | Send `{ text, quoted?, attachments? }` (runs moderation + nimbrung) |
| `POST /chat/messages/:mid/edit|delete|react` | Edit / soft-delete / (un)react |
| `POST /chat/groups/:id/pin` | Host pins `{ messageId, pinned }` |
| `POST /chat/upload` | Presigned image upload URL |
| `POST /chat/groups/:id/cook/advance|reset|pantry|checklist|patungan|patungan/in|patungan/close|reroll|unlock` | Drive the cooking session |
| `GET /chat/groups/:id/cook/quotes` | Regional price quotes for the shopping list |
| `GET /api/cook/ingredients`, `/api/cook/unlocked` | Reference: catalog + shelf |

## UI

`src/components/chat/*`. `chat-app.tsx` is the shell (Groups / Recipes / Items
tabs); `conversation.tsx` is the open room — a live message timeline, a composer,
message actions (quote / react / edit / delete / pin), and a **cook bar** that
reads the live session and renders the current step's controls, reusing
`ingredient-picker.tsx` (the fridge) and `patungan-form.tsx` (the money).
Realtime comes from `use-cook.ts` / `use-messages.ts` / `use-groups.ts`, all thin
wrappers over `useLiveQuery`. The app is mobile-first.

## Operational tooling

`bun run announce "<text>"` posts one Myster line into every group
(`scripts/announce.ts` → `broadcastMyster`). It uses the same key the app holds;
no separate credential.
