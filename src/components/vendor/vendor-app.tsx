"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Package, Receipt, Scissors, Store } from "lucide-react";
import { NAV_BACK } from "@/components/route-swap";
import { HarvestPanel } from "./harvest-panel";
import { SalesPanel } from "./sales-panel";
import { ShopForm } from "./shop-form";
import { StockPanel } from "./stock-panel";
import { useDemand } from "./use-demand";
import { useSales } from "./use-sales";
import { useVendor } from "./use-vendor";

type Tab = "harvest" | "sales" | "stock" | "shop";

const TABS: { id: Tab; label: string; icon: typeof Package }[] = [
  // First, and the default below, because it is the only tab that tells this
  // vendor to do something today. Stock is what they maintain; this is what
  // maintaining it was for.
  { id: "harvest", label: "Panen", icon: Scissors },
  // Second: a sale is someone waiting on this vendor to act, where the
  // harvest board is a number that is still growing.
  { id: "sales", label: "Pesanan", icon: Receipt },
  { id: "stock", label: "Stock", icon: Package },
  { id: "shop", label: "Shop", icon: Store },
];

export function VendorApp() {
  const router = useRouter();
  const { profile, role, canOpenShop, listings, catalog, loading, error, reload, setError } =
    useVendor();
  const [tab, setTab] = useState<Tab>("harvest");
  // Polls on its own clock and only while it has a region — a shop that does not
  // exist yet has no drops, and the hooks below must not fire against `null`.
  const demand = useDemand(profile?.region ?? null);
  // Its own clock too, and a slower one — a sale is a discrete event, not a
  // number climbing. Gated on having a shop: there is nothing to sell from.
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

  // A tenant with no shop yet: the form IS the screen. No tabs, because stock
  // and the harvest board both need a region that does not exist yet.
  if (!profile) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ShopForm profile={null} onSaved={reload} />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold tracking-tight">{profile.name}</h1>
          <p className="text-xs text-muted-foreground">
            {profile.region} · {listings.length} {listings.length === 1 ? "line" : "lines"}
          </p>
        </div>
      </header>

      {error ?? (tab === "harvest" ? demand.error : tab === "sales" ? sales.error : null) ? (
        <p
          role="alert"
          className="border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-xs text-destructive"
        >
          {error ?? (tab === "harvest" ? demand.error : sales.error)}
        </p>
      ) : null}

      {tab === "harvest" ? (
        <HarvestPanel
          demand={demand.demand}
          offers={demand.offers}
          offer={demand.offer}
          onSelectOffer={demand.selectOffer}
          loading={demand.loading}
          region={profile.region}
        />
      ) : null}
      {tab === "sales" ? (
        <SalesPanel sales={sales.sales} loading={sales.loading} onStatus={sales.setStatus} />
      ) : null}
      {tab === "stock" ? (
        <StockPanel
          profile={profile}
          listings={listings}
          catalog={catalog}
          onChanged={reload}
          onError={setError}
        />
      ) : null}
      {tab === "shop" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ShopForm profile={profile} onSaved={reload} />
        </div>
      ) : null}

      <nav className="flex shrink-0 border-t border-border">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => {
              setError(null);
              setTab(id);
            }}
            aria-current={tab === id ? "page" : undefined}
            className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] transition-colors ${
              tab === id ? "text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="size-5" strokeWidth={tab === id ? 2.4 : 1.8} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
