// Collectible series of dishes — hand-curated, like catalog.ts and
// techniques.ts, and for the same reason: nothing upstream knows what belongs
// together. Cookpad has no notion of "nusantara", and inferring one from titles
// would put Es Jus Pakcoy Tape Singkong in it.
//
// A SET IS A LABEL, NOT A RULE. Nothing in a cook reads these: Si Mas still
// picks from every seeded recipe, the ranker never sees a set, and belonging to
// one makes a dish no likelier to come up. A set is the shelf's structure — the
// difference between owning nine dishes and being four away from finishing
// something. Keep it that way: the moment a set filters what may be cooked, a
// room's shopping list is chosen by curation rather than by what is in their
// fridge, which costs about four extra things to buy per trip (docs/data.md).
//
// 5-7 dishes each. Small enough to finish, big enough to want to.
//
// Recipe ids are `cookpad_<id>` records in db/data/recipes.json. A typo here is
// a seed-time error rather than a set that quietly renders one slot short —
// same rule as catalog.ts's fdcIds.

export type RecipeSet = {
  /** Record-id part, e.g. `nusantara`. */
  id: string;
  /** Indonesian, and the room's own words — this is shelf furniture. */
  label: string;
  /** One line on what holds it together. Shown under the label. */
  blurb: string;
  /** `recipe` record-id parts. 5-7 of them; see the note above. */
  recipes: string[];
};

export const SETS: RecipeSet[] = [
  {
    id: "nusantara",
    label: "Set Makanan Lokal Nusantara",
    blurb: "Yang dimasak ibu-ibu se-Indonesia.",
    recipes: [
      "cookpad_25232370", // Urap Kubis Kacang Panjang
      "cookpad_26306090", // Pecel Lele Khas Lamongan
      "cookpad_16489638", // Sambal Kol Goreng
      "cookpad_13578938", // Nasi Goreng Pakcoy Bumbu Soto
      "cookpad_25203517", // Bakwan Sayur (Kol–Wortel–Daun Bawang)
      "cookpad_25870303", // Perkedel Tempe Daun Bawang
    ],
  },
  {
    id: "tumisan",
    label: "Set Tumisan Rumahan",
    blurb: "Satu wajan, lima belas menit, selesai.",
    recipes: [
      "cookpad_22973627", // Tumis Wortel Pokcoy
      "cookpad_24420000", // Tumis Lettuce
      "cookpad_24430092", // Tumis Sawi Tahu
      "cookpad_24461155", // Tumis Ceciwis (Kubis Hijau)
      "cookpad_24581556", // Tumis Pakcoy Bakso
      "cookpad_17292648", // Tumis Labu Siam Cabe Keriting
    ],
  },
  {
    id: "jajanan",
    label: "Set Jajanan Gorengan",
    blurb: "Buat yang nggak bisa lihat minyak panas nganggur.",
    recipes: [
      "cookpad_25198179", // Bakwan Selada
      "cookpad_24230215", // Martabak Telur Kol & Kornet
      "cookpad_25130053", // Martabak Telur Daun Bawang
      "cookpad_26106645", // Risoles Isi Kentang dan Wortel
      "cookpad_25943728", // Bakwan Udang Jagung Wortel
    ],
  },
];

/** Every recipe id any set names, deduped. The seed pins these — see seed.ts. */
export function setRecipeIds(): string[] {
  return [...new Set(SETS.flatMap((set) => set.recipes))];
}
