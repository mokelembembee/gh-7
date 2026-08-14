# Myster

Myster does two different things, and they arrive by two different routes.

**He narrates the room, and he *is* its controls.** Every cooking-session
transition calls him (`src/server/cook.ts`), so he asks for the fridges, hands
over the shopping list, calls the start, and reveals the dish at the end — each
as a rich bubble carrying the buttons for that moment, because the room has no
panel (see [chat.md](chat.md#the-room-has-no-panel)). Server-initiated, and
needs no configuration beyond Stream — it already works.

He holds out a **patungan** the same way when a member puts one up
([chat.md](chat.md#patungan)) — with one difference worth knowing, since it's the
only bubble that breaks the pattern: it isn't pinned to a step. The room stops
shopping, cooks and eats, and the bill stays live through all of it, because that
is when people settle up.

He is told about open patungans in `describeRoom`, and every figure comes from
`patunganShares` rather than being re-derived for the prompt — a second opinion
on the arithmetic is exactly how he'd end up telling Ana she owes twenty thousand
while her screen says fifteen. **No money moves through him**, and his prompt says
so twice: he can't open a bill, can't put anyone in one, and must never claim to
have taken, held or settled anything.

**He introduces himself** once, when the group is created (`createGroup`,
`src/server/groups.ts`). It's the only line he says that isn't a reaction to
something the room did, which is why it's the only one that has to explain
rather than respond — a new group's first screen is an empty timeline and a Cook
button, and neither mentions him or the game. So it tells them the two things no
button will: that the dish is withheld **on purpose**, and that he answers to his
name. It leaves the controls alone deliberately; those arrive as bubbles at the
moment they matter, which teaches better than a paragraph read before any of them
exist. Static copy, so it works with no `OPENAI_API_KEY` and no webhook.

**He joins the conversation** — *nimbrung*. This is `src/server/myster.ts`, it
arrives via the Stream webhook, and it is the part with setup.

## Setup

1. `OPENAI_API_KEY` in `.env.local`. Without it he narrates but never chimes
   in — a supported state, not a broken one. `OPENAI_MODEL` overrides the
   default (`gpt-4o-mini`), which is chosen for the job rather than for being
   the best available: he writes one short line while a room waits.
2. **The webhook, which is the real blocker.** Point your Stream app's webhook
   URL (Dashboard → your app → Webhooks) at `{APP_URL}/api/stream/webhook`.
   Nothing reaches the server without it — not Myster, not auto-moderation.
3. **Stream cannot reach `localhost`.** In development that means a tunnel:

   ```sh
   cloudflared tunnel --url http://localhost:3000   # or: ngrok http 3000
   ```

   Then set `APP_URL` and the dashboard's webhook URL to the tunnel's origin.
   Skip this and the room still cooks — Myster simply never speaks unprompted,
   with no error anywhere, because no message ever arrives.

## Being pingable

He is a **member of every group**, and for exactly one reason: Stream sources
mention autocomplete from a channel's members, so a non-member can't be offered.
`createGroup` adds him; `bun run add-myster` backfills the groups that predate
this.

**But the room must never wait on him.** He has no fridge and eats nothing, and
two things count members:

- `everyoneSubmitted` (`src/lib/cook.ts`) holds `waiting_inputs` until every
  member has logged their fridge. Counting him freezes **every room forever**,
  waiting on a bot to open a refrigerator it does not have.
- The 8-person cap would quietly cost each group a seat.

So he's excluded from both, plus the "N of M answered" in his own fridge bubble
and the group card's avatar stack. One rule, one place: `isMyster` in
`src/lib/myster.ts` — which lives in `lib/` rather than `server/stream.ts`
precisely because the browser halves need it and can't import the Stream server
client.

> He's in the room; the room never waits on him.

## Pinging him

| What you type | What happens |
| --- | --- |
| `@Myster apa yang bisa dimasak?` | answered directly |
| `@Myster` — and nothing else | he answers *and starts listening* |
| anything, within 3 min of that | answered, no name needed |

A bare ping is an opening, not a question — "Mas?" across a kitchen. So he
replies short and ready, and holds his attention for `LISTENING_MS` (3 min) so
the thing you were about to type doesn't need his name on it too. Being pinged
*with* a message extends the window as well: a question starts a conversation as
much as an "oi" does.

The cooldown still applies inside the window — attention isn't licence to answer
eight people at once — but never applies to a direct ping.

Typing "mas" without the `@` works too. That's not a fallback for old groups so
much as an admission: people type faster than they reach for autocomplete.

## The one rule he must not break

**He does not know the dish.** That's the game (`CookDish`, `src/lib/cook.ts`):
Myster matches a real recipe against the pooled fridges and tells the room only
its *shopping list* — they cook from their own heads and find out at the end
what they were aiming at.

So `describeRoom` is handed `session.dish`, which has no title by construction,
and `session.reveal` — the answer — exists only at `finished`. He is built not
to know it, because a model that can see the answer eventually gives it away.
The system prompt says so too, but the real protection is that the answer isn't
in his context to leak.

## How he decides to speak

Two stages, and the split is the design.

**The gate** (`shouldChimeIn`) is pure, has no network, and runs on every
message in every group. A kitchen chat is mostly "wkwk", "otw", "oke" — an LLM
call per message would be slow, expensive, and would make him a pest. Restraint
is the feature: nimbrung works because it's occasional and apt.

What passes the gate depends entirely on **where the room is**, which is what
makes him feel natural rather than random. The same sentence gets a different
answer, or none:

| Room state | He speaks when… |
| --- | --- |
| `idle` / `finished` | only if called — there's no cook to have an opinion about |
| `waiting_inputs` | someone names ingredients in chat instead of the picker |
| `waiting_ingredients` | someone talks about splitting the bill, or names an ingredient (probably "got the eggs") |
| `cooking` | someone asks a question; anything else is chatter he'd interrupt |

Splitting is checked before ingredients in `waiting_ingredients` because it's the
more specific read of the same sentence: "patungan buat ayam dong" names an
ingredient *and* asks to split it, and the useful answer is about the thing they
can't work out — the button, not the checklist. The words it matches are narrow
on purpose (`patungan`, `urunan`, `iuran`, `nombok`, `bagi rata`, `split bill`).
"Bayar", "duit" and "harga" are money words too, and are most of what a group
says while shopping — matching those would make him the pest the gate exists to
prevent.

Being called outranks all of it, including the cooldown, as does being inside a
listening window. Otherwise he speaks at most once per 25s per group, so a burst
of people listing their fridges gets one comment rather than five.

**The gazetteer.** Ingredient detection is dictionary NER over
`ingredient.aliases` (`db/schema.surql`) — not a model. That column already
exists because people type "avokad" and "apukat" for Alpukat, which makes it a
hand-checked Indonesian lexicon of exactly the entities the gate cares about:
more accurate than a general model on this narrow task, and free. ~84 rows,
process-cached, word-boundary matched (so "sawi" doesn't fire inside "sawit").

**The reply** is one OpenAI Chat Completions call given the room's state — one
stateless system+user turn, no tools, no history, not streamed.

`draftReply` is the **only** provider-shaped thing in the file, and that's the
point: the gate, the gazetteer, the room description, the listening window and
all 22 tests know nothing about who answers. Swapping vendors is that function
and `openaiEnv` — about 20 lines. Chat Completions rather than the Responses API
for the same reason: it's the surface every OpenAI-compatible endpoint (Azure,
OpenRouter, a local llama.cpp) also speaks, so the escape hatch stays a
`baseURL` away.

## Why he feels quick

Perceived latency, not real latency. Before the API call the server sends
`ai_indicator.update`, which lights up `<AIStateIndicator />` in the
conversation — the group sees him react instantly and reads the answer a second
later, which is exactly how a person in the chat behaves. The indicator is
cleared in a `finally`, so a failed reply doesn't leave him thinking forever.

Deliberately **not** streamed into the message: people type and then send, and
a message that grows word-by-word would read as less human here, not more.

## Two things that keep him from breaking the app

- **He never hears himself.** The webhook skips `SYSTEM_USER_ID` outright. A bot
  that answers its own messages talks forever.
- **He fails quietly.** Every error is swallowed and logged. Myster is a garnish
  on the message pipeline; if he falls over, the webhook still has to 200 or
  Stream retries the delivery and the message gets moderated twice.

## The token

Reading the ingredient catalog needs a signed-in user (`ingredient` is
`FOR select WHERE $auth.id != NONE`), and this app holds no standing
credentials — not even in a webhook. So the message's author lends theirs: the
route mints a record-access token for them (`mintSessionToken`), which is sound
because they *are* a real signed-in user and the catalog is reference data they
can already read. That keeps the no-admin-token-at-runtime rule of
[auth.md](auth.md) intact instead of carving out an exception for the one caller
with no session cookie.

## Testing

`bun test src/server/myster.test.ts` covers the gate and the gazetteer — the
judgement is all in the pure half, which is the half that can be pinned down.
The reply it guards is a model call and isn't asserted on.

The patungan arithmetic he quotes is pinned in `src/lib/cook.test.ts`, not here:
he reads it out of `patunganShares` and does no sums of his own, which is the
point of it living there.
