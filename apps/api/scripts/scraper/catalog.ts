// Hand-authored bridge between two US datasets and Indonesian kitchen names.
//
// Neither source can be machine-translated safely: USDA SR Legacy has ~7,800
// descriptions like "Cabbage, common (danish, domestic, and pointed types),
// stored, raw", and FoodKeeper's taxonomy is US retail shaped ("Greens",
// "Peppers"). Mapping is therefore explicit and curated rather than fuzzy —
// every fdcId and foodkeeperId below was looked up against the real files, so a
// typo surfaces as a build error instead of a silently empty nutrition panel.
//
// Scope is Indonesian home cooking. Rows in either source with no Indonesian
// counterpart (Turducken, Kugel, root beer) are intentionally left out.
//
// fdcId       -> sr_legacy/food.csv          (nutrition, per 100 g)
// foodkeeperId-> foodkeeper.json "Product"   (storage life)
// null on either side means "this source genuinely has no equivalent" — see
// `note`. Indonesian aromatics (serai, lengkuas, daun jeruk, kemiri) are simply
// absent from SR Legacy.

export type Category =
  | "SAYURAN"
  | "BUAH"
  | "PROTEIN_HEWANI"
  | "PROTEIN_NABATI"
  | "PRODUK_SUSU"
  | "BUMBU_REMPAH"
  | "BAHAN_POKOK";

/**
 * What an ingredient is derived from, for diet filtering.
 *
 * This is NOT derivable from `category`, and assuming otherwise is a
 * correctness bug with a straight face: SANTAN sits in PRODUK_SUSU but is
 * coconut, MARGARIN is plant fat, SAUS_TIRAM is filed under BUMBU_REMPAH but
 * is oyster, and MIE_TELUR hides egg in BAHAN_POKOK. Category-derived rules
 * would ban coconut milk for vegans and wave oyster sauce through.
 *
 * So every ingredient is classified by hand below, and build.ts fails if one
 * is missing — defaulting to "nabati" would silently turn beef vegan.
 */
export type DietClass = "nabati" | "telur" | "susu" | "ikan" | "daging";

/** Diet -> the classes it permits. Ordered least to most permissive. */
export const DIET_ALLOWS: Record<string, DietClass[]> = {
  vegan: ["nabati"],
  vegetarian: ["nabati", "telur", "susu"],
  pescatarian: ["nabati", "telur", "susu", "ikan"],
  bebas: ["nabati", "telur", "susu", "ikan", "daging"],
};

export const DIET_LABELS: Record<string, string> = {
  vegan: "Vegan",
  vegetarian: "Vegetarian",
  pescatarian: "Pescatarian",
  bebas: "Bebas",
};

/**
 * id -> what it comes from. Every entry in CATALOG must appear here.
 * `nabati` (plant) is the common case but is never a default — see DietClass.
 */
export const DIET_CLASS: Record<string, DietClass> = {
  // --- hewani: daging (meat & poultry) ---
  AYAM_UTUH: "daging",
  DADA_AYAM: "daging",
  PAHA_AYAM: "daging",
  DAGING_SAPI: "daging",
  DAGING_SAPI_GILING: "daging",
  // --- hewani: ikan & seafood ---
  IKAN_KEMBUNG: "ikan",
  IKAN_TONGKOL: "ikan",
  UDANG: "ikan",
  // Oyster extract. Filed under BUMBU_REMPAH, and the single most likely
  // ingredient to slip past a vegetarian filter.
  SAUS_TIRAM: "ikan",
  // --- telur ---
  TELUR_AYAM: "telur",
  MIE_TELUR: "telur", // egg noodles — the "telur" is in the name, not the category
  // --- susu ---
  SUSU_SAPI: "susu",
  KEJU_CHEDDAR: "susu",
  MENTEGA: "susu",
  // --- nabati: everything else ---
  SANTAN: "nabati", // coconut, despite living in PRODUK_SUSU
  MARGARIN: "nabati", // plant fat, despite living in PRODUK_SUSU
  ALPUKAT: "nabati",
  APEL: "nabati",
  ASAM_JAWA: "nabati",
  BAWANG_BOMBAY: "nabati",
  BAWANG_MERAH: "nabati",
  BAWANG_PUTIH: "nabati",
  BAYAM: "nabati",
  BERAS: "nabati",
  BIHUN: "nabati",
  BROKOLI: "nabati",
  BUNCIS: "nabati",
  CABAI_KERITING: "nabati",
  CABAI_MERAH_BESAR: "nabati",
  CABAI_RAWIT: "nabati",
  DAUN_BAWANG: "nabati",
  DAUN_JERUK: "nabati",
  DAUN_KETUMBAR: "nabati",
  DAUN_SALAM: "nabati",
  GARAM: "nabati",
  GULA_MERAH: "nabati",
  GULA_PASIR: "nabati",
  JAGUNG_MANIS: "nabati",
  JAHE: "nabati",
  JAHE_BUBUK: "nabati",
  JAMUR_TIRAM: "nabati",
  JERUK_NIPIS: "nabati",
  KACANG_TANAH: "nabati",
  KANGKUNG: "nabati",
  KECAP_ASIN: "nabati",
  KECAP_MANIS: "nabati",
  KEMANGI: "nabati",
  KEMBANG_KOL: "nabati",
  KEMIRI: "nabati",
  KENTANG: "nabati",
  KETUMBAR_BUBUK: "nabati",
  KUBIS: "nabati",
  KUNYIT: "nabati",
  LABU_SIAM: "nabati",
  LENGKUAS: "nabati",
  MANGGA: "nabati",
  MERICA: "nabati",
  MINYAK_GORENG: "nabati",
  MINYAK_KELAPA: "nabati",
  MINYAK_WIJEN: "nabati",
  NANAS: "nabati",
  PAKCOY: "nabati",
  PAPRIKA: "nabati",
  PEPAYA: "nabati",
  PISANG: "nabati",
  REBUNG: "nabati",
  SAUS_SAMBAL: "nabati",
  SAUS_TOMAT: "nabati",
  SAWI_HIJAU: "nabati",
  SAWI_PUTIH: "nabati",
  SELADA: "nabati",
  SEMANGKA: "nabati",
  SERAI: "nabati",
  SINGKONG: "nabati",
  TAHU: "nabati",
  TAUGE: "nabati",
  TEMPE: "nabati",
  TEPUNG_TERIGU: "nabati",
  TERONG: "nabati",
  TIMUN: "nabati",
  TOMAT: "nabati",
  TOMAT_CERI: "nabati",
  UBI_JALAR: "nabati",
  WORTEL: "nabati",
};

