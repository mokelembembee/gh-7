"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Package, Receipt, Store } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { NAV_BACK } from "@/components/route-swap";
import { SalesPanel } from "./sales-panel";
import { ShopForm } from "./shop-form";
import { StockPanel } from "./stock-panel";
import { useSales } from "./use-sales";
import { useVendor } from "./use-vendor";

type Tab = "sales" | "stock" | "shop";

export function VendorApp() {
  const router = useRouter();
  const { profile, role, canOpenShop, listings, catalog, loading, error, reload, setError } =
    useVendor();
  // "sales" first, and the default, because it is the only tab where someone is
  // waiting on this vendor. Stock is what they maintain; this is what
  // maintaining it was for.
  const [tab, setTab] = useState<Tab>("sales");
  // Its own clock, not useVendor's: the shop and its stock change when THIS
  // vendor touches them, a sale changes when a stranger buys something. Gated on
  // having a shop — there is nothing to sell from without one.
  const sales = useSales(Boolean(profile));

  if (loading) {
    return <p className="grid flex-1 place-items-center text-sm text-muted-foreground">Loading…</p>;
  }

  // Not signed in at all — the API says 401 and there is nothing to show.
  if (error && !role) {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{error}</p>
          <button
            className="text-sm font-medium underline underline-offset-4"
            onClick={() => router.replace("/login?next=/vendor", { transitionTypes: NAV_BACK })}
          >
            Sign in
          </button>
        </div>
      </div>
    );
  }

  // This server restricts selling to tenant accounts, and this one isn't. Note
  // the condition is the SERVER's answer, not `role === "client"` — by default
  // anyone signed in may sell, and a client-side role check would wrongly show
  // this wall to every cook on a default install.
  //
  // Roles are fixed at signup (user.role is FOR update NONE), so there is nothing
  // to offer but a new account — no "upgrade" button that cannot work.
  if (!canOpenShop && !profile) {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <div className="max-w-xs space-y-2">
          <Store className="mx-auto size-8 text-muted-foreground" />
          <h1 className="text-base font-semibold">This is the seller side</h1>
          <p className="text-sm text-muted-foreground">
            This server only lets seller accounts open a shop, and yours is a cook&apos;s account.
          </p>
          <button
            className="text-sm font-medium underline underline-offset-4"
            onClick={() => router.replace("/chat", { transitionTypes: NAV_BACK })}
          >
            Back to cooking
          </button>
        </div>
      </div>
    );
  }

  // A tenant with no shop yet: the form IS the screen. No shell, because a scene
  // greeting you by a shop name you have not chosen yet, over tabs whose stock
  // and sales both need a shop that does not exist, is three lies at once.
  if (!profile) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ShopForm profile={null} onSaved={reload} />
      </div>
    );
  }

  const trouble = error ?? (tab === "sales" ? sales.error : null);
  const lines = `${listings.length} ${listings.length === 1 ? "line" : "lines"}`;

  return (
    <AppShell
      // The shop's name is this app's name, the way "MasAsk" is the chat's: it
      // is the one thing true on every tab here.
      title={profile.name}
      value={tab}
      onValueChange={(next) => {
        setError(null);
        setTab(next as Tab);
      }}
      banner={
        trouble ? (
          // A card rather than the full-bleed strip this used to be: the bar it
          // hangs under is transparent over a photograph until you scroll, and a
          // `bg-destructive/5` wash over a sky is not a warning, it is a tint.
          // Opaque enough to read against either.
          <p
            role="alert"
            className="rounded-lg border border-destructive/20 bg-background/95 px-3 py-2 text-xs text-destructive shadow-sm supports-[backdrop-filter]:bg-background/80 supports-[backdrop-filter]:backdrop-blur-md"
          >
            {trouble}
          </p>
        ) : null
      }
      tabs={[
        {
          value: "sales",
          label: "Orders",
          icon: Receipt,
          scene: {
            image: "/bg-1.png",
            title: "Anyone waiting on you?",
            caption: "Orders from the market land here.",
          },
          body: (
            <SalesPanel sales={sales.sales} loading={sales.loading} onStatus={sales.setStatus} />
          ),
        },
        {
          value: "stock",
          label: "Stock",
          icon: Package,
          // Where the shop's region and its line count went when the old header
          // lost its subtitle. This is the tab they describe.
          scene: {
            image: "/bg-1.png",
            title: "What's on the shelf?",
            caption: `${profile.region} · ${lines}`,
          },
          body: (
            <StockPanel
              profile={profile}
              listings={listings}
              catalog={catalog}
              onChanged={reload}
              onError={setError}
            />
          ),
        },
        {
          value: "shop",
          label: "Shop",
          icon: Store,
          scene: {
            image: "/bg-1.png",
            title: "Your shop.",
            caption: "Where you are, and how produce gets to a buyer.",
          },
          body: <ShopForm profile={profile} onSaved={reload} />,
        },
      ]}
    />
  );
}
