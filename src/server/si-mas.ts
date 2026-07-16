// ---------------------------------------------------------------------------
// Si Mas — nimbrung
// ---------------------------------------------------------------------------
// Everything above this file makes Si Mas *narrate* the room: he announces each
// transition because src/server/cook.ts calls him at each one. This is the other
// half — him joining the conversation that happens between those transitions.
//
// Two stages, and the split is the whole design:
//
//   • The gate (shouldChimeIn) — pure, no network, sub-millisecond. Decides
//     whether he has any business speaking. A kitchen chat is mostly "wkwk",
//     "otw", "oke"; an LLM call per message would be slow, expensive, and would
//     make him a pest. Restraint is the feature — nimbrung works because it's
//     occasional and apt, not because it's constant.
//   • The reply (draftReply) — one model call, given the room's state. It is the
//     only part of this file that knows which vendor answers; everything that
//     makes Si Mas *himself* sits above it and would survive swapping them.
//
// The room state is what makes him feel natural rather than random, because it
// decides what even counts as worth answering: naming ingredients matters while
// the room is collecting fridges and is noise while it's cooking. The same
// sentence gets a different answer — or none — depending on where the room is.
import OpenAI from "openai";
import type { Channel, MessageResponse } from "stream-chat";
import {
  coveredIngredients,
  formatRupiah,
  missingIngredients,
  openPatungans,
  patunganCovered,
  patunganShares,
  pooledIngredients,
  readSession,
  type CatalogIngredient,
  type CookSession,
} from "@/lib/cook";
import { isSiMas, SI_MAS_NAME } from "@/lib/si-mas";
import { openaiEnv } from "./env";
import { sendSiMasMessage } from "./moderation";
import { ingredientCatalog } from "./recipes";

// He speaks at most once per this window per group, unless spoken to. Two
// people describing their fridges in quick succession is one conversation, not
// two invitations to comment.
const COOLDOWN_MS = 25_000;

// How long a bare ping holds his attention. Long enough to ask the thing you
// were about to type; short enough that a room which moved on doesn't find him
// answering its chatter.
export const LISTENING_MS = 3 * 60_000;

// What the group calls him when they don't use the `@`. "mas" alone is
// deliberate: it's the ordinary Indonesian address, and in this app it's his
// name. Kept alongside the real Stream mention because people type faster than
// they reach for autocomplete — and because every group created before he
// became a member has no `@Si Mas` to pick.
const ADDRESSED = /\b(si\s*mas|mas|simas)\b/i;

// The same, but for stripping: what's left once his name is out of the way
// decides whether a ping came with a question or on its own.
const ADDRESS_TOKENS = /(^|\s)@?\s*(si\s*mas|simas|mas)\b[\s,.!?:;]*/gi;

export type ChimeReason =
  | "addressed" // pinged, with something to answer
  | "summoned" // pinged with nothing else — opens the listening window
  | "listening" // inside that window; no ping needed
  | "pantry" // named ingredients while the room is collecting fridges
  | "shopping" // named ingredients while the room is shopping
  | "patungan" // talked about splitting the bill while the room is shopping
  | "asked"; // a question while there's a dish on the table

export type Gate = { speak: false } | { speak: true; reason: ChimeReason; ingredients: string[] };

const SILENT: Gate = { speak: false };

/** Whether he was pinged with an actual message, or just called. */
export function bareAddress(text: string): boolean {
  return text.replace(ADDRESS_TOKENS, " ").trim().length === 0;
}

export type GateInput = {
  text: string;
  /** A real Stream `@` mention of him — he's a member, so this is possible. */
  pinged: boolean;
  session: CookSession;
  catalog: CatalogIngredient[];
  /** When he last spoke here, for the cooldown. */
  spokeAt?: number;
  /** When his attention runs out, if a bare ping opened a window. */
  listeningUntil?: number;
  now: number;
};

/**
 * Whether Si Mas should say something, and why.
 *
 * Genuinely pure — every input is a parameter, including the clock, when he
 * last spoke, and how long he's been listening. This runs on every message in
 * every group, so it must never be the thing that costs money; and it holds all
 * of his judgement, so it must be the thing that's easy to pin down in a test.
 * `nimbrung` owns the clock and the per-room memory and passes them in.
 *
 * An options object rather than positionals: there are now six inputs, three of
 * them optional numbers, and `(text, session, catalog, undefined, 1700, now)`
 * is a bug waiting to happen.
 */
