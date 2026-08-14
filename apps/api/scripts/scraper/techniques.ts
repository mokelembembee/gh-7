// Cooking skills and tools — two separate entities, curated like catalog.ts.
//
// Nothing upstream provides this: USDA has no notion of technique, and Cookpad
// publishes no taxonomy of its own. So the taxonomy is hand-written, and a
// recipe's skills are inferred from its title.
//
// From the TITLE, not from `steps` — the index does hold the method now (see
// docs/data.md), and this still doesn't read it. Titles are the better signal
// and the cheaper one; free prose would have to be parsed to say the same
// thing worse. Worth revisiting only if the ~2/3 coverage below stops being
// enough.
//
// That inference is only viable because Indonesian recipe titles are unusually
// method-forward — "Tumis Kubis", "Nasi Goreng Pakcoy". `tumis` alone appears
// in 117 of the 408 indexed titles. It is still inference, not extraction: a
// title like "Salad Sayur" names no method, so recipes can legitimately
// resolve to zero skills, and that is reported rather than guessed at.
//
// A skill is a transferable *technique*, not a dish. Balado, gulai and semur
// are dishes — they appear only as title patterns pointing at the technique
// that defines them, never as skills of their own.
import { toIngredientId } from "./slug";

/**
 * 1-5, hand-assigned. The axis is "how likely is a first-timer to get an
 * acceptable result with no guidance?" — not how long the cook takes, and not
 * how impressive the dish is.
 *
 *   1 Pemula   — no heat, cannot really fail
 *   2 Mudah    — everyday heat, forgiving; the Indonesian weeknight baseline
 *   3 Menengah — hot oil or texture judgement, easy to botch
 *   4 Mahir    — sustained control over a long cook
 *   5 Ahli     — hours of judgement; experience shows
 *
 * Calibration note: `menumis` sits at 2, not 3. It is the single most common
 * technique in the index (139 of 408 titles) and the first thing most cooks
 * here learn — rating the ordinary weeknight stir-fry "intermediate" would
 * say more about the scale than about the food. Deep-frying stays at 3:
 * oil temperature genuinely punishes a beginner.
 */
export type Difficulty = 1 | 2 | 3 | 4 | 5;

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  1: "Pemula",
  2: "Mudah",
  3: "Menengah",
  4: "Mahir",
  5: "Ahli",
};

export type Skill = {
  /** Indonesian name; drives the ID (Menumis -> MENUMIS). */
  name: string;
  description: string;
  aliases: string[];
  difficulty: Difficulty;
  /**
   * Title words implying this skill, matched word-boundary anchored and
   * lowercased. A technique can be legitimate and simply not occur in the
   * current index (nothing here is a rendang).
   */
  titlePatterns: string[];
  /** Gating tools this technique cannot be done without. Usually none. */
  requiredTools: string[];
};

/**
 * Only equipment a recipe is genuinely blocked without.
 *
 * The test is "would a typical Indonesian home kitchen not have this, and is
 * there no workable substitute?" — which excludes almost everything. A wajan,
 * panci, pisau, talenan, spatula, saringan, mangkuk and cobek are in every
 * kitchen here; listing them as requirements is noise dressed as data, and it
 * buried the one fact that matters ("this one needs an oven") in a pile of
 * things nobody needs telling. Most recipes therefore require NO tool, and an
 * empty list is the expected, useful answer.
 */
export type Tool = {
  name: string;
  description: string;
  aliases: string[];
  /** Why owning this is a real constraint — the bar for being in this list. */
  whyRequired: string;
  /** Title words naming the tool directly, e.g. "Ayam Presto". */
  titlePatterns: string[];
};

