"use client";

import { Check, Package, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COURIER_BY_ID } from "@gh7/core/expedition";
import type { Purchase } from "@gh7/core/types";

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;
const kg = (value: number) => `${value.toLocaleString("id-ID", { maximumFractionDigits: 2 })} kg`;

// The seller's words for the same three stored statuses the buyer sees in
// market-app.tsx, and deliberately not the same words: a sale nobody has
// answered yet is "New" to the person who must answer it and "Awaiting
// confirmation" to the person waiting on them.
const STATUS_LABEL: Record<Purchase["status"], string> = {
  pending: "New",
  confirmed: "Being prepared",
  delivered: "Delivered",
};

const STATUS_STYLE: Record<Purchase["status"], string> = {
  pending: "border-amber-300 bg-amber-50 text-amber-700",
  confirmed: "border-sky-300 bg-sky-50 text-sky-700",
  delivered: "border-emerald-300 bg-emerald-50 text-emerald-700",
};

const when = (iso: string) =>
  new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));

function SaleCard({
  sale,
  onStatus,
}: {
  sale: Purchase;
  onStatus: (status: "confirmed" | "delivered") => void;
}) {
  const courier = COURIER_BY_ID.get(sale.courier);
  return (
    <li className="rounded-xl border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          {/* The buyer's name, and this is the one screen in the app where a
              vendor sees one. A drop's demand board never does — but somebody
              has to hand this person a bag. See db/schema.surql. */}
          <p className="truncate text-sm font-medium">{sale.buyerName ?? "Buyer"}</p>
          <p className="text-xs text-muted-foreground">{when(sale.createdAt)}</p>
        </div>
        <span
          className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${STATUS_STYLE[sale.status]}`}
        >
          {STATUS_LABEL[sale.status]}
        </span>
      </div>

      <ul className="mt-2 space-y-0.5">
        {sale.lines.map((line) => (
          <li
            key={line.ingredient}
            className="flex justify-between gap-2 text-xs text-muted-foreground"
          >
            <span className="truncate">
              {line.name} <span className="tabular-nums">{kg(line.qtyKg)}</span>
            </span>
            <span className="shrink-0 tabular-nums">{rupiah(line.priceIdr)}</span>
          </li>
        ))}
      </ul>

      <p className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
        <Truck className="size-3 shrink-0" />
        {courier?.name ?? sale.courier}
        {courier ? ` · ${courier.note}` : ""}
      </p>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2">
        <p className="text-sm font-semibold tabular-nums">{rupiah(sale.total)}</p>
        {/* One button, whichever step is next — a status track with three states
            and two verbs does not need a picker. 'delivered' is terminal: the
            produce is gone, and the `sold` view keeps counting it against stock
            precisely because it is. */}
        {sale.status === "pending" ? (
          <Button size="sm" variant="outline" onClick={() => onStatus("confirmed")}>
            <Check className="size-3.5" /> Siapkan
          </Button>
        ) : sale.status === "confirmed" ? (
          <Button size="sm" variant="outline" onClick={() => onStatus("delivered")}>
            <Package className="size-3.5" /> Sudah diantar
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function SalesPanel({
  sales,
  loading,
  onStatus,
}: {
  sales: Purchase[];
  loading: boolean;
  onStatus: (purchase: string, status: "confirmed" | "delivered") => void;
}) {
  // Nothing here centres itself vertically or scrolls any more: this panel now
  // rides under a scene inside the shell's filmstrip, and the *panel* is the
  // scroller (see AppShell's TAB_PANEL). A `flex-1` would have no flex parent to
  // grow into, and a second `overflow-y-auto` would be a scrollbar inside a
  // scrollbar.
  if (loading) {
    return <p className="p-6 text-center text-sm text-muted-foreground">Memuat…</p>;
  }

  if (sales.length === 0) {
    return (
      <p className="mx-auto max-w-xs p-6 text-center text-sm text-muted-foreground">
        Nobody has bought anything yet. Orders from the market show up here.
      </p>
    );
  }

  return (
    <ul className="mx-auto grid w-full max-w-6xl gap-2 p-3 md:grid-cols-2 md:p-6 xl:grid-cols-3">
      {sales.map((sale) => (
        <SaleCard key={sale.id} sale={sale} onStatus={(status) => onStatus(sale.id, status)} />
      ))}
    </ul>
  );
}