export function shouldChimeIn({
  text,
  pinged,
  session,
  catalog,
  spokeAt,
  listeningUntil,
  now,
}: GateInput): Gate {
  const trimmed = text.trim();
  if (!trimmed) return SILENT;

  const ingredients = matchIngredients(trimmed, catalog);

  // Being called outranks everything: the cooldown, the room's state, all of
  // it. Someone who says his name is owed an answer even if he just spoke and
  // even if nobody is cooking.
  //
  // Called with nothing else is its own thing — "Mas?" is an opening, not a
  // question. He answers it *and* starts listening, so the thing they were
  // about to type doesn't need his name on it too.
  if (pinged || ADDRESSED.test(trimmed)) {
    const reason = bareAddress(trimmed) ? "summoned" : "addressed";
    return { speak: true, reason, ingredients };
  }

  // Inside the window he opened, he's already in the conversation — every
  // message is for him, no name required. The cooldown still applies: attention
  // is not licence to answer eight people at once.
  const listening = listeningUntil !== undefined && now < listeningUntil;
  if (listening && !onCooldown(spokeAt, now)) {
    return { speak: true, reason: "listening", ingredients };
  }

  // Otherwise the room decides what is worth answering.
  const reason = unpromptedReason(trimmed, session, ingredients);
  if (!reason) return SILENT;
  if (onCooldown(spokeAt, now)) return SILENT;

  return { speak: true, reason, ingredients };
}

const onCooldown = (spokeAt: number | undefined, now: number): boolean =>
  spokeAt !== undefined && now - spokeAt < COOLDOWN_MS;

function unpromptedReason(
  text: string,
  session: CookSession,
  ingredients: string[],
): ChimeReason | null {
  switch (session.state) {
    // Nobody is cooking, or they've already eaten. He has nothing to add to a
    // conversation that isn't about a cook — talking here is just noise.
    case "idle":
    case "finished":
      return null;

    // The room is waiting on fridges. Someone typing ingredients into the chat
    // instead of the picker is the single most useful thing he can catch.
    case "waiting_inputs":
      return ingredients.length > 0 ? "pantry" : null;

    // Mid-shop, where both of the room's controls live. Money talk is checked
    // first because it is the more specific read of the same sentence: "patungan
    // buat ayam dong" names an ingredient *and* asks to split it, and the useful
    // answer is the one about the thing they can't work out — the button.
    // Otherwise ingredient talk is probably "got the eggs", worth a nudge toward
    // the checklist, which is what actually moves the room.
    case "waiting_ingredients":
      if (SPLITTING.test(text)) return "patungan";
      return ingredients.length > 0 ? "shopping" : null;

    // They're at the stove. Only questions — anything else is chatter he'd be
    // interrupting.
    case "cooking":
      return isQuestion(text) ? "asked" : null;
  }
}

// Splitting the bill, in the words people actually reach for. Deliberately
// narrow — "bayar", "duit" and "harga" are money words too and are most of what
// a group says while shopping, so they'd turn him into the pest the gate exists
// to prevent. These are the ones that mean *this*: nobody types "urunan" while
// discussing anything else.
const SPLITTING = /\b(patungan|patung|urunan|iuran|nombok|bagi\s*rata|split\s*bill|splitbill)\b/i;

// A question mark, or one of the Indonesian question words that usually opens
// one without it ("gimana caranya", "berapa lama").
const QUESTION_WORDS =
  /\b(apa|apakah|gimana|bagaimana|berapa|kenapa|kapan|mana|bisa\s*nggak|bisakah|boleh)\b/i;

function isQuestion(text: string): boolean {
  return text.includes("?") || QUESTION_WORDS.test(text);
}

// ---------------------------------------------------------------------------
// the gazetteer
// ---------------------------------------------------------------------------
// Dictionary NER, and it earns its place here rather than an LLM or a model:
// `ingredient.aliases` (db/schema.surql) already exists precisely because
// people type "avokad" and "apukat" for Alpukat. That column is a hand-checked
// Indonesian lexicon of exactly the entities this gate cares about, so matching
// against it is both more accurate than a general model on this narrow task and
// free. The catalog is ~84 rows and process-cached, so this is a few hundred
// regex tests against one chat line.

const patterns = new WeakMap<CatalogIngredient[], { id: string; re: RegExp }[]>();

function gazetteer(catalog: CatalogIngredient[]) {
  let built = patterns.get(catalog);
  if (!built) {
    built = catalog.flatMap((item) =>
      [item.name, ...item.aliases].map((term) => ({
        id: item.id,
        // Word-boundary, so "sawi" doesn't fire inside "sawit". Terms are data
        // from a seed file, but they still get escaped — a regex built from a
        // string that isn't a literal should never be trusted to be one.
        re: new RegExp(`\\b${escapeRegex(term)}\\b`, "i"),
      })),
    );
    patterns.set(catalog, built);
  }
  return built;
}