export const TOOLS: Tool[] = [
  {
    name: "Oven",
    description: "Oven untuk memanggang dengan panas kering.",
    aliases: ["oven listrik", "oven tangkring"],
    whyRequired:
      "Sebagian besar dapur rumah di Indonesia tidak punya oven, dan panas keringnya tidak bisa ditiru wajan.",
    titlePatterns: ["oven"],
  },
  {
    name: "Panci presto",
    description: "Panci bertekanan untuk melunakkan bahan keras dalam waktu singkat.",
    aliases: ["presto", "pressure cooker", "panci tekan"],
    whyRequired:
      "Alat khusus. Tanpa presto, tulang lunak dan daging keras butuh berjam-jam dan hasilnya tetap berbeda.",
    titlePatterns: ["presto"],
  },
  {
    name: "Panggangan",
    description: "Panggangan atau bara arang untuk membakar.",
    aliases: ["griller", "bara", "arang", "grill", "pemanggang"],
    whyRequired: "Aroma bakar dari bara tidak bisa digantikan wajan atau oven.",
    titlePatterns: ["panggangan", "bara"],
  },
  {
    name: "Kukusan",
    description: "Dandang atau kukusan untuk memasak dengan uap.",
    aliases: ["dandang", "steamer", "klakat"],
    whyRequired:
      "Mengukus butuh wadah beruap; menumpuk piring di panci bukan pengganti yang andal.",
    titlePatterns: ["kukusan", "dandang"],
  },
  {
    name: "Blender",
    description: "Blender untuk menghaluskan bahan sampai benar-benar lembut atau cair.",
    aliases: ["food processor", "chopper", "juicer"],
    whyRequired:
      "Cobek bisa menggantikan untuk bumbu, tapi tidak untuk jus atau tekstur yang benar-benar halus.",
    titlePatterns: ["blender"],
  },
];

