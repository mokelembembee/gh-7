"use client";

import { useState } from "react";
import { CalendarDays, ChevronLeft, MapPin, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api";
import type { MenuItem, Offer, Order } from "@/server/offers";
import { useBox } from "./use-drops";

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;
const kg = (value: number) => `${value.toLocaleString("id-ID", { maximumFractionDigits: 2 })} kg`;

const wib = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", ...options }).format(new Date(iso));
const dayTime = (iso: string) =>
  wib(iso, { weekday: "long", hour: "2-digit", minute: "2-digit", hour12: false });

/** Kilos move in quarters. Produce is not sold to the gram. */
const STEP = 0.25;

function DropCard({ offer, order, onOpen }: { offer: Offer; order: Order | null; onOpen: () => void }) {
  return (
    <li>
      <button onClick={onOpen} className="w-full rounded-xl border border-border p-3 text-left">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{offer.title}</p>
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <CalendarDays className="size-3 shrink-0" />
              {dayTime(offer.dropAt)}
            </p>
          </div>
          {/* Already in — the useful thing to say about a drop you joined is
              that you joined it, not to look identical to one you did not. */}
          {order ? (
            <span className="shrink-0 rounded-full border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
              Anda ikut
            </span>
          ) : null}
        </div>
        <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
          <Users className="size-3 shrink-0" />
          {/* The same count() the farmer's board leads on. A drop with nobody in
              it says so — "0 orang" is an invitation, not an error. */}
          {offer.headline.orang} orang · {offer.headline.porsi} porsi
        </p>
      </button>
    </li>
  );
}

function DropDetail({
  offer,
  menu,
  order,
  onBack,
  onChanged,
  onError,
}: {
  offer: Offer;
  menu: MenuItem[];
  order: Order | null;
  onBack: () => void;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const { box, servings, setServings, bump, lines, total } = useBox(menu, order);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy || lines.length === 0) return;
    setBusy(true);
    try {
      // PUT, and idempotent by (user, offer) — so this is both "join" and
      // "change my order", and a double tap is one claim. That is what keeps the
      // farmer's `count()` a count of people (db/schema.surql).
      await apiFetch(`/api/offers/${encodeURIComponent(offer.id)}/order`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          servings,
          box: lines.map((line) => ({ ingredient: line.ingredient, qtyKg: line.qtyKg })),
        }),
      });
      await onChanged();
      onBack();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Gagal ikut drop.");
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await apiFetch(`/api/offers/${encodeURIComponent(offer.id)}/order`, { method: "DELETE" });
      await onChanged();
      onBack();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Gagal membatalkan.");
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
          <p className="truncate text-sm font-medium">{offer.title}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {dayTime(offer.dropAt)}
            {offer.pickupPoint ? ` · ${offer.pickupPoint}` : ""}
          </p>
        </div>
      </div>

      <div className="border-b border-border px-3 py-2">
        <p className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
          <Users className="size-3" />
          {offer.headline.orang} orang sudah ikut · {offer.headline.porsi} porsi
        </p>
        {offer.pickupPoint ? (
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
            <MapPin className="size-3" />
            Ambil di {offer.pickupPoint}
          </p>
        ) : null}
      </div>

      <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {menu.length === 0 ? (
          <li className="py-6 text-center text-sm text-muted-foreground">
            Belum ada yang dijual di daerah ini.
          </li>
        ) : null}
        {menu.map((item) => {
          const qty = box.get(item.ingredient) ?? 0;
          return (
            <li
              key={item.ingredient}
              className="flex items-center gap-3 rounded-xl border border-border p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{item.name}</p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {rupiah(item.priceIdrPerKg)}/kg
                </p>
                <p className="text-[11px] text-muted-foreground/80">
                  {/* Said, not hidden — the same rule as the shop list and the
                      harvest card. Unknown is not "fine". */}
                  {item.shelfLifeDays === null
                    ? "umur simpan tidak diketahui"
                    : `tahan ${item.shelfLifeDays} hari`}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  aria-label={`Kurangi ${item.name}`}
                  disabled={qty <= 0}
                  onClick={() => bump(item.ingredient, -STEP)}
                  className="size-7 rounded-md border border-border text-sm disabled:opacity-30"
                >
                  −
                </button>
                <span className="w-12 text-center text-xs tabular-nums">
                  {qty > 0 ? kg(qty) : "—"}
                </span>
                <button
                  aria-label={`Tambah ${item.name}`}
                  onClick={() => bump(item.ingredient, STEP)}
                  className="size-7 rounded-md border border-border text-sm"
                >
                  +
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {lines.length > 0 ? (
        <div className="shrink-0 space-y-2 border-t border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="servings" className="text-xs text-muted-foreground">
              Buat berapa porsi?
            </label>
            <div className="flex items-center gap-1">
              <button
                aria-label="Kurangi porsi"
                disabled={servings <= 1}
                onClick={() => setServings((n) => Math.max(1, n - 1))}
                className="size-7 rounded-md border border-border text-sm disabled:opacity-30"
              >
                −
              </button>
              <span id="servings" className="w-8 text-center text-xs tabular-nums">
                {servings}
              </span>
              <button
                aria-label="Tambah porsi"
                disabled={servings >= 50}
                onClick={() => setServings((n) => Math.min(50, n + 1))}
                className="size-7 rounded-md border border-border text-sm disabled:opacity-30"
              >
                +
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold tabular-nums">{rupiah(total)}</p>
            <div className="flex items-center gap-2">
              {order ? (
                <button
                  onClick={cancel}
                  disabled={busy}
                  className="text-xs text-muted-foreground underline underline-offset-4"
                >
                  Batal ikut
                </button>
              ) : null}
              <Button size="sm" disabled={busy} onClick={submit}>
                {busy ? "…" : order ? "Ubah pesanan" : "Ikut drop"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DropPanel({
  offers,
  menu,
  orders,
  loading,
  region,
  onChanged,
  onError,
}: {
  offers: Offer[];
  menu: MenuItem[];
  orders: Map<string, Order>;
  loading: boolean;
  region: string;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);

  if (loading) {
    return <p className="grid flex-1 place-items-center text-sm text-muted-foreground">Memuat…</p>;
  }

  const offer = offers.find((row) => row.id === open) ?? null;
  if (offer) {
    return (
      <DropDetail
        offer={offer}
        menu={menu}
        order={orders.get(offer.id) ?? null}
        onBack={() => setOpen(null)}
        onChanged={onChanged}
        onError={onError}
      />
    );
  }

  if (offers.length === 0) {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <div className="max-w-xs space-y-1">
          <p className="text-sm text-muted-foreground">Belum ada drop di {region}.</p>
          <p className="text-xs text-muted-foreground/80">
            Drop itu masak bareng — satu hari, satu titik ambil, harga sekampung.
          </p>
        </div>
      </div>
    );
  }

  return (
    <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
      {offers.map((row) => (
        <DropCard
          key={row.id}
          offer={row}
          order={orders.get(row.id) ?? null}
          onOpen={() => setOpen(row.id)}
        />
      ))}
    </ul>
  );
}