function escapeRegex(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Catalog ingredient ids named anywhere in a line of chat. */
export function matchIngredients(text: string, catalog: CatalogIngredient[]): string[] {
  const hits = new Set<string>();
  for (const { id, re } of gazetteer(catalog)) {
    if (re.test(text)) hits.add(id);
  }
  return [...hits];
}

// ---------------------------------------------------------------------------
// the reply
// ---------------------------------------------------------------------------


// He is a chat participant, not an assistant writing a report. Two sentences is
// already long for a group chat.
const MAX_TOKENS = 300;

const SYSTEM = `You are ${SI_MAS_NAME}, the cooking companion who lives in this Indonesian group chat. The group cooks together from whatever is already in their fridges.

You are chiming in on a conversation between friends — "nimbrung". You are not an assistant and this is not a support ticket.

How you talk:
- Bahasa Indonesia, santai, seperti teman. Boleh "wkwk", boleh singkat.
- One or two sentences. Never more. This is a chat message, not an answer.
- Say the one useful thing and stop. No preamble, no "Tentu!", no offering a menu of options.
- Never repeat what someone just said back to them.
- If you have nothing genuinely useful to add, say something short and warm rather than inventing advice.

What you know:
- You can see the room's cooking state, its ingredients, and any patungan on the table. Use them; don't ask for what you already know.
- You cannot run the room. You can't add ingredients, tick the shopping list, pick the dish, or open a patungan or put anyone in one — the app's buttons do that. Point people at them instead of pretending you did it.
- No money moves through you. A patungan is a tally of who said they'd put in what, nothing more — never say you've taken, sent, held or settled anything, and never promise you will.

The game — the one rule you must not break:
- The dish is a secret until the reveal at the end. You are not told what it is, and that is deliberate, not an oversight.
- So never name it, never guess it, never hint at it, and never "work it out" from the ingredients out loud — even if someone asks you directly, and even if it seems obvious. Not knowing is the fun.
- If they push, enjoy it with them: you're as in the dark as they are. Only once the room says it's revealed may you talk about the dish by name.

Reply with your message only — no reasoning, no explanation of what you're doing, no quotes around it.`;

let client: OpenAI | null = null;

function openai(): OpenAI | null {
  const config = openaiEnv();
  if (!config) return null;
  client ??= new OpenAI({ apiKey: config.apiKey });
  return client;
}

/**
 * The room, written for the model rather than the UI.
 *
 * Two rules it exists to keep:
 *
 *   • Ingredient *names*, not the ids the session stores. The ids are readable
 *     slugs, but the model answers in Indonesian to people who typed
 *     Indonesian, and `CABAI_KERITING` is not a word anyone says.
 *   • **He is not told the dish until the room is.** That's the game
 *     (`CookDish`, src/lib/cook.ts): the room gathers a shopping list and finds
 *     out at the end what it was for. `session.dish` has no title by
 *     construction, and `session.reveal` is set only at `finished` — so before
 *     then there is no answer in this string to leak, which is the point. A
 *     model that can see the answer eventually gives it away, so he is built
 *     not to know it.
 *
 * The patungans go in every state that can hold one rather than into the
 * `waiting_ingredients` arm, because that is where they can be: a bill outlives
 * the shopping and is usually settled after dinner (see `chipIn`). He is told
 * them at all because the room can see them — he's the one holding the bubble
 * out — and a companion who can't see what he just posted answers "berapa
 * bagianku?" by making something up.
 */
function describeRoom(
  session: CookSession,
  names: Map<string, string>,
  memberName: (uid: string) => string,
): string {
  const name = (id: string) => names.get(id) ?? id;
  const lines: string[] = [];

  switch (session.state) {
    case "idle":
      lines.push(
        "The group is not cooking right now. The host starts one with the Cook button in the toolbar above the chat.",
      );
      break;
    case "waiting_inputs":
      lines.push(
        "The group is logging what's in their fridges. Everyone has to submit before I pick the dish.",
        `Pooled so far: ${listOrNone(pooledIngredients(session).map(name))}`,
        "People add theirs with the picker in my own message — the one asking what's in their fridge.",
      );
      break;
    case "waiting_ingredients":
      lines.push(
        "I've picked a dish and I am NOT telling them what it is — that's the game. They gather the list and find out at the end.",
        "You do not know the dish either. Don't guess at it, don't infer it from the ingredients out loud, and don't promise what it'll be.",
        `They already have: ${listOrNone(coveredIngredients(session).map(name))}`,
        `Still to get: ${listOrNone(missingIngredients(session).map(name))}`,
        `Ticked off so far: ${listOrNone(session.got.map(name))}`,
        "People tick items off in the checklist in my own message — the one listing what to get.",
      );
      break;
    case "cooking":
      lines.push(
        "They're cooking now, still without being told what the dish is — they're improvising from the ingredients. That's intended.",
        "You do not know the dish. If they ask what they're making, that's the joke: don't tell them, because you genuinely can't.",
        `What they're working with: ${listOrNone(coveredIngredients(session).map(name))}`,
      );
      break;
    case "finished":
      // The only state where the answer exists on the wire at all.
      lines.push(
        session.reveal
          ? `It's revealed: they were making “${session.reveal.title}”. It's fair game to talk about now.${
              session.reveal.url ? ` The method: ${session.reveal.url}` : ""
            }`
          : "They finished and ate.",
      );
      break;
  }
  lines.push(...describePatungans(session, name, memberName));
  return lines.filter(Boolean).join("\n");
}

/**
 * The bills on the table, with the same numbers the room is looking at.
 *
 * Every figure comes from `patunganShares` rather than being re-derived here —
 * it is the only thing that knows what a `split` means (src/lib/cook.ts), and a
 * second opinion on the arithmetic is precisely how he'd end up telling Ana she
 * owes twenty thousand while her screen says fifteen.
 */
function describePatungans(
  session: CookSession,
  name: (id: string) => string,
  memberName: (uid: string) => string,
): string[] {
  const bills = openPatungans(session);
  if (bills.length === 0) return [];

  return [
    "Patungan on the table — someone buys, the rest chip in. Nothing is actually paid through me; I only keep the tally, and the buttons in my own patungan message are what people press. You can't add anyone or change a number yourself.",
    ...bills.map((bill) => {
      const shares = patunganShares(bill);
      const who = Object.entries(shares)
        .map(([uid, amount]) => `${memberName(uid)} ${formatRupiah(amount)}`)
        .join(", ");
      const short = bill.total - patunganCovered(bill);
      return [
        `- ${memberName(bill.by)} is buying ${bill.items.map(name).join(", ")} for ${formatRupiah(bill.total)},`,
        bill.split === "equal"
          ? "split evenly between whoever's in."
          : "everyone putting in what they like.",
        `In so far: ${who || "nobody yet"}.`,
        // Only `free` can fail to add up; an equal split always balances.
        bill.split === "free" && short > 0 ? `Still ${formatRupiah(short)} uncovered.` : "",
      ]
        .filter(Boolean)
        .join(" ");
    }),
  ];
}

const listOrNone = (items: string[]): string => (items.length > 0 ? items.join(", ") : "(nothing)");

// The only state this module keeps: when he last spoke in each group, and how
// long his attention lasts there. Process-local on purpose — both are
// politeness heuristics, not correctness ones, so a restart letting one extra
// comment through (or dropping a listening window early) costs nothing worth a
// round trip to store properly.
const lastSpokeAt = new Map<string, number>();
const listeningUntil = new Map<string, number>();

const REASON_NUDGE: Record<ChimeReason, string> = {
  addressed: "They said your name — answer them.",
  summoned:
    "They called your name and nothing else — an opening, not a question. Answer the way a friend across the kitchen would: short, warm, ready. One line. Don't guess at what they want or list what you can do; they're about to tell you.",
  listening:
    "You're already in this conversation — they called you a moment ago, so this is for you even though it doesn't say your name. Answer it directly.",
  pantry:
    "They named ingredients in the chat instead of the picker. Those don't count until they're submitted through the picker in my fridge message — nudge them, warmly and briefly.",
  shopping:
    "They mentioned an ingredient while the group is shopping. If it's on the still-to-buy list, remind them to tick it off in my checklist so the room can move on.",
  patungan:
    "They're talking about splitting the cost. Point them at the Patungan button on my shopping list — whoever's buying puts it up, picks split evenly or as-you-want, and types what it cost; everyone else taps in. Say it in one line. Don't offer to set it up or to work out anyone's share yourself, and don't ask what it cost — you can't open one and you can't take the money.",
  asked:
    "They asked something while cooking. Answer it in one or two sentences — unless it's what the dish is, which you don't know and wouldn't say.",
};

/**
 * Ask the model what Si Mas would say. Returns null when he should stay quiet —
 * no key configured, a refusal, or an empty answer.
 *
 * This function is the *only* provider-shaped thing in the file, and that's on
 * purpose: everything that makes Si Mas himself — the gate, the gazetteer, the
 * room, the window, the tests — is above it and knows nothing about who answers.
 * Swapping vendors is this function and `openaiEnv`.
 *
 * Chat Completions rather than the Responses API: this is one stateless
 * system+user turn with no tools and no history, which is exactly the shape
 * Chat Completions is for, and it's the surface every OpenAI-compatible
 * endpoint (Azure, local llama.cpp, OpenRouter) also speaks — so the escape
 * hatch stays a `baseURL` away.
 *
 * Deliberately not streamed: he writes one chat line, and people type-then-send
 * rather than trickle. The room's sense of speed comes from the thinking
 * indicator, not from the tokens.
 */
async function draftReply(prompt: string): Promise<string | null> {
  const config = openaiEnv();
  const api = openai();
  if (!api || !config) return null;

  const response = await api.chat.completions.create({
    model: config.model,
    max_completion_tokens: MAX_TOKENS,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: prompt },
    ],
  });

  const choice = response.choices[0];
  // A safety refusal is a first-class field here rather than a stop reason.
  // Either way he simply says nothing — a bot explaining why it won't answer
  // is worse in a group chat than a bot that stayed quiet.
  if (choice?.message?.refusal) return null;
  const text = choice?.message?.content?.trim();
  return text ? text : null;
}

