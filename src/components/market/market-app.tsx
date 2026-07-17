"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronLeft, MapPin, Receipt, Store, Truck } from "lucide-react";
import { NAV_BACK } from "@/components/route-swap";
import { Button } from "@/components/ui/button";
import { COURIER_BY_ID } from "@/lib/expedition";
import { postJson } from "@/lib/api";
import type { Purchase, Shop, ShopListing } from "@/server/market";
import { DropPanel } from "./drop-panel";
import { useBasket, useMarket } from "./use-market";
import { useDrops } from "./use-drops";

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;
const kg = (value: number) => `${value.toLocaleString("id-ID", { maximumFractionDigits: 2 })} kg`;

const STATUS_LABEL: Record<Purchase["status"], string> = {
  pending: "Menunggu konfirmasi",
  confirmed: "Disiapkan",
  delivered: "Selesai",
};

const STATUS_STYLE: Record<Purchase["status"], string> = {
  pending: "border-amber-300 bg-amber-50 text-amber-700",
  confirmed: "border-sky-300 bg-sky-50 text-sky-700",
  delivered: "border-emerald-300 bg-emerald-50 text-emerald-700",
};

/** The steps a kilo quantity moves in. Produce is not sold to the gram. */
const STEP = 0.25;

function QtyStepper({
  listing,
  qtyKg,
  onBump,
}: {
  listing: ShopListing;
  qtyKg: number;
  /** A DELTA, not a total — see bumpQty. Two taps in one tick must compose. */
  onBump: (delta: number) => void;
}) {
  // Capped at what is actually left, so the obvious path cannot build a basket
  // the server will refuse. Typing past it is still possible and still caught —
  // this is the ramp, not the railing.
  const atCeiling = qtyKg >= listing.remainingKg;
  return (
    <div className="flex shrink-0 items-center gap-1">
      <button
        aria-label={`Kurangi ${listing.name}`}
        disabled={qtyKg <= 0}
        onClick={() => onBump(-STEP)}
        className="size-7 rounded-md border border-border text-sm tabular-nums disabled:opacity-30"
      >
        −
      </button>
      <span className="w-12 text-center text-xs tabular-nums">{qtyKg > 0 ? kg(qtyKg) : "—"}</span>
      <button
        aria-label={`Tambah ${listing.name}`}
        disabled={atCeiling}
        onClick={() => onBump(STEP)}
        className="size-7 rounded-md border border-border text-sm tabular-nums disabled:opacity-30"
      >
        +
      </button>
    </div>
  );
}

function ShopCard({ shop, onOpen }: { shop: Shop; onOpen: () => void }) {
  const cheapest = [...shop.listings].sort((a, b) => a.priceIdrPerKg - b.priceIdrPerKg)[0];
  return (
    <li>
      <button onClick={onOpen} className="w-full rounded-xl border border-border p-3 text-left">
        <p className="truncate text-sm font-medium">{shop.name}</p>
        {shop.address ? (
          <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
            <MapPin className="size-3 shrink-0" />
            {shop.address}
          </p>
        ) : null}
        <p className="mt-1.5 text-xs text-muted-foreground">
          {shop.listings.length} bahan
          {cheapest ? ` · mulai ${rupiah(cheapest.priceIdrPerKg)}/kg` : ""}
        </p>
      </button>
    </li>
  );
}