export const CATEGORY_LABELS: Record<Category, string> = {
  SAYURAN: "Sayuran",
  BUAH: "Buah",
  PROTEIN_HEWANI: "Protein hewani",
  PROTEIN_NABATI: "Protein nabati",
  PRODUK_SUSU: "Produk susu & telur",
  BUMBU_REMPAH: "Bumbu & rempah",
  BAHAN_POKOK: "Bahan pokok",
};

/** What the app shows. The Indonesian above stays the key language — see ENGLISH. */
export const CATEGORY_LABELS_EN: Record<Category, string> = {
  SAYURAN: "Vegetables",
  BUAH: "Fruit",
  PROTEIN_HEWANI: "Meat & fish",
  PROTEIN_NABATI: "Plant protein",
  PRODUK_SUSU: "Dairy & eggs",
  BUMBU_REMPAH: "Spices & seasoning",
  BAHAN_POKOK: "Staples",
};

/**
 * id -> what the app calls it, and where its photo comes from.
 *
 * The app displays English (the UI language) while the database keeps
 * Indonesian: `name` derives the record ID via slug.ts, and the Cookpad matcher
 * reads Indonesian recipe lines against `name`/`aliases`. Renaming the rows
 * would rekey the entire database and break recipe matching, so English is an
 * additional field and never a replacement. build.ts folds the Indonesian name
 * into `aliases` so "wortel" still finds Carrot.
 *
 * `wikipedia` is an EN article title whose lead image becomes the ingredient's
 * photo (scripts/scraper/images.ts). Titles are curated rather than guessed
 * from the name for the same reason fdcIds are: "Bayam" searched blind lands on
 * amaranth, "Selada" on a salad plate.
 *
 * Distinct articles matter where names collide. USDA maps CABAI_KERITING and
 * CABAI_MERAH_BESAR to one row ("Peppers, hot chili, red, raw"), so pointing
 * both at "Chili pepper" would put the identical photo under two different
 * names — the exact confusion the picker's category labels exist to prevent.
 *
 * `commonsFile` overrides the article's lead image with a specific Commons file
 * for the cases an article cannot answer: "Chicken as food" has one lead photo
 * but we sell three cuts of it, and a ground spice has no article of its own.
 */
export type EnglishEntry = {
  nameEn: string;
  /** EN Wikipedia article title; redirects are followed. */
  wikipedia: string;
  /** `File:…` on Commons, when the article's lead image is the wrong thing. */
  commonsFile?: string;
};