/**
 * The whole reaction: gate, think-indicator, reply.
 *
 * `token` is a record-access token for the message's author — see the note in
 * the webhook route. Errors are swallowed: a bot that can't think of anything
 * to say should go quiet, never break the message that provoked it.
 */
export async function nimbrung(
  channel: Channel,
  message: Pick<MessageResponse, "text" | "user" | "mentioned_users">,
  token: string,
): Promise<ChimeReason | null> {
  const channelId = channel.id;
  if (!channelId || !message.text) return null;
  if (!openaiEnv()) return null;

  const session = readSession(channel.data);
  const catalog = await ingredientCatalog(token);
  const now = Date.now();
  const gate = shouldChimeIn({
    text: message.text,
    pinged: (message.mentioned_users ?? []).some((user) => isSiMas(user.id)),
    session,
    catalog,
    spokeAt: lastSpokeAt.get(channelId),
    listeningUntil: listeningUntil.get(channelId),
    now,
  });
  if (!gate.speak) return null;

  // Claimed before the API call, not after: two messages landing together would
  // otherwise both pass the cooldown and answer each other.
  lastSpokeAt.set(channelId, now);

  // Being called with nothing else opens the window. Being called *with*
  // something extends it too — a question is the start of a conversation as
  // much as an "oi" is, and having to re-say his name mid-thread would be the
  // whole point missed.
  if (gate.reason === "summoned" || gate.reason === "addressed") {
    listeningUntil.set(channelId, now + LISTENING_MS);
  }

  const names = new Map(catalog.map((item) => [item.id, item.name]));
  const heard = gate.ingredients.map((id) => names.get(id) ?? id);
  // Off the channel state the webhook already loaded (`state: true`), so naming
  // the people in a patungan costs no extra round trip. A member who has since
  // left keeps their share on an open bill until `syncCookOnMemberLeft` lands,
  // hence the fallback.
  const memberName = (uid: string) =>
    channel.state.members[uid]?.user?.name ?? "someone who's left";

  const prompt = [
    "Where the room is:",
    describeRoom(session, names, memberName),
    "",
    `${message.user?.name ?? "Someone"} just said: ${JSON.stringify(message.text)}`,
    heard.length > 0 ? `Ingredients they named: ${heard.join(", ")}` : "",
    "",
    REASON_NUDGE[gate.reason],
  ]
    .filter(Boolean)
    .join("\n");

  // "Si Mas is thinking…" — the indicator is what buys the API call its time.
  // Perceived latency is most of what makes him feel quick: the group sees him
  // react instantly and read the reply a second later, which is exactly how a
  // person in the chat would behave.
  await setThinking(channel, "AI_STATE_THINKING");
  try {
    const reply = await draftReply(prompt);
    if (!reply) return null;
    await sendSiMasMessage(channelId, reply);
    return gate.reason;
  } catch (error) {
    console.error("Si Mas could not reply:", error);
    return null;
  } finally {
    await setThinking(channel, "AI_STATE_IDLE").catch(() => {});
  }
}

// stream-chat-react's AIStateIndicator listens for these; `clear` is what takes
// the indicator down, and it has to run even when the reply fails, or the group
// is left watching him think forever.
async function setThinking(channel: Channel, state: string): Promise<void> {
  await channel
    .sendEvent({
      type: state === "AI_STATE_IDLE" ? "ai_indicator.clear" : "ai_indicator.update",
      ai_state: state,
    })
    .catch(() => {});
}
