"use client";

import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, MapPin, Receipt, Store, Truck } from "lucide-react";
import { IngredientPhoto } from "@/components/ingredient-photo";
import { NAV_BACK } from "@/components/route-swap";
import { Button } from "@/components/ui/button";
import { COURIER_BY_ID } from "@gh7/core/expedition";
import { humanizeIngredientId } from "@gh7/core/cook";
import { postJson } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Purchase, Shop, ShopListing } from "@gh7/core/types";
import { useBasket, useMarket } from "./use-market";

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;
const kg = (value: number) => `${value.toLocaleString("id-ID", { maximumFractionDigits: 2 })} kg`;

// Keyed by the stored `purchase.status`, which stays as it is — only the text
// on the badge changes.
const STATUS_LABEL: Record<Purchase["status"], string> = {
  pending: "Awaiting confirmation",
  confirmed: "Being prepared",
  delivered: "Delivered",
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
  // Sized to a third of a phone: the row this used to sit in was as wide as the
  // screen, a tile is ~110px, and the buttons have to stay thumb-sized while the
  // readout gives up its fixed width and takes what's left.
  return (
    <div className="mt-1 flex items-center gap-1">
      <button
        aria-label={`Less ${listing.name}`}
        disabled={qtyKg <= 0}
        onClick={() => onBump(-STEP)}
        className="size-6 shrink-0 rounded-md border border-border text-xs tabular-nums disabled:opacity-30"
      >
        −
      </button>
      <span className="min-w-0 flex-1 text-center text-[10px] tabular-nums">
        {qtyKg > 0 ? kg(qtyKg) : "—"}
      </span>
      <button
        aria-label={`More ${listing.name}`}
        disabled={atCeiling}
        onClick={() => onBump(STEP)}
        className="size-6 shrink-0 rounded-md border border-border text-xs tabular-nums disabled:opacity-30"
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
          {shop.listings.length} ingredients
          {cheapest ? ` · from ${rupiah(cheapest.priceIdrPerKg)}/kg` : ""}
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
      onError(err instanceof Error ? err.message : "Could not buy.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <button onClick={onBack} aria-label="Back" className="rounded-md p-1">
          <ChevronLeft className="size-5" />
        </button>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{shop.name}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {shop.address || shop.region}
          </p>
        </div>
      </div>

      {/* The shelf, three across. `content-start` so a shop with two things on
          it draws two tiles rather than two tiles stretched down the screen. */}
      <ul className="grid min-h-0 flex-1 grid-cols-3 content-start gap-2 overflow-y-auto p-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
        {shop.listings.map((listing) => {
          const qtyKg = basket.get(listing.ingredient) ?? 0;
          return (
            <li
              key={listing.ingredient}
              // What's in the basket is outlined. On a row you could read the
              // quantity; on a grid of tiles the eye needs the whole tile to say
              // it, and the stepper's "—" is too small to be that.
              className={cn(
                "rounded-xl border p-1.5 transition-colors",
                qtyKg > 0 ? "border-primary bg-primary/5" : "border-border",
              )}
            >
              <IngredientPhoto src={listing.image} alt="" />
              <p className="truncate pt-1 text-[11px] font-medium">{listing.name}</p>
              <p className="text-[10px] text-muted-foreground tabular-nums">
                {rupiah(listing.priceIdrPerKg)}/kg
              </p>
              <p className="text-[10px] text-muted-foreground/80 tabular-nums">
                {kg(listing.remainingKg)} left
              </p>
              <p className="text-[10px] leading-tight text-muted-foreground/70">
                {/* Unknown is said, not hidden — an unexplained "ships by
                    anything" on a leafy green is how someone gets a box of
                    slime. Mirrors shelfLifeUnknown in src/lib/expedition.ts. */}
                {listing.shelfLifeDays === null
                  ? "shelf life unknown"
                  : `keeps ${listing.shelfLifeDays} days`}
              </p>
              <QtyStepper
                listing={listing}
                qtyKg={qtyKg}
                onBump={(delta) => bumpQty(listing.ingredient, delta, listing.remainingKg)}
              />
            </li>
          );
        })}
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

          {/* Naming the item that narrowed the list: "only pickup and instant"
              reads as a broken shop until you know the pakcoy did it. */}
          {verdict.couriers.constrainedBy ? (
            <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
              <Truck className="mt-px size-3 shrink-0" />
              Fast delivery only — {verdict.couriers.constrainedBy.name.toLowerCase()} doesn&rsquo;t
              keep.
            </p>
          ) : null}

          {verdict.problem ? <p className="text-[11px] text-amber-700">{verdict.problem}</p> : null}

          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold tabular-nums">{rupiah(verdict.total)}</p>
            <Button size="sm" disabled={!verdict.ok || busy} onClick={buy}>
              {busy ? "Buying…" : `Buy ${lines.length} ingredients`}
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
          <li
            key={line.ingredient}
            className="flex justify-between gap-2 text-xs text-muted-foreground"
          >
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
          <button
            onClick={onWithdraw}
            className="text-xs text-muted-foreground underline underline-offset-4"
          >
            Batalkan
          </button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * @param ingredient Arrived from the shopping list's "buy this" (see
 * BuyAtMarket in ../chat/cook-bubble.tsx) — narrow the high street to the shops
 * that have it. A prop rather than a hook so the page can read it on the server.
 */
export function MarketApp({ ingredient = null }: { ingredient?: string | null }) {
  const navigate = useNavigate();
  const { region, askedRegion, shops, purchases, loading, error, setError, reload } = useMarket();
  const [openShop, setOpenShop] = useState<string | null>(null);
  const [tab, setTab] = useState<"shops" | "purchases">("shops");

  const withdraw = async (id: string) => {
    try {
      await fetch(`/api/market/purchases/${encodeURIComponent(id)}`, { method: "DELETE" });
      await reload();
    } catch {
      setError("Could not withdraw.");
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
          <h1 className="text-base font-semibold">Pick your area first</h1>
          <p className="text-sm text-muted-foreground">
            The market is local — prices and stock differ by area.
          </p>
          <button
            className="text-sm font-medium underline underline-offset-4"
            onClick={() => navigate({ to: "/onboarding" })}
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

  // Narrowed to the shops that have the thing you came for. Only the shop LIST
  // — a shop you have opened is one you are shopping in, and hiding the rest of
  // its shelf to honour a query param would be the link deciding what you may
  // buy. The basket is per-shop anyway, so the other rows are the point.
  const listed = ingredient
    ? shops.filter((row) =>
        row.listings.some((line) => line.ingredient === ingredient && line.remainingKg > 0),
      )
    : shops;
  // The market's own word for it (`name_en`), falling back to the id made
  // readable — the shops that stock it are exactly the ones that could name it,
  // so a sold-out arrival has nothing else to go on.
  const wanted = ingredient
    ? (shops.flatMap((row) => row.listings).find((line) => line.ingredient === ingredient)?.name ??
      humanizeIngredientId(ingredient))
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold tracking-tight">Market</h1>
          <p className="text-xs text-muted-foreground">
            {region} · {listed.length} shops
          </p>
        </div>
        <button
          className="shrink-0 text-xs text-muted-foreground underline underline-offset-4"
          onClick={() => navigate({ to: "/chat" })}
        >
          Ke dapur
        </button>
      </header>

      {error ? (
        <p
          role="alert"
          className="border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}

      {/* Said out loud, with the way out beside it. A filtered list that does
          not admit it is filtered reads as a market that has lost half its
          shops. Only on the shops tab — it narrows nothing else. */}
      {wanted && tab === "shops" ? (
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
          <p className="min-w-0 truncate text-xs text-muted-foreground">
            Shops with <span className="text-foreground">{wanted}</span>
          </p>
          <button
            className="shrink-0 text-xs text-muted-foreground underline underline-offset-4"
            onClick={() => navigate({ to: "/market", replace: true })}
          >
            Show all
          </button>
        </div>
      ) : null}

      {tab === "shops" ? (
        listed.length === 0 ? (
          <p className="grid flex-1 place-items-center px-6 text-center text-sm text-muted-foreground">
            {/* Reachable honestly: the chat only offers the shortcut for stock
                the market confirmed, and the last kilo can go while someone is
                reading the list. */}
            {wanted
              ? `Nobody in ${region} has ${wanted} right now.`
              : `Belum ada toko yang jual di ${region}.`}
          </p>
        ) : (
          <ul className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto p-3 md:grid-cols-2 md:p-6 xl:grid-cols-3">
            {listed.map((row) => (
              <ShopCard key={row.vendor} shop={row} onOpen={() => setOpenShop(row.vendor)} />
            ))}
          </ul>
        )
      ) : purchases.length === 0 ? (
        <p className="grid flex-1 place-items-center px-6 text-center text-sm text-muted-foreground">
          Belum ada pesanan.
        </p>
      ) : (
        <ul className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto p-3 md:grid-cols-2 md:p-6 xl:grid-cols-3">
          {purchases.map((row) => (
            <PurchaseCard key={row.id} purchase={row} onWithdraw={() => withdraw(row.id)} />
          ))}
        </ul>
      )}

      <nav className="flex shrink-0 border-t border-border">
        {(
          [
            { id: "shops", label: "Shops", icon: Store },
            { id: "purchases", label: "Orders", icon: Receipt },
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