export const ENGLISH: Record<string, EnglishEntry> = {
  // ---- Sayuran -----------------------------------------------------------
  KUBIS: { nameEn: "Cabbage", wikipedia: "Cabbage" },
  WORTEL: { nameEn: "Carrot", wikipedia: "Carrot" },
  CABAI_KERITING: { nameEn: "Curly red chili", wikipedia: "Cayenne pepper" },
  CABAI_MERAH_BESAR: { nameEn: "Large red chili", wikipedia: "Capsicum annuum" },
  CABAI_RAWIT: { nameEn: "Bird's eye chili", wikipedia: "Bird's eye chili" },
  SAWI_HIJAU: { nameEn: "Mustard greens", wikipedia: "Brassica juncea" },
  SAWI_PUTIH: { nameEn: "Napa cabbage", wikipedia: "Napa cabbage" },
  PAKCOY: { nameEn: "Bok choy", wikipedia: "Bok choy" },
  SELADA: { nameEn: "Lettuce", wikipedia: "Lettuce" },
  DAUN_BAWANG: { nameEn: "Spring onion", wikipedia: "Scallion" },
  BAYAM: { nameEn: "Spinach", wikipedia: "Spinach" },
  KANGKUNG: { nameEn: "Water spinach", wikipedia: "Ipomoea aquatica" },
  BROKOLI: { nameEn: "Broccoli", wikipedia: "Broccoli" },
  KEMBANG_KOL: { nameEn: "Cauliflower", wikipedia: "Cauliflower" },
  BUNCIS: { nameEn: "Green beans", wikipedia: "Green bean" },
  TAUGE: { nameEn: "Bean sprouts", wikipedia: "Bean sprout" },
  REBUNG: { nameEn: "Bamboo shoots", wikipedia: "Bamboo shoot" },
  JAMUR_TIRAM: { nameEn: "Oyster mushroom", wikipedia: "Pleurotus ostreatus" },
  LABU_SIAM: { nameEn: "Chayote", wikipedia: "Chayote" },
  TERONG: { nameEn: "Eggplant", wikipedia: "Eggplant" },
  TIMUN: { nameEn: "Cucumber", wikipedia: "Cucumber" },
  TOMAT: { nameEn: "Tomato", wikipedia: "Tomato" },
  TOMAT_CERI: { nameEn: "Cherry tomato", wikipedia: "Cherry tomato" },
  PAPRIKA: { nameEn: "Bell pepper", wikipedia: "Bell pepper" },
  JAGUNG_MANIS: { nameEn: "Sweet corn", wikipedia: "Sweet corn" },
  KENTANG: { nameEn: "Potato", wikipedia: "Potato" },
  SINGKONG: { nameEn: "Cassava", wikipedia: "Cassava" },
  UBI_JALAR: { nameEn: "Sweet potato", wikipedia: "Sweet potato" },

  // ---- Buah --------------------------------------------------------------
  ALPUKAT: { nameEn: "Avocado", wikipedia: "Avocado" },
  APEL: { nameEn: "Apple", wikipedia: "Apple" },
  JERUK_NIPIS: { nameEn: "Key lime", wikipedia: "Key lime" },
  MANGGA: { nameEn: "Mango", wikipedia: "Mango" },
  NANAS: { nameEn: "Pineapple", wikipedia: "Pineapple" },
  PEPAYA: { nameEn: "Papaya", wikipedia: "Papaya" },
  PISANG: { nameEn: "Banana", wikipedia: "Banana" },
  SEMANGKA: { nameEn: "Watermelon", wikipedia: "Watermelon" },

  // ---- Protein hewani ----------------------------------------------------
  // Three cuts, one article: "Chicken as food" leads with a roast bird, which
  // is right for exactly one of them.
  AYAM_UTUH: { nameEn: "Whole chicken", wikipedia: "Chicken as food" },
  DADA_AYAM: {
    nameEn: "Chicken breast",
    wikipedia: "Chicken as food",
    commonsFile: "File:Kycklingfilé.jpg",
  },
  PAHA_AYAM: {
    nameEn: "Chicken thigh",
    wikipedia: "Chicken as food",
    commonsFile: "File:Raw chicken thighs.jpg",
  },
  DAGING_SAPI: { nameEn: "Beef", wikipedia: "Beef" },
  DAGING_SAPI_GILING: { nameEn: "Ground beef", wikipedia: "Ground beef" },
  IKAN_KEMBUNG: { nameEn: "Indian mackerel", wikipedia: "Rastrelliger kanagurta" },
  IKAN_TONGKOL: { nameEn: "Kawakawa tuna", wikipedia: "Euthynnus affinis" },
  UDANG: { nameEn: "Shrimp", wikipedia: "Shrimp" },

  // ---- Protein nabati ----------------------------------------------------
  TAHU: { nameEn: "Tofu", wikipedia: "Tofu" },
  TEMPE: { nameEn: "Tempeh", wikipedia: "Tempeh" },
  KACANG_TANAH: { nameEn: "Peanut", wikipedia: "Peanut" },

  // ---- Produk susu & telur -----------------------------------------------
  TELUR_AYAM: { nameEn: "Chicken egg", wikipedia: "Egg as food" },
  SUSU_SAPI: { nameEn: "Cow's milk", wikipedia: "Milk" },
  KEJU_CHEDDAR: { nameEn: "Cheddar cheese", wikipedia: "Cheddar cheese" },
  MENTEGA: { nameEn: "Butter", wikipedia: "Butter" },
  MARGARIN: { nameEn: "Margarine", wikipedia: "Margarine" },
  // Filed under dairy, made of coconut — see DIET_CLASS.
  SANTAN: { nameEn: "Coconut milk", wikipedia: "Coconut milk" },

  // ---- Bumbu & rempah ----------------------------------------------------
  BAWANG_MERAH: { nameEn: "Shallot", wikipedia: "Shallot" },
  BAWANG_PUTIH: { nameEn: "Garlic", wikipedia: "Garlic" },
  BAWANG_BOMBAY: { nameEn: "Onion", wikipedia: "Onion" },
  JAHE: { nameEn: "Ginger", wikipedia: "Ginger" },
  JAHE_BUBUK: {
    nameEn: "Ground ginger",
    wikipedia: "Ginger",
    commonsFile: "File:Ginger powder 2.jpg",
  },
  KUNYIT: { nameEn: "Turmeric", wikipedia: "Turmeric" },
  LENGKUAS: { nameEn: "Galangal", wikipedia: "Alpinia galanga" },
  SERAI: { nameEn: "Lemongrass", wikipedia: "Cymbopogon" },
  DAUN_JERUK: { nameEn: "Kaffir lime leaves", wikipedia: "Kaffir lime" },
  DAUN_SALAM: { nameEn: "Indonesian bay leaf", wikipedia: "Syzygium polyanthum" },
  DAUN_KETUMBAR: { nameEn: "Cilantro", wikipedia: "Coriander" },
  KETUMBAR_BUBUK: {
    nameEn: "Ground coriander",
    wikipedia: "Coriander",
    commonsFile: "File:Coriander Powder.jpg",
  },
  KEMANGI: { nameEn: "Lemon basil", wikipedia: "Lemon basil" },
  KEMIRI: { nameEn: "Candlenut", wikipedia: "Candlenut" },
  MERICA: { nameEn: "Black pepper", wikipedia: "Black pepper" },
  ASAM_JAWA: { nameEn: "Tamarind", wikipedia: "Tamarind" },
  GARAM: { nameEn: "Salt", wikipedia: "Salt" },
  GULA_PASIR: { nameEn: "Granulated sugar", wikipedia: "White sugar" },
  GULA_MERAH: { nameEn: "Palm sugar", wikipedia: "Palm sugar" },
  KECAP_MANIS: { nameEn: "Sweet soy sauce", wikipedia: "Kecap manis" },
  KECAP_ASIN: { nameEn: "Soy sauce", wikipedia: "Soy sauce" },
  SAUS_TIRAM: { nameEn: "Oyster sauce", wikipedia: "Oyster sauce" },
  SAUS_SAMBAL: { nameEn: "Chili sauce", wikipedia: "Sambal" },
  SAUS_TOMAT: { nameEn: "Tomato sauce", wikipedia: "Tomato sauce" },

  // ---- Bahan pokok -------------------------------------------------------
  BERAS: { nameEn: "Rice", wikipedia: "Rice" },
  BIHUN: { nameEn: "Rice vermicelli", wikipedia: "Rice vermicelli" },
  MIE_TELUR: { nameEn: "Egg noodles", wikipedia: "Egg noodle" },
  // "Wheat flour" is one of the few articles with no lead image at all, so the
  // override is the only source here rather than a correction of a wrong one.
  TEPUNG_TERIGU: {
    nameEn: "Wheat flour",
    wikipedia: "Wheat flour",
    commonsFile: "File:Wheat-flour.jpg",
  },
  MINYAK_GORENG: { nameEn: "Cooking oil", wikipedia: "Cooking oil" },
  MINYAK_KELAPA: { nameEn: "Coconut oil", wikipedia: "Coconut oil" },
  MINYAK_WIJEN: { nameEn: "Sesame oil", wikipedia: "Sesame oil" },
};

