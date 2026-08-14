// Myster — nimbrung (port of src/server/myster.ts).
//
// The narration (cook.ts) is Myster announcing each transition; this is the
// other half — him joining the conversation between them. Two stages: a pure,
// sub-millisecond gate (shouldChimeIn) that decides whether he has any business
// speaking, and one model call (draftReply) when he does. Triggered from the
// create-message handler (./messages.ts) instead of the old Stream webhook; the
// reply is posted via Myster (../voice). Silent unless OPENAI_API_KEY is set.
import OpenAI from "openai";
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
} from "@gh7/core/cook";
import { MYSTER_NAME } from "@gh7/core/myster";
import { openaiEnv } from "../env";
import { ingredientCatalog } from "../recipes";
import { asMyster, asUser, firstRow, groupRid } from "./context";
import { sayMyster } from "./voice";

const COOLDOWN_MS = 25_000;
export const LISTENING_MS = 3 * 60_000;

const ADDRESSED = /\b(si\s*mas|mas|simas|myster)\b/i;
const ADDRESS_TOKENS = /(^|\s)@?\s*(si\s*mas|simas|mas|myster)\b[\s,.!?:;]*/gi;

export type ChimeReason =
  | "addressed"
  | "summoned"
  | "listening"
  | "pantry"
  | "shopping"
  | "patungan"
  | "asked";

export type Gate = { speak: false } | { speak: true; reason: ChimeReason; ingredients: string[] };
const SILENT: Gate = { speak: false };

export function bareAddress(text: string): boolean {
  return text.replace(ADDRESS_TOKENS, " ").trim().length === 0;
}

export type GateInput = {
  text: string;
  pinged: boolean;
  session: CookSession;
  catalog: CatalogIngredient[];
  spokeAt?: number;
  listeningUntil?: number;
  now: number;
};

/** Whether Myster should say something, and why. Pure — every input is a parameter. */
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

  if (pinged || ADDRESSED.test(trimmed)) {
    const reason = bareAddress(trimmed) ? "summoned" : "addressed";
    return { speak: true, reason, ingredients };
  }
  const listening = listeningUntil !== undefined && now < listeningUntil;
  if (listening && !onCooldown(spokeAt, now))
    return { speak: true, reason: "listening", ingredients };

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
    case "idle":
    case "finished":
      return null;
    case "waiting_inputs":
      return ingredients.length > 0 ? "pantry" : null;
    case "waiting_ingredients":
      if (SPLITTING.test(text)) return "patungan";
      return ingredients.length > 0 ? "shopping" : null;
    case "cooking":
      return isQuestion(text) ? "asked" : null;
  }
}

const SPLITTING = /\b(patungan|patung|urunan|iuran|nombok|bagi\s*rata|split\s*bill|splitbill)\b/i;
const QUESTION_WORDS =
  /\b(apa|apakah|gimana|bagaimana|berapa|kenapa|kapan|mana|bisa\s*nggak|bisakah|boleh)\b/i;
const isQuestion = (text: string): boolean => text.includes("?") || QUESTION_WORDS.test(text);

// Dictionary NER against ingredient.aliases (a hand-checked Indonesian lexicon).
const patterns = new WeakMap<CatalogIngredient[], { id: string; re: RegExp }[]>();
function gazetteer(catalog: CatalogIngredient[]) {
  let built = patterns.get(catalog);
  if (!built) {
    built = catalog.flatMap((item) =>
      [item.name, ...item.aliases].map((term) => ({
        id: item.id,
        re: new RegExp(`\\b${escapeRegex(term)}\\b`, "i"),
      })),
    );
    patterns.set(catalog, built);
  }
  return built;
}
const escapeRegex = (term: string): string => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function matchIngredients(text: string, catalog: CatalogIngredient[]): string[] {
  const hits = new Set<string>();
  for (const { id, re } of gazetteer(catalog)) if (re.test(text)) hits.add(id);
  return [...hits];
}

// ---------------------------------------------------------------------------
// the reply
// ---------------------------------------------------------------------------

const MAX_TOKENS = 300;
const SYSTEM = `You are ${MYSTER_NAME}, the cooking companion who lives in this Indonesian group chat. The group cooks together from whatever is already in their fridges.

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
      lines.push(
        session.reveal
          ? `It's revealed: they were making “${session.reveal.title}”. It's fair game to talk about now.${session.reveal.url ? ` The method: ${session.reveal.url}` : ""}`
          : "They finished and ate.",
      );
      break;
  }
  lines.push(...describePatungans(session, name, memberName));
  return lines.filter(Boolean).join("\n");
}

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
        bill.split === "free" && short > 0 ? `Still ${formatRupiah(short)} uncovered.` : "",
      ]
        .filter(Boolean)
        .join(" ");
    }),
  ];
}
const listOrNone = (items: string[]): string => (items.length > 0 ? items.join(", ") : "(nothing)");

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
  if (choice?.message?.refusal) return null;
  const text = choice?.message?.content?.trim();
  return text ? text : null;
}

/**
 * The whole reaction: gate, reply. Fired (not awaited) from sendMessage after a
 * member's message lands. `token` is the message author's — used only to read
 * reference data (the ingredient catalog) and the room, exactly as they could.
 * Errors are swallowed; the reply is posted as Myster.
 */
export async function nimbrung(
  groupId: string,
  token: string,
  message: { text: string; senderName: string },
): Promise<void> {
  if (!openaiEnv() || !message.text) return;
  const g = groupRid(groupId);
  const gidStr = g.toString();

  // Read the room (session) and member names under the author's own token.
  const { session, memberNames } = await asUser(token, async (db) => {
    const row = firstRow<{ cook?: CookSession }>(
      await db.query("SELECT cook FROM group WHERE id = $g", { g }),
    );
    const users = (
      (await db.query(
        "SELECT id, name FROM user WHERE id IN (SELECT VALUE in FROM member WHERE out = $g AND status = 'joined')",
        { g },
      )) as { id: unknown; name?: string }[][]
    )[0] as { id: unknown; name?: string }[];
    const names = new Map<string, string>();
    for (const u of users ?? []) {
      const s = String(u.id);
      names.set(s.slice(s.indexOf(":") + 1), u.name ?? "someone");
    }
    return { session: readSession({ cook: row?.cook }), memberNames: names };
  });

  const catalog = await ingredientCatalog(token);
  const now = Date.now();
  const gate = shouldChimeIn({
    text: message.text,
    pinged: false, // mentions are text-only now; the ADDRESSED regex catches them
    session,
    catalog,
    spokeAt: lastSpokeAt.get(gidStr),
    listeningUntil: listeningUntil.get(gidStr),
    now,
  });
  if (!gate.speak) return;

  lastSpokeAt.set(gidStr, now); // claim before the API call
  if (gate.reason === "summoned" || gate.reason === "addressed")
    listeningUntil.set(gidStr, now + LISTENING_MS);

  const names = new Map(catalog.map((item) => [item.id, item.name]));
  const heard = gate.ingredients.map((id) => names.get(id) ?? id);
  const memberName = (uid: string) => memberNames.get(uid) ?? "someone who's left";

  const prompt = [
    "Where the room is:",
    describeRoom(session, names, memberName),
    "",
    `${message.senderName} just said: ${JSON.stringify(message.text)}`,
    heard.length > 0 ? `Ingredients they named: ${heard.join(", ")}` : "",
    "",
    REASON_NUDGE[gate.reason],
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const reply = await draftReply(prompt);
    if (!reply) return;
    await asMyster((db) => sayMyster(db, g, reply));
  } catch (error) {
    console.error("Myster could not reply:", error);
  }
}