function ShopDetail({
  shop,
  onBack,
  onBought,
  onError,
}: {
  shop: Shop;
  onBack: () => void;
  onBought: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const { basket, lines, courier, setCourier, bumpQty, clear, verdict } = useBasket(shop);
  const [busy, setBusy] = useState(false);

  const buy = async () => {
    if (busy || !verdict.ok || !courier) return;
    setBusy(true);
    try {
      await postJson("/api/market/purchases", {
        // Minted per attempt, so a double tap is ONE purchase — the server keys
        // the record on it (see purchaseId in src/server/market.ts). Without it,
        // two taps is two bags of cabbage and twice the money.
        key: crypto.randomUUID(),
        vendor: shop.vendor,
        courier,
        box: lines.map((line) => ({ ingredient: line.ingredient, qtyKg: line.qtyKg })),
      });
      clear();
      await onBought();
      onBack();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Gagal membeli.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <button onClick={onBack} aria-label="Kembali" className="rounded-md p-1">
          <ChevronLeft className="size-5" />
        </button>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{shop.name}</p>
          <p className="truncate text-[11px] text-muted-foreground">{shop.address || shop.region}</p>
        </div>
      </div>

      <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {shop.listings.map((listing) => (
          <li key={listing.ingredient} className="flex items-center gap-3 rounded-xl border border-border p-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{listing.name}</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {rupiah(listing.priceIdrPerKg)}/kg · sisa {kg(listing.remainingKg)}
              </p>
              <p className="text-[11px] text-muted-foreground/80">
                {/* Unknown is said, not hidden — an unexplained "ships by
                    anything" on a leafy green is how someone gets a box of
                    slime. Mirrors shelfLifeUnknown in src/lib/expedition.ts. */}
                {listing.shelfLifeDays === null
                  ? "umur simpan tidak diketahui"
                  : `tahan ${listing.shelfLifeDays} hari`}
              </p>
            </div>
            <QtyStepper
              listing={listing}
              qtyKg={basket.get(listing.ingredient) ?? 0}
              onBump={(delta) => bumpQty(listing.ingredient, delta, listing.remainingKg)}
            />
          </li>
        ))}
      </ul>

      {lines.length > 0 ? (
        <div className="shrink-0 space-y-2 border-t border-border p-3">
          <div className="flex flex-wrap gap-1.5">
            {verdict.couriers.available.map((option) => (
              <button
                key={option.id}
                onClick={() => setCourier(option.id)}
                aria-pressed={courier === option.id}
                className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                  courier === option.id
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted-foreground"
                }`}
              >
                {option.name}
              </button>
            ))}
          </div>

          {/* Naming the item that narrowed the list, for the same reason the
              harvest card names the one that set the clock: "only pickup and
              instan" looks like a broken shop until you know the pakcoy did it. */}
          {verdict.couriers.constrainedBy ? (
            <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
              <Truck className="mt-px size-3 shrink-0" />
              Cuma pengiriman cepat — {verdict.couriers.constrainedBy.name.toLowerCase()} tidak
              tahan lama.
            </p>
          ) : null}

          {verdict.problem ? (
            <p className="text-[11px] text-amber-700">{verdict.problem}</p>
          ) : null}

          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold tabular-nums">{rupiah(verdict.total)}</p>
            <Button size="sm" disabled={!verdict.ok || busy} onClick={buy}>
              {busy ? "Membeli…" : `Beli ${lines.length} bahan`}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PurchaseCard({ purchase, onWithdraw }: { purchase: Purchase; onWithdraw: () => void }) {
  return (
    <li className="rounded-xl border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{purchase.vendorName}</p>
          <p className="text-xs text-muted-foreground">
            {COURIER_BY_ID.get(purchase.courier)?.name ?? purchase.courier}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${STATUS_STYLE[purchase.status]}`}
        >
          {STATUS_LABEL[purchase.status]}
        </span>
      </div>
      <ul className="mt-2 space-y-0.5">
        {purchase.lines.map((line) => (
          <li key={line.ingredient} className="flex justify-between gap-2 text-xs text-muted-foreground">
            <span className="truncate">
              {line.name} {kg(line.qtyKg)}
            </span>
            <span className="shrink-0 tabular-nums">{rupiah(line.priceIdr)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2">
        <p className="text-sm font-semibold tabular-nums">{rupiah(purchase.total)}</p>
        {/* Only while pending. A confirmed sale is someone already picking it —
            the schema refuses the delete, and offering the button anyway would
            just be a promise we cannot keep. */}
        {purchase.status === "pending" ? (
          <button onClick={onWithdraw} className="text-xs text-muted-foreground underline underline-offset-4">
            Batalkan
          </button>
        ) : null}
      </div>
    </li>
  );
}

export function MarketApp() {
  const router = useRouter();
  const { region, askedRegion, shops, purchases, loading, error, setError, reload } = useMarket();
  const [openShop, setOpenShop] = useState<string | null>(null);
  const [tab, setTab] = useState<"shops" | "drops" | "purchases">("shops");
  // Its own hook, not useMarket's: a drop is a pooled claim at the region's
  // floor with no shop and no courier; a purchase names a shop. They cannot
  // share a basket, so they do not share a hook. See use-drops.ts.
  const drops = useDrops(region);

  const withdraw = async (id: string) => {
    try {
      await fetch(`/api/market/purchases/${encodeURIComponent(id)}`, { method: "DELETE" });
      await reload();
    } catch {
      setError("Gagal membatalkan.");
    }
  };

  if (loading) {
    return <p className="grid flex-1 place-items-center text-sm text-muted-foreground">Memuat…</p>;
  }

  // No region set. Not an error and not an empty market — we have never asked
  // where they cook, and a market is regional, so showing Jakarta's prices to
  // someone in Bandung would be worse than asking.
  if (askedRegion && !region) {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <div className="max-w-xs space-y-2">
          <Store className="mx-auto size-8 text-muted-foreground" />
          <h1 className="text-base font-semibold">Pilih daerah Anda dulu</h1>
          <p className="text-sm text-muted-foreground">
            Pasar itu lokal — harga dan stoknya beda tiap daerah.
          </p>
          <button
            className="text-sm font-medium underline underline-offset-4"
            onClick={() => router.push("/onboarding")}
          >
            Atur daerah
          </button>
        </div>
      </div>
    );
  }

  const shop = shops.find((row) => row.vendor === openShop) ?? null;
  if (shop) {
    return (
      <ShopDetail
        shop={shop}
        onBack={() => setOpenShop(null)}
        onBought={reload}
        onError={setError}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold tracking-tight">Pasar</h1>
          <p className="text-xs text-muted-foreground">
            {region} · {shops.length} toko
          </p>
        </div>
        <button
          className="shrink-0 text-xs text-muted-foreground underline underline-offset-4"
          onClick={() => router.push("/chat", { transitionTypes: NAV_BACK })}
        >
          Ke dapur
        </button>
      </header>

      {error ?? (tab === "drops" ? drops.error : null) ? (
        <p role="alert" className="border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-xs text-destructive">
          {error ?? drops.error}
        </p>
      ) : null}

      {tab === "drops" ? (
        <DropPanel
          offers={drops.offers}
          menu={drops.menu}
          orders={drops.orders}
          loading={drops.loading}
          region={region ?? ""}
          onChanged={drops.reload}
          onError={setError}
        />
      ) : tab === "shops" ? (
        shops.length === 0 ? (
          <p className="grid flex-1 place-items-center px-6 text-center text-sm text-muted-foreground">
            Belum ada toko yang jual di {region}.
          </p>
        ) : (
          <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
            {shops.map((row) => (
              <ShopCard key={row.vendor} shop={row} onOpen={() => setOpenShop(row.vendor)} />
            ))}
          </ul>
        )
      ) : purchases.length === 0 ? (
        <p className="grid flex-1 place-items-center px-6 text-center text-sm text-muted-foreground">
          Belum ada pesanan.
        </p>
      ) : (
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          {purchases.map((row) => (
            <PurchaseCard key={row.id} purchase={row} onWithdraw={() => withdraw(row.id)} />
          ))}
        </ul>
      )}

      <nav className="flex shrink-0 border-t border-border">
        {(
          [
            { id: "shops", label: "Toko", icon: Store },
            { id: "drops", label: "Drop", icon: CalendarDays },
            { id: "purchases", label: "Pesanan", icon: Receipt },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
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
            {id === "purchases" && purchases.length > 0 ? ` (${purchases.length})` : ""}
          </button>
        ))}
      </nav>
    </div>
  );
}