export type CatalogEntry = {
  /** Canonical Indonesian name. Drives the generated ID, so keep it stable. */
  name: string;
  /** Lowercase Indonesian variants, for matching free-text recipe lines. */
  aliases: string[];
  category: Category;
  fdcId: number | null;
  foodkeeperId: number | null;
  note?: string;
};

export const CATALOG: CatalogEntry[] = [
  // ---- Sayuran -----------------------------------------------------------
  {
    name: "Kubis",
    aliases: ["kol", "kubis putih", "kobis", "kol putih"],
    category: "SAYURAN",
    fdcId: 169975, // Cabbage, raw
    foodkeeperId: 278, // Cabbage
  },
  {
    name: "Wortel",
    aliases: ["wortel", "wortel baby"],
    category: "SAYURAN",
    fdcId: 170393, // Carrots, raw
    foodkeeperId: 279, // Carrots, parsnips
  },
  {
    name: "Cabai keriting",
    aliases: ["cabe keriting", "cabai merah keriting", "cabe merah keriting", "lombok keriting"],
    category: "SAYURAN",
    fdcId: 170106, // Peppers, hot chili, red, raw
    foodkeeperId: 548, // Hot peppers
  },
  {
    name: "Cabai rawit",
    aliases: ["cabe rawit", "rawit", "cabai rawit merah", "cabe setan"],
    category: "SAYURAN",
    fdcId: 170497, // Peppers, hot chili, green, raw
    foodkeeperId: 548,
  },
  {
    name: "Cabai merah besar",
    aliases: ["cabe merah besar", "cabai merah", "cabe merah"],
    category: "SAYURAN",
    fdcId: 170106,
    foodkeeperId: 548,
  },
  {
    name: "Sawi hijau",
    aliases: ["sawi", "caisim", "caisin", "sawi bakso", "sawi ijo"],
    category: "SAYURAN",
    fdcId: 169256, // Mustard greens, raw
    foodkeeperId: 287, // Greens
  },
  {
    name: "Sawi putih",
    aliases: ["sawi putih", "napa", "petsai"],
    category: "SAYURAN",
    fdcId: 169979, // Cabbage, chinese (pe-tsai), raw
    foodkeeperId: 278,
  },
  {
    name: "Pakcoy",
    aliases: ["pakcoy", "pokcoy", "bok choy", "pak choi", "sawi sendok"],
    category: "SAYURAN",
    fdcId: 170390, // Cabbage, chinese (pak-choi), raw
    foodkeeperId: 275, // Bok choy
  },
  {
    name: "Selada",
    aliases: ["selada", "lettuce", "selada keriting", "daun selada"],
    category: "SAYURAN",
    fdcId: 169248, // Lettuce, iceberg (includes crisphead types), raw
    foodkeeperId: 290, // Lettuce [iceberg, romaine]
  },
  {
    name: "Daun bawang",
    aliases: ["daun bawang", "loncang", "bawang daun", "daun prei"],
    category: "SAYURAN",
    fdcId: 170005, // Onions, spring or scallions (includes tops and bulb), raw
    foodkeeperId: 295, // Onions [spring or green]
  },
  {
    name: "Bayam",
    aliases: ["bayam", "bayam hijau"],
    category: "SAYURAN",
    fdcId: 168462, // Spinach, raw
    foodkeeperId: 291, // Lettuce [leaf, spinach]
  },
  {
    name: "Kangkung",
    aliases: ["kangkung", "kangkung darat"],
    category: "SAYURAN",
    fdcId: null,
    foodkeeperId: 287,
    note: "SR Legacy tidak memuat kangkung (Ipomoea aquatica); data gizi kosong.",
  },
  {
    name: "Tomat",
    aliases: ["tomat", "tomat merah"],
    category: "SAYURAN",
    fdcId: 170457, // Tomatoes, red, ripe, raw, year round average
    foodkeeperId: 306, // Tomatoes
  },
  {
    name: "Tomat ceri",
    aliases: ["tomat ceri", "tomat cherry"],
    category: "SAYURAN",
    fdcId: 170457,
    foodkeeperId: 600, // Cherry tomatoes
  },
  {
    name: "Timun",
    aliases: ["timun", "mentimun", "ketimun"],
    category: "SAYURAN",
    fdcId: 168409, // Cucumber, with peel, raw
    foodkeeperId: 283, // Cucumbers
  },
  {
    name: "Terong",
    aliases: ["terong", "terung", "terong ungu"],
    category: "SAYURAN",
    fdcId: 169228, // Eggplant, raw
    foodkeeperId: 284, // Eggplant
  },
  {
    name: "Buncis",
    aliases: ["buncis", "kacang buncis"],
    category: "SAYURAN",
    fdcId: 169961, // Beans, snap, green, raw
    foodkeeperId: 273, // Beans and peas
  },
  {
    name: "Brokoli",
    aliases: ["brokoli"],
    category: "SAYURAN",
    fdcId: 170379, // Broccoli, raw
    foodkeeperId: 276, // Broccoli and broccoli raab (rapini)
  },
  {
    name: "Kembang kol",
    aliases: ["kembang kol", "bunga kol", "blumkol", "kubis bunga"],
    category: "SAYURAN",
    fdcId: 169986, // Cauliflower, raw
    foodkeeperId: 280, // Cauliflower
  },
  {
    name: "Jagung manis",
    aliases: ["jagung", "jagung manis", "jagung pipil"],
    category: "SAYURAN",
    fdcId: 169998, // Corn, sweet, yellow, raw
    foodkeeperId: 282, // Corn on the cob
  },
  {
    name: "Jamur tiram",
    aliases: ["jamur", "jamur tiram", "jamur kancing", "jamur champignon"],
    category: "SAYURAN",
    fdcId: 169251, // Mushrooms, white, raw
    foodkeeperId: 292, // Mushrooms
  },
  {
    name: "Tauge",
    aliases: ["tauge", "toge", "taoge", "kecambah"],
    category: "SAYURAN",
    fdcId: 169957, // Mung beans, mature seeds, sprouted, raw
    foodkeeperId: 549, // Bean sprouts
  },
  {
    name: "Rebung",
    aliases: ["rebung", "tunas bambu"],
    category: "SAYURAN",
    fdcId: 169210, // Bamboo shoots, raw
    foodkeeperId: 272, // Bamboo shoots
  },
  {
    name: "Labu siam",
    aliases: ["labu siam", "labu jipang", "manisa"],
    category: "SAYURAN",
    fdcId: 170402, // Chayote, fruit, raw
    foodkeeperId: 302, // Squash [summer and zucchini]
  },
  {
    name: "Kentang",
    aliases: ["kentang"],
    category: "SAYURAN",
    fdcId: 170032, // Potatoes, raw, skin
    foodkeeperId: 297, // Potatoes
  },
  {
    name: "Ubi jalar",
    aliases: ["ubi", "ubi jalar", "ubi manis", "telo"],
    category: "SAYURAN",
    fdcId: 168482, // Sweet potato, raw, unprepared
    foodkeeperId: 422, // Yams/sweet potatoes
  },
  {
    name: "Singkong",
    aliases: ["singkong", "ubi kayu", "ketela pohon", "kaspe"],
    category: "SAYURAN",
    fdcId: 169985, // Cassava, raw
    foodkeeperId: 308, // Yuca/cassava
  },
  {
    name: "Paprika",
    aliases: ["paprika", "paprika merah", "paprika hijau"],
    category: "SAYURAN",
    fdcId: 170108, // Peppers, sweet, red, raw
    foodkeeperId: 296, // Peppers
  },

  // ---- Bumbu & rempah ----------------------------------------------------
  {
    name: "Bawang merah",
    aliases: ["bawang merah", "brambang"],
    category: "BUMBU_REMPAH",
    fdcId: 170000, // Onions, raw
    foodkeeperId: 294, // Onions [yellow, white, red, etc.]
  },
  {
    name: "Bawang putih",
    aliases: ["bawang putih"],
    category: "BUMBU_REMPAH",
    fdcId: 169230, // Garlic, raw
    foodkeeperId: 285, // Garlic
  },
  {
    name: "Bawang bombay",
    aliases: ["bawang bombay", "bombay"],
    category: "BUMBU_REMPAH",
    fdcId: 170000,
    foodkeeperId: 294,
  },
  {
    name: "Jahe",
    aliases: ["jahe"],
    category: "BUMBU_REMPAH",
    fdcId: 169231, // Ginger root, raw
    foodkeeperId: 286, // Ginger root
  },
  {
    name: "Kunyit",
    aliases: ["kunyit", "kunir"],
    category: "BUMBU_REMPAH",
    fdcId: 172231, // Spices, turmeric, ground
    foodkeeperId: 237, // Spice/spices [whole]
    note: "Gizi memakai kunyit bubuk; FoodKeeper memakai rempah utuh.",
  },
  {
    name: "Lengkuas",
    aliases: ["lengkuas", "laos"],
    category: "BUMBU_REMPAH",
    fdcId: null,
    foodkeeperId: 286,
    note: "SR Legacy tidak memuat lengkuas; penyimpanan mengikuti rimpang jahe.",
  },
  {
    name: "Serai",
    aliases: ["serai", "sereh", "batang serai"],
    category: "BUMBU_REMPAH",
    fdcId: null,
    foodkeeperId: 505, // Lemongrass
    note: "SR Legacy tidak memuat serai.",
  },
  {
    name: "Daun jeruk",
    aliases: ["daun jeruk", "daun jeruk purut"],
    category: "BUMBU_REMPAH",
    fdcId: null,
    foodkeeperId: 288, // Herbs
    note: "SR Legacy tidak memuat daun jeruk purut.",
  },
  {
    name: "Daun salam",
    aliases: ["daun salam"],
    category: "BUMBU_REMPAH",
    fdcId: null,
    foodkeeperId: 288,
    note: "SR Legacy tidak memuat daun salam (Syzygium polyanthum).",
  },
  {
    name: "Kemiri",
    aliases: ["kemiri"],
    category: "BUMBU_REMPAH",
    fdcId: null,
    foodkeeperId: 386, // Nuts [jars or cans]
    note: "SR Legacy tidak memuat kemiri.",
  },
  {
    name: "Kemangi",
    aliases: ["kemangi", "daun kemangi"],
    category: "BUMBU_REMPAH",
    fdcId: 172232, // Basil, fresh
    foodkeeperId: 509, // Basil [fresh]
    note: "Kemangi (Ocimum × africanum) didekati dengan basil segar; aroma berbeda, gizi mirip.",
  },
  {
    name: "Daun ketumbar",
    aliases: ["daun ketumbar", "ketumbar daun", "cilantro"],
    category: "BUMBU_REMPAH",
    fdcId: 169997, // Coriander (cilantro) leaves, raw
    foodkeeperId: 506, // Cilantro
  },
  {
    name: "Ketumbar bubuk",
    aliases: ["ketumbar", "ketumbar bubuk", "ketumbar butir"],
    category: "BUMBU_REMPAH",
    fdcId: 170922, // Spices, coriander seed
    foodkeeperId: 238, // Spice/spices [ground]
  },
  {
    name: "Merica",
    aliases: ["merica", "lada", "lada hitam", "merica bubuk", "lada putih"],
    category: "BUMBU_REMPAH",
    fdcId: 170931, // Spices, pepper, black
    foodkeeperId: 469, // Black pepper [ground]
  },
  {
    name: "Jahe bubuk",
    aliases: ["jahe bubuk"],
    category: "BUMBU_REMPAH",
    fdcId: 170926, // Spices, ginger, ground
    foodkeeperId: 238,
  },
  {
    name: "Garam",
    aliases: ["garam", "garam dapur", "garam halus"],
    category: "BUMBU_REMPAH",
    fdcId: 173468, // Salt, table
    foodkeeperId: 468, // Salt [table, plain, or iodized]
  },
  {
    name: "Gula pasir",
    aliases: ["gula", "gula pasir", "gula putih"],
    category: "BUMBU_REMPAH",
    fdcId: 169655, // Sugars, granulated
    foodkeeperId: 240, // Sugar [granulated]
  },
  {
    name: "Gula merah",
    aliases: ["gula merah", "gula jawa", "gula aren", "gula palem"],
    category: "BUMBU_REMPAH",
    fdcId: null,
    foodkeeperId: 239, // Sugar [brown]
    note: "Gula aren/kelapa tidak ada di SR Legacy; penyimpanan didekati gula merah AS.",
  },
  {
    name: "Asam jawa",
    aliases: ["asam jawa", "asem jawa", "asam kandis"],
    category: "BUMBU_REMPAH",
    fdcId: 167763, // Tamarinds, raw
    foodkeeperId: 231, // Tamarind paste
    note: "Gizi memakai asam segar; penyimpanan memakai pasta asam kemasan.",
  },
  {
    name: "Kecap manis",
    aliases: ["kecap manis", "kecap"],
    category: "BUMBU_REMPAH",
    fdcId: null,
    foodkeeperId: 360, // Soy sauce or teriyaki sauce
    note: "Kecap manis Indonesia jauh lebih manis daripada shoyu; gizi tidak dipetakan.",
  },
  {
    name: "Kecap asin",
    aliases: ["kecap asin", "soy sauce", "shoyu"],
    category: "BUMBU_REMPAH",
    fdcId: 174277, // Soy sauce made from soy and wheat (shoyu)
    foodkeeperId: 360,
  },
  {
    name: "Saus tiram",
    aliases: ["saus tiram", "saos tiram"],
    category: "BUMBU_REMPAH",
    fdcId: 174529, // Sauce, oyster, ready-to-serve
    foodkeeperId: 434, // Oyster sauce
  },
  {
    name: "Saus sambal",
    aliases: ["saus sambal", "saos sambal", "sambal botol"],
    category: "BUMBU_REMPAH",
    fdcId: 171595, // Sauce, tomato chili sauce, bottled, with salt
    foodkeeperId: 559, // Hot sauce
    note: "Didekati dengan saus cabai-tomat botolan AS; sambal ulek segar jauh berbeda.",
  },
  {
    name: "Saus tomat",
    aliases: ["saus tomat", "saos tomat"],
    category: "BUMBU_REMPAH",
    fdcId: 168556, // Catsup
    foodkeeperId: 348, // Ketchup, cocktail, or chili sauce
  },
  {
    name: "Minyak goreng",
    aliases: ["minyak goreng", "minyak sayur", "minyak"],
    category: "BAHAN_POKOK",
    fdcId: 171411, // Oil, soybean, salad or cooking
    foodkeeperId: 227, // Oils [olive or vegetable]
  },
  {
    name: "Minyak kelapa",
    aliases: ["minyak kelapa", "vco"],
    category: "BAHAN_POKOK",
    fdcId: 171412, // Oil, coconut
    foodkeeperId: 454, // Coconut oil
  },
  {
    name: "Minyak wijen",
    aliases: ["minyak wijen"],
    category: "BAHAN_POKOK",
    fdcId: 171016, // Oil, sesame, salad or cooking
    foodkeeperId: 612, // Sesame oil
  },

  // ---- Protein hewani ----------------------------------------------------
  {
    name: "Dada ayam",
    aliases: ["dada ayam", "fillet ayam", "ayam fillet"],
    category: "PROTEIN_HEWANI",
    fdcId: 171077, // Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw
    foodkeeperId: 117, // Chicken parts [breast halves, boneless]
  },
  {
    name: "Paha ayam",
    aliases: ["paha ayam", "ayam paha", "drumstick"],
    category: "PROTEIN_HEWANI",
    fdcId: 172385, // Chicken, broilers or fryers, thigh, meat and skin, raw
    foodkeeperId: 118, // Chicken parts [legs or thighs]
  },
  {
    name: "Ayam utuh",
    aliases: ["ayam", "ayam utuh", "ayam kampung", "daging ayam"],
    category: "PROTEIN_HEWANI",
    fdcId: 171077,
    foodkeeperId: 113, // Chicken [whole]
    note: "Gizi memakai dada ayam tanpa kulit sebagai perkiraan.",
  },
  {
    name: "Daging sapi giling",
    aliases: ["daging sapi giling", "sapi giling", "daging giling"],
    category: "PROTEIN_HEWANI",
    fdcId: 171796, // Beef, ground, 85% lean meat / 15% fat, raw
    foodkeeperId: 43, // Beef [ground]
  },
  {
    name: "Daging sapi",
    aliases: ["daging sapi", "sapi", "has dalam", "sirloin"],
    category: "PROTEIN_HEWANI",
    fdcId: 171743, // Beef, round, top round steak, boneless, trimmed to 0" fat, all grades, raw
    foodkeeperId: 40, // Beef [steaks]
  },
  {
    name: "Telur ayam",
    aliases: ["telur", "telor", "telur ayam", "telur ceplok"],
    category: "PRODUK_SUSU",
    fdcId: 171287, // Egg, whole, raw, fresh
    foodkeeperId: 21, // Eggs [in shell]
  },
  {
    name: "Udang",
    aliases: ["udang", "udang kupas"],
    category: "PROTEIN_HEWANI",
    fdcId: 174210, // Crustaceans, shrimp, mixed species, raw
    foodkeeperId: 151, // Shrimp, crayfish
  },
  {
    name: "Ikan tongkol",
    aliases: ["tongkol", "ikan tongkol", "cakalang", "ikan cakalang"],
    category: "PROTEIN_HEWANI",
    fdcId: 175156, // Fish, tuna, fresh, skipjack, raw
    foodkeeperId: 146, // Fatty fish
  },
  {
    name: "Ikan kembung",
    aliases: ["kembung", "ikan kembung"],
    category: "PROTEIN_HEWANI",
    fdcId: 173672, // Fish, mackerel, Pacific and jack, mixed species, raw
    foodkeeperId: 146,
  },

  // ---- Protein nabati ----------------------------------------------------
  {
    name: "Tahu",
    aliases: ["tahu", "tahu putih", "tahu kuning"],
    category: "PROTEIN_NABATI",
    fdcId: 172476, // Tofu, raw, regular, prepared with calcium sulfate
    foodkeeperId: 168, // Tofu
  },
  {
    name: "Tempe",
    aliases: ["tempe", "tempe kedelai"],
    category: "PROTEIN_NABATI",
    fdcId: 174272, // Tempeh
    foodkeeperId: 328, // Tempeh (FoodKeeper: Food Purchased Frozen)
    note: "FoodKeeper hanya punya tempe beku; tempe segar pasar biasanya 2-3 hari di kulkas.",
  },
  {
    name: "Kacang tanah",
    aliases: ["kacang tanah", "kacang"],
    category: "PROTEIN_NABATI",
    fdcId: 172430, // Peanuts, all types, raw
    foodkeeperId: 442, // Peanuts [no shell]
  },

  // ---- Produk susu -------------------------------------------------------
  {
    name: "Susu sapi",
    aliases: ["susu", "susu sapi", "susu cair", "susu full cream"],
    category: "PRODUK_SUSU",
    fdcId: 171265, // Milk, whole, 3.25% milkfat, with added vitamin D
    foodkeeperId: 27, // Milk [plain or flavored]
  },
  {
    name: "Santan",
    aliases: ["santan", "santan kental", "santan kelapa"],
    category: "PRODUK_SUSU",
    fdcId: 170173, // Nuts, coconut milk, canned
    foodkeeperId: 602, // Coconut milk [canned]
  },
  {
    name: "Keju cheddar",
    aliases: ["keju", "keju cheddar", "keju parut"],
    category: "PRODUK_SUSU",
    fdcId: 173414, // Cheese, cheddar
    foodkeeperId: 3, // Cheese [hard such as cheddar, swiss, block parmesan]
  },
  {
    name: "Mentega",
    aliases: ["mentega", "butter"],
    category: "PRODUK_SUSU",
    fdcId: 173410, // Butter, salted
    foodkeeperId: 1, // Butter
  },
  {
    name: "Margarin",
    aliases: ["margarin", "blueband"],
    category: "PRODUK_SUSU",
    fdcId: 171435, // Margarine, regular, 80% fat, composite, stick, with salt, with added vitamin D
    foodkeeperId: 26, // Margarine
  },

  // ---- Bahan pokok -------------------------------------------------------
  {
    name: "Beras",
    aliases: ["beras", "nasi", "nasi putih"],
    category: "BAHAN_POKOK",
    fdcId: 169756, // Rice, white, long-grain, regular, raw, unenriched
    foodkeeperId: 338, // Rice [white or wild]
  },
  {
    name: "Mie telur",
    aliases: ["mie", "mi", "mie telur", "mie kering"],
    category: "BAHAN_POKOK",
    fdcId: 169731, // Noodles, egg, dry, enriched
    foodkeeperId: 336, // Dry egg noodles
  },
  {
    name: "Tepung terigu",
    aliases: ["tepung terigu", "terigu", "tepung"],
    category: "BAHAN_POKOK",
    fdcId: 168894, // Wheat flour, white, all-purpose, enriched, bleached
    foodkeeperId: 222, // Flour [white]
  },
  {
    name: "Bihun",
    aliases: ["bihun", "soun", "misoa"],
    category: "BAHAN_POKOK",
    fdcId: null,
    foodkeeperId: 335, // Pasta [dry, without eggs]
    note: "SR Legacy hanya memuat bihun sebagai bumbu instan campuran, bukan bihun kering polos.",
  },

  // ---- Buah --------------------------------------------------------------
  {
    name: "Pisang",
    aliases: ["pisang"],
    category: "BUAH",
    fdcId: 173944, // Bananas, raw
    foodkeeperId: 251, // Bananas
  },
  {
    name: "Alpukat",
    aliases: ["alpukat", "avokad", "apukat"],
    category: "BUAH",
    fdcId: 171705, // Avocados, raw, all commercial varieties
    foodkeeperId: 250, // Avocados
  },
  {
    name: "Mangga",
    aliases: ["mangga"],
    category: "BUAH",
    fdcId: 169910, // Mangos, raw
    foodkeeperId: 265, // Papaya, mango, feijoa, passionfruit, casaba melon
  },
  {
    name: "Pepaya",
    aliases: ["pepaya", "papaya", "kates"],
    category: "BUAH",
    fdcId: 169926, // Papayas, raw
    foodkeeperId: 265,
  },
  {
    name: "Jeruk nipis",
    aliases: ["jeruk nipis", "jeruk limau", "air jeruk nipis"],
    category: "BUAH",
    fdcId: 168156, // Lime juice, raw
    foodkeeperId: 256, // Citrus fruit
  },
  {
    name: "Nanas",
    aliases: ["nanas", "nenas"],
    category: "BUAH",
    fdcId: 169124, // Pineapple, raw, all varieties
    foodkeeperId: 267, // Pineapple
  },
  {
    name: "Apel",
    aliases: ["apel"],
    category: "BUAH",
    fdcId: 171688, // Apples, raw, with skin
    foodkeeperId: 248, // Apples
  },
  {
    name: "Semangka",
    aliases: ["semangka"],
    category: "BUAH",
    fdcId: 167765, // Watermelon, raw
    foodkeeperId: 495, // Watermelon
  },
];
