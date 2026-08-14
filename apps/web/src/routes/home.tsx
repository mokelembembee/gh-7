import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  Bot,
  LockKeyhole,
  Refrigerator,
  Search,
  ShoppingBasket,
  Sparkles,
  Store,
  Users,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const features = [
  {
    number: "1.0",
    title: "Pool what you already have",
    text: "Create a cooking group, invite friends, and collect everyone's fridge ingredients in one shared session.",
    icon: Refrigerator,
  },
  {
    number: "1.1",
    title: "Cook a mystery dish",
    text: "Mystereat reveals the shopping list first and keeps the dish name hidden until the group finishes cooking.",
    icon: LockKeyhole,
  },
  {
    number: "1.2",
    title: "Match by ingredient fit",
    text: "Recipe matching favors dishes that make the best use of what the room already has, then guides the group forward.",
    icon: Search,
  },
  {
    number: "1.3",
    title: "Restock from nearby sellers",
    text: "The market connects missing ingredients to vendor stock, so the cooking flow can move from guess to table.",
    icon: ShoppingBasket,
  },
];

const ingredients = [
  { name: "Cabbage", src: "/ingredients/KUBIS.jpg" },
  { name: "Carrot", src: "/ingredients/WORTEL.jpg" },
  { name: "Egg", src: "/ingredients/TELUR_AYAM.jpg" },
  { name: "Pakcoy", src: "/ingredients/PAKCOY.jpg" },
  { name: "Garlic", src: "/ingredients/BAWANG_PUTIH.jpg" },
];

export function HomePage() {
  return (
    <main className="h-full overflow-y-auto bg-[#fbfbfa] text-zinc-950">
      <section className="relative h-screen w-full overflow-hidden bg-gradient-to-b from-blue-500 via-sky-300 to-sky-50">
        <img
          src="/images/background.png"
          alt=""
          width={1920}
          height={1080}
          className="absolute -bottom-8 h-2/3 w-full select-none object-cover mask-t-from-70%"
        />

        <header className="flex justify-between px-16 py-10 max-md:px-5 max-md:py-5">
          <span className="font-heading text-xl font-medium text-white">Mystereat</span>
        </header>

        <div className="relative mx-auto max-w-7xl p-16 max-md:px-5 max-md:py-14">
          <h1 className="text-center font-heading text-6xl text-gray-100/80 max-md:text-5xl">
            Turn your fridge into
            <br />
            <strong className="font-medium text-white">treasury.</strong>
          </h1>
        </div>
      </section>

      <section id="features" className="border-b border-zinc-200 bg-white">
        <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 md:px-8 lg:grid-cols-[280px_1fr] lg:py-20">
          <FeatureIndex />
          <div className="space-y-20">
            <FeaturePanel
              id="mystery"
              eyebrow="1.0"
              title="A shared fridge becomes the prompt."
              body="Everyone contributes what they already have, then Mystereat builds the room around that inventory. It is a group decision without turning dinner into a spreadsheet."
              visual={<FridgeVisual />}
            />
            <FeaturePanel
              eyebrow="1.1"
              title="The dish stays secret until the table is ready."
              body="The group sees what to buy and what step they are in, not the final answer. Guessing is part of the game, and the reveal becomes the payoff."
              visual={<MysteryVisual />}
              reverse
            />
            <FeaturePanel
              eyebrow="1.2"
              title="Matching optimizes for what the group can actually cook."
              body="Recipe recommendations are grounded in available ingredients, dietary constraints, skill, tools, and the market signal from nearby stock."
              visual={<MatchVisual />}
            />
            <FeaturePanel
              id="market"
              eyebrow="1.3"
              title="Missing ingredients can move straight into a basket."
              body="Vendor listings turn the cooking suggestion into a practical route: find the shop, choose viable delivery, and keep short-lived produce moving."
              visual={<MarketVisual />}
              reverse
            />
          </div>
        </div>
      </section>

      <section className="bg-zinc-950 text-white">
        <div className="mx-auto grid max-w-7xl gap-8 px-5 py-14 md:px-8 lg:grid-cols-[1fr_auto] lg:items-center">
          <div>
            <p className="mb-3 text-sm font-medium text-amber-300">
              Ready when the fridge looks empty
            </p>
            <h2 className="max-w-3xl font-heading text-4xl leading-tight tracking-tight md:text-6xl">
              Make dinner feel like a game, not a chore.
            </h2>
          </div>
          <Link
            to="/login"
            className={cn(
              buttonVariants({ size: "lg" }),
              "rounded-full bg-white px-6 text-zinc-950 hover:bg-zinc-100",
            )}
          >
            Cook with friends
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </section>
    </main>
  );
}

