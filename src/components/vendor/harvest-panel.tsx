"use client";

import { AlertTriangle, MapPin, Scissors, Truck } from "lucide-react";
import type { Demand, DemandLine } from "@/server/demand";
import type { Offer } from "@/server/offers";

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;

/**
 * Everything on this screen is a time in Jakarta, so every time on it is
 * formatted in Jakarta — explicitly, not by whatever the phone is set to. A
 * harvest instruction that silently shifts because the vendor's tablet is on the
 * wrong timezone is worse than no harvest instruction: it is a wrong one,
 * rendered with total confidence, and the produce is already cut by the time
 * anyone notices.
 */
const wib = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", ...options }).format(new Date(iso));

const dayTime = (iso: string) =>
  wib(iso, { weekday: "long", hour: "2-digit", minute: "2-digit", hour12: false });
const day = (iso: string) => wib(iso, { weekday: "long" });

const kg = (value: number) =>
  `${value.toLocaleString("id-ID", { maximumFractionDigits: 2 })} kg`;

/**
 * The number, and it is a count of people.
 *
 * A farmer who has grown cabbage for eleven years has never met one person who
 * ate it. Everything else here is a kilogram or a rupiah — facts they have been
 * given before, by people who were buying. This one is free (`count()` on a view
 * — db/schema.surql), and it is the only thing on the screen anyone will feel.
 */