export const SKILLS: Skill[] = [
  // ---- 1: Pemula --------------------------------------------------------
  {
    name: "Mencampur",
    description: "Menyatukan bahan mentah atau matang tanpa dimasak lagi.",
    aliases: ["campur", "aduk"],
    difficulty: 1,
    titlePatterns: ["salad", "urap", "lalap", "lalapan", "asinan", "rujak", "acar", "kuluban"],
    requiredTools: [],
  },
  {
    name: "Memblender",
    description: "Menghaluskan bahan dengan blender.",
    aliases: ["blender", "diblender"],
    difficulty: 1,
    titlePatterns: ["blender", "jus", "smoothie", "puree"],
    requiredTools: ["Blender"],
  },

  // ---- 2: Mudah ---------------------------------------------------------
  {
    name: "Merebus",
    description: "Memasak dalam air atau kaldu mendidih.",
    aliases: ["rebus", "direbus", "kuah"],
    difficulty: 2,
    // Deliberately excludes words that look like methods but aren't, each
    // checked against the real index: `sayur` just means "vegetable" ("Bakwan
    // Sayur", "Tumis Sayur Kubis"), `bakso` is an ingredient ("Tumis Pakcoy
    // Bakso" is a stir-fry), and `soto` only ever appeared as a seasoning
    // ("Nasi Goreng Bumbu Soto"). A wrong skill is worse than no skill.
    // `gulai`/`opor` are dishes, but both are definitionally simmered in
    // spiced coconut milk.
    titlePatterns: [
      "rebus",
      "sup",
      "sop",
      "soup",
      "kuah",
      "bening",
      "bobor",
      "lodeh",
      "sayur asem",
      "sayur asam",
      "kaldu",
      "gulai",
      "opor",
    ],
    requiredTools: [],
  },
  {
    name: "Mengukus",
    description: "Memasak dengan uap air panas.",
    aliases: ["kukus", "dikukus"],
    difficulty: 2,
    titlePatterns: ["kukus", "siomay", "dimsum", "pepes", "botok"],
    requiredTools: ["Kukusan"],
  },
  {
    name: "Mengorak-arik",
    description: "Mengaduk telur dan bahan lain di wajan panas hingga berbutir.",
    aliases: ["orak arik", "orak-arik", "scramble"],
    difficulty: 2,
    titlePatterns: ["orak arik", "orak-arik", "orak", "scramble"],
    requiredTools: [],
  },
  {
    name: "Memanggang",
    description: "Memasak dengan panas kering di dalam oven.",
    aliases: ["panggang", "oven"],
    difficulty: 2,
    // Split from Membakar on purpose: oven-roasting is forgiving, grilling
    // over coals is not, and Indonesian uses two different words for them.
    titlePatterns: ["panggang", "oven", "roasted"],
    requiredTools: ["Oven"],
  },
  {
    name: "Menumis",
    description: "Memasak cepat dengan sedikit minyak panas sambil terus diaduk.",
    aliases: ["tumis", "oseng", "cah"],
    difficulty: 2,
    titlePatterns: ["tumis", "tumisan", "oseng", "oseng-oseng", "cah", "tummis"],
    requiredTools: [],
  },

  // ---- 3: Menengah ------------------------------------------------------
  {
    name: "Menggoreng",
    description: "Memasak dalam minyak panas, dari sedikit minyak sampai terendam.",
    aliases: ["goreng", "digoreng"],
    difficulty: 3,
    titlePatterns: ["goreng", "gorengan", "crispy", "kriuk", "krispi", "dadar", "mendoan"],
    requiredTools: [],
  },
  {
    name: "Mengulek",
    description: "Menghaluskan bumbu dengan cobek dan ulekan sampai teksturnya pas.",
    aliases: ["ulek", "uleg", "haluskan"],
    difficulty: 3,
    // `balado` and `rica` are dishes, but both are defined by a ground-chilli
    // paste — the technique is the point of the name.
    titlePatterns: [
      "sambal",
      "sambel",
      "ulek",
      "uleg",
      "geprek",
      "bumbu halus",
      "penyet",
      "balado",
      "rica",
    ],
    // A cobek is in every kitchen here — not a gating tool.
    requiredTools: [],
  },
  {
    name: "Menyangrai",
    description: "Menyangrai bumbu atau kelapa di wajan kering tanpa minyak.",
    aliases: ["sangrai", "disangrai"],
    difficulty: 3,
    titlePatterns: ["sangrai", "serundeng"],
    requiredTools: [],
  },

  // ---- 4: Mahir ---------------------------------------------------------
  {
    name: "Membakar",
    description: "Memasak di atas bara atau panggangan sampai harum dan sedikit gosong.",
    aliases: ["bakar", "dibakar", "grill"],
    difficulty: 4,
    titlePatterns: ["bakar", "grill", "grilled", "sate"],
    requiredTools: ["Panggangan"],
  },
  {
    name: "Mengungkep",
    description: "Memasak perlahan dalam bumbu dan sedikit air sampai meresap dan menyusut.",
    aliases: ["ungkep", "diungkep"],
    difficulty: 4,
    // `semur` is a dish, but it is definitionally a slow kecap braise.
    titlePatterns: ["ungkep", "ungkeb", "semur"],
    requiredTools: [],
  },

  // ---- 5: Ahli ----------------------------------------------------------
  {
    name: "Merendang",
    description:
      "Memasak santan dan bumbu berjam-jam sampai airnya habis, minyaknya keluar, dan bumbunya mengering berwarna gelap.",
    aliases: ["rendang", "merandang"],
    difficulty: 5,
    // Nothing in the current index is a rendang. The taxonomy describes
    // Indonesian cooking, not just these 408 titles, so it stays.
    titlePatterns: ["rendang", "randang"],
    requiredTools: [],
  },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Same word-boundary approach as the ingredient matcher: \b is ASCII-only and
// would still fire on substrings — "sup" inside "supermarket", "cah" inside
// "cahaya".
function titleMatcher(word: string): RegExp {
  return new RegExp(`(?<![\\p{L}])${escapeRegex(word)}(?![\\p{L}])`, "iu");
}

const SKILL_PATTERNS = SKILLS.flatMap((skill) =>
  skill.titlePatterns.map((word) => ({
    id: toIngredientId(skill.name),
    pattern: titleMatcher(word),
  })),
);

const TOOL_PATTERNS = TOOLS.flatMap((tool) =>
  tool.titlePatterns.map((word) => ({
    id: toIngredientId(tool.name),
    pattern: titleMatcher(word),
  })),
);

const SKILL_BY_ID = new Map(SKILLS.map((skill) => [toIngredientId(skill.name), skill]));

/** Skill IDs implied by a recipe title. May legitimately be empty. */
export function deriveSkills(title: string): string[] {
  const ids = new Set<string>();
  for (const { id, pattern } of SKILL_PATTERNS) {
    if (pattern.test(title)) ids.add(id);
  }
  return [...ids].sort();
}

/**
 * Gating tools a recipe needs: those required by its skills, plus any named
 * outright in the title ("Ayam Presto"). Usually empty — see the Tool doc.
 */
export function deriveTools(title: string, skillIds: string[]): string[] {
  const tools = new Set<string>();
  for (const skillId of skillIds) {
    for (const tool of SKILL_BY_ID.get(skillId)?.requiredTools ?? []) {
      tools.add(toIngredientId(tool));
    }
  }
  // A title can name equipment no skill implies — presto is the whole point.
  for (const { id, pattern } of TOOL_PATTERNS) {
    if (pattern.test(title)) tools.add(id);
  }
  return [...tools].sort();
}

/**
 * A recipe is as hard as its hardest technique. Null when no skill was
 * derived — unknown, which is not the same as easy.
 */
export function difficultyForSkills(skillIds: string[]): Difficulty | null {
  const levels = skillIds
    .map((id) => SKILL_BY_ID.get(id)?.difficulty)
    .filter((d): d is Difficulty => d !== undefined);
  return levels.length ? (Math.max(...levels) as Difficulty) : null;
}