function FeatureIndex() {
  return (
    <aside className="lg:sticky lg:top-24 lg:self-start">
      <p className="mb-5 text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
        How it works
      </p>
      <ol className="space-y-1">
        {features.map((feature) => (
          <li key={feature.number}>
            <a
              href={`#${feature.number === "1.3" ? "market" : feature.number === "1.1" ? "mystery" : "features"}`}
              className="group flex items-center gap-3 rounded-lg px-1 py-2 text-sm"
            >
              <span className="w-10 font-mono text-zinc-400 group-hover:text-zinc-950">
                {feature.number}
              </span>
              <span className="font-medium text-zinc-500 group-hover:text-zinc-950">
                {feature.title}
              </span>
              <ArrowRight
                className="ml-auto size-3.5 text-zinc-300 transition group-hover:translate-x-0.5 group-hover:text-zinc-950"
                aria-hidden
              />
            </a>
          </li>
        ))}
      </ol>
    </aside>
  );
}

function FeaturePanel({
  id,
  eyebrow,
  title,
  body,
  visual,
  reverse = false,
}: {
  id?: string;
  eyebrow: string;
  title: string;
  body: string;
  visual: React.ReactNode;
  reverse?: boolean;
}) {
  return (
    <article
      id={id}
      className={cn(
        "grid gap-8 lg:grid-cols-2 lg:items-center",
        reverse && "lg:[&>*:first-child]:order-2",
      )}
    >
      <div>
        <p className="mb-4 font-mono text-sm text-zinc-400">{eyebrow}</p>
        <h2 className="max-w-xl font-heading text-4xl leading-tight tracking-tight text-zinc-950 md:text-5xl">
          {title}
        </h2>
        <p className="mt-5 max-w-xl text-base leading-7 text-zinc-500">{body}</p>
      </div>
      {visual}
    </article>
  );
}

function FridgeVisual() {
  return (
    <div className="rounded-xl border border-zinc-200 bg-[#f6f6f3] p-4 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">cook-together</p>
          <p className="text-xs text-zinc-500">Shared fridge inputs</p>
        </div>
        <Users className="size-5 text-zinc-400" aria-hidden />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {ingredients.slice(0, 6).map((item) => (
          <div key={item.name} className="rounded-lg border border-zinc-200 bg-white p-2">
            <img
              src={item.src}
              alt=""
              width={220}
              height={160}
              className="aspect-[4/3] w-full rounded-md object-cover"
            />
            <p className="mt-2 truncate text-xs font-medium">{item.name}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function MysteryVisual() {
  return (
    <div className="rounded-xl border border-zinc-200 bg-zinc-950 p-4 text-white shadow-sm">
      <div className="rounded-lg bg-white p-4 text-zinc-950">
        <div className="flex items-center gap-2">
          <div className="grid size-9 place-items-center rounded-full bg-amber-100 text-amber-700">
            <Bot className="size-4" aria-hidden />
          </div>
          <div>
            <p className="text-sm font-semibold">Myster</p>
            <p className="text-xs text-zinc-500">Waiting for ingredients</p>
          </div>
        </div>
        <div className="mt-5 rounded-lg border border-dashed border-zinc-300 bg-zinc-50 p-4">
          <div className="flex items-center gap-3">
            <LockKeyhole className="size-5 text-zinc-400" aria-hidden />
            <div>
              <p className="text-sm font-semibold">Dish name hidden</p>
              <p className="text-xs text-zinc-500">Reveal unlocks after cooking is done.</p>
            </div>
          </div>
        </div>
        <ul className="mt-4 grid gap-2 text-sm">
          {["Buy eggs", "Mark scallions found", "Start cooking"].map((item) => (
            <li key={item} className="rounded-lg bg-zinc-100 px-3 py-2 text-zinc-600">
              {item}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function MatchVisual() {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">Recipe fit</p>
          <p className="text-xs text-zinc-500">Ranked against the room</p>
        </div>
        <Sparkles className="size-5 text-amber-500" aria-hidden />
      </div>
      <div className="space-y-3">
        {[
          ["Best fit", "5 of 8 ingredients", "92%"],
          ["Good backup", "4 of 7 ingredients", "76%"],
          ["Needs market", "3 of 9 ingredients", "61%"],
        ].map(([label, detail, score]) => (
          <div key={label} className="rounded-lg border border-zinc-200 p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">{label}</p>
                <p className="text-xs text-zinc-500">{detail}</p>
              </div>
              <span className="rounded-full bg-zinc-950 px-2 py-1 text-xs font-medium text-white">
                {score}
              </span>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-zinc-100">
              <div className="h-full rounded-full bg-amber-500" style={{ width: score }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function MarketVisual() {
  return (
    <div className="rounded-xl border border-zinc-200 bg-[#f6f6f3] p-4 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">Nearby market</p>
          <p className="text-xs text-zinc-500">Missing items from vendor stock</p>
        </div>
        <Store className="size-5 text-zinc-400" aria-hidden />
      </div>
      <div className="space-y-3">
        {[
          ["Pasar Induk", "Cabbage, carrot, scallions", "from Rp8.000/kg"],
          ["Warung Bu Tini", "Eggs, pakcoy, garlic", "instant delivery"],
          ["Sayur Cepat", "Tomato, tofu, tempe", "pickup available"],
        ].map(([shop, stock, note]) => (
          <div key={shop} className="rounded-lg border border-zinc-200 bg-white p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{shop}</p>
                <p className="truncate text-xs text-zinc-500">{stock}</p>
              </div>
              <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700">
                {note}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