function Headline({ demand, hero }: { demand: Demand; hero: DemandLine | undefined }) {
  const myKg = demand.lines.reduce((sum, line) => sum + line.qtyKg, 0);
  const myRupiah = demand.lines.reduce((sum, line) => sum + line.rupiah, 0);

  return (
    <div className="px-4 pt-5 pb-4 text-center">
      {/* `hero.orang` and not the drop-wide headline: this sentence claims these
          people are cooking THIS vendor's ingredient, so the number has to be
          the count of people who ordered it, not everyone at the drop. Both are
          a count() and only one of them is true. */}
      <p className="text-5xl font-semibold tracking-tight tabular-nums">
        {(hero?.orang ?? 0).toLocaleString("id-ID")} orang
      </p>
      {hero ? (
        <p className="mt-1 text-sm text-muted-foreground">
          masak <span className="font-medium text-foreground">{hero.name.toLowerCase()}</span> Anda
          hari {day(demand.offer.dropAt)}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground tabular-nums">
        {kg(myKg)} terserap · {rupiah(myRupiah)}
      </p>
      {/* The drop's own totals, kept small and separate. This vendor's share is
          the number they act on; the room's is context, and conflating the two
          would quietly tell every vendor they earned the whole drop's rupiah. */}
      <p className="mt-1 text-[11px] text-muted-foreground/70 tabular-nums">
        drop ini: {demand.headline.orang} orang · {demand.headline.porsi} porsi ·{" "}
        {rupiah(demand.headline.rupiah)}
      </p>
    </div>
  );
}

/**
 * The packing guide — and the only thing here that tells someone how to do their
 * job rather than reporting a number.
 *
 * It does not teach good handling practice. Farmers in Kertasari know how to
 * handle cabbage; they abandon it because harvesting costs more than the price.
 * This card is what makes the handling worth doing, because it stops being
 * anonymous: those are named people, that is the morning, that is the corner.
 */
function FulfillmentCard({ demand }: { demand: Demand }) {
  const { harvest, ethylene, offer, lines } = demand;

  return (
    <div className="mx-4 space-y-3 rounded-2xl border border-border bg-muted/30 p-4">
      <div className="flex gap-3">
        <Scissors className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          {harvest.harvestAt ? (
            <>
              <p className="text-sm font-medium">Panen {dayTime(harvest.harvestAt)}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {lines.map((line) => `${kg(line.qtyKg)} ${line.name.toLowerCase()}`).join(", ")}
              </p>
              {/* Naming what set the clock, because the answer is otherwise
                  surprising: 1.25kg of pakcoy moving a 57kg cabbage harvest by
                  23 hours looks like a bug unless the card says why. */}
              {harvest.setBy ? (
                <p className="mt-1 text-[11px] text-muted-foreground/80">
                  {harvest.dropMinusHours}j sebelum antar —{" "}
                  {harvest.setBy.name.toLowerCase()} yang paling cepat layu
                </p>
              ) : null}
            </>
          ) : (
            // Not a zero and not a spinner: we genuinely do not know. The bands
            // in src/lib/harvest.ts read FoodKeeper, and FoodKeeper has nothing
            // to say about some of this catalog.
            <p className="text-sm text-muted-foreground">
              Waktu panen belum bisa dihitung untuk bahan ini.
            </p>
          )}
        </div>
      </div>

      <div className="flex gap-3">
        <Truck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="text-sm font-medium">Antar {dayTime(offer.dropAt)}</p>
          {offer.pickupPoint ? (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <MapPin className="size-3" />
              {offer.pickupPoint}
            </p>
          ) : null}
        </div>
      </div>

      {harvest.unknown.length > 0 ? (
        <p className="text-[11px] text-muted-foreground/80">
          Umur simpan {harvest.unknown.map((u) => u.name.toLowerCase()).join(", ")} tidak diketahui —
          tidak dihitung dalam waktu panen.
        </p>
      ) : null}

      {ethylene ? (
        <div className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-amber-800">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <p className="text-[11px] leading-relaxed">
            Pisahkan{" "}
            <span className="font-medium">
              {ethylene.producers.map((p) => p.name.toLowerCase()).join(", ")}
            </span>{" "}
            dari{" "}
            <span className="font-medium">
              {ethylene.sensitive.map((s) => s.name.toLowerCase()).join(", ")}
            </span>{" "}
            — bikin layu.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Line({ line, max }: { line: DemandLine; max: number }) {
  return (
    <li className="rounded-xl border border-border p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="truncate text-sm font-medium">{line.name}</p>
        <p className="shrink-0 text-sm font-semibold tabular-nums">{kg(line.qtyKg)}</p>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-foreground/70"
          style={{ width: `${max > 0 ? Math.max(2, Math.round((line.qtyKg / max) * 100)) : 0}%` }}
        />
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">
          {line.orang} orang · {rupiah(line.rupiah)}
        </span>
        <span className="tabular-nums">
          {line.shelfLifeDays === null ? "umur simpan ?" : `${line.shelfLifeDays} hari`}
          {line.harvestOffsetHours !== null ? ` · panen ${line.harvestOffsetHours}j` : ""}
        </span>
      </div>
    </li>
  );
}

export function HarvestPanel({
  demand,
  offers,
  offer,
  onSelectOffer,
  loading,
  region,
}: {
  demand: Demand | null;
  offers: Offer[];
  offer: string | null;
  onSelectOffer: (offer: string) => void;
  loading: boolean;
  region: string;
}) {
  if (offers.length === 0 && !loading) {
    return (
      <div className="grid flex-1 place-items-center p-6 text-center">
        <p className="max-w-xs text-sm text-muted-foreground">
          Belum ada drop di {region}. Kalau sudah ada, panen Anda muncul di sini.
        </p>
      </div>
    );
  }

  if (!demand) {
    return <p className="grid flex-1 place-items-center text-sm text-muted-foreground">Memuat…</p>;
  }

  const hero = demand.lines[0];
  const max = Math.max(0, ...demand.lines.map((line) => line.qtyKg));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-4">
      {offers.length > 1 ? (
        <div className="flex gap-1.5 overflow-x-auto px-4 pt-3">
          {offers.map((row) => (
            <button
              key={row.id}
              onClick={() => onSelectOffer(row.id)}
              aria-current={row.id === offer ? "true" : undefined}
              className={`shrink-0 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                row.id === offer
                  ? "border-foreground bg-foreground text-background"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {row.title} · {day(row.dropAt)}
            </button>
          ))}
        </div>
      ) : null}

      <Headline demand={demand} hero={hero} />

      {demand.lines.length === 0 ? (
        // The two ways this list is empty are NOT the same, and the vendor is the
        // only one who can tell them apart — so give them the drop's headcount
        // and let them. "Nobody wants what I sell" is a fact worth acting on;
        // "the board is broken" is a different afternoon entirely.
        <p className="px-6 pb-4 text-center text-xs text-muted-foreground">
          {demand.headline.orang > 0
            ? `${demand.headline.orang} orang sudah pesan di drop ini, tapi belum ada yang pesan bahan yang Anda jual.`
            : "Belum ada pesanan di drop ini."}
        </p>
      ) : (
        <>
          <FulfillmentCard demand={demand} />
          <ul className="mt-3 space-y-2 px-4">
            {demand.lines.map((line) => (
              <Line key={line.ingredient} line={line} max={max} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
