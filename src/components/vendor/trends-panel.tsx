"use client";

import { ArrowDown, ArrowUp, Minus, TrendingUp } from "lucide-react";
import type { Position, TrendRow, Trends } from "@/lib/trends";

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;

const POSITION_LABEL: Record<Position, string> = {
  not_listed: "you don't sell this",
  only_seller: "only seller",
  cheapest: "cheapest here",
  above_market: "above market",
};

const POSITION_STYLE: Record<Position, string> = {
  not_listed: "border-amber-300 bg-amber-50 text-amber-700",
  only_seller: "border-border bg-muted text-muted-foreground",
  cheapest: "border-emerald-300 bg-emerald-50 text-emerald-700",
  above_market: "border-rose-300 bg-rose-50 text-rose-700",
};

function PositionBadge({ row }: { row: TrendRow }) {
  const Icon =
    row.position === "above_market" ? ArrowUp : row.position === "cheapest" ? ArrowDown : Minus;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${POSITION_STYLE[row.position]}`}
    >
      <Icon className="size-2.5" />
      {POSITION_LABEL[row.position]}
      {row.premiumPct !== null ? ` +${row.premiumPct}%` : ""}
    </span>
  );
}

function Row({ row }: { row: TrendRow }) {
  return (
    <li className="rounded-xl border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{row.name}</p>
          <p className="text-xs text-muted-foreground">
            {row.shelfLifeDays === null ? "tahan lama" : `${row.shelfLifeDays} hari`}
            {" · "}
            {row.vendorCount} {row.vendorCount === 1 ? "shop" : "shops"}
            {" · "}
            {Math.round(row.quantityKg).toLocaleString("id-ID")} kg
          </p>
        </div>
        <PositionBadge row={row} />
      </div>

      {/* Urgency is the cooks' own weight, so this bar is literally how hard the
          app is pushing this ingredient at people this week. */}
      <div className="mt-2 flex items-center gap-2">
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-foreground/70"
            style={{ width: `${Math.round(row.urgency * 100)}%` }}
          />
        </div>
        <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-muted-foreground">
          {Math.round(row.urgency * 100)}
        </span>
      </div>

      <div className="mt-2 flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">
          market <span className="font-medium tabular-nums text-foreground">{rupiah(row.marketPriceIdrPerKg)}</span>
        </span>
        {row.mine ? (
          <span className="text-muted-foreground">
            you <span className="font-medium tabular-nums text-foreground">{rupiah(row.mine.priceIdrPerKg)}</span>
            {row.mine.status === "paused" ? " (paused)" : ""}
          </span>
        ) : null}
      </div>

      {row.elsewhere.length > 0 ? (
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          {row.elsewhere.map((other) => `${other.region} ${rupiah(other.priceIdrPerKg)}`).join(" · ")}
        </p>
      ) : null}
    </li>
  );
}

export function TrendsPanel({ trends }: { trends: Trends }) {
  const top = trends.board[0];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <header className="mb-3 rounded-xl border border-border bg-muted/40 p-3">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <TrendingUp className="size-3.5" />
          {trends.region}
        </p>
        {/* The one sentence that makes this screen worth opening: this is not our
            opinion about their market, it is what cooks here are being told. */}
        <p className="mt-1 text-sm">
          {top ? (
            <>
              Cooks in {trends.region} are being pushed toward{" "}
              <span className="font-medium">{top.name}</span> hardest this week.
            </>
          ) : (
            <>Nothing is in surplus in {trends.region} right now.</>
          )}
        </p>
        {trends.gaps.length > 0 ? (
          <p className="mt-1.5 text-xs text-amber-700">
            {trends.gaps.length} in demand that you don&apos;t sell:{" "}
            {trends.gaps
              .slice(0, 3)
              .map((row) => row.name)
              .join(", ")}
            {trends.gaps.length > 3 ? "…" : ""}
          </p>
        ) : null}
        {trends.undercut.length > 0 ? (
          <p className="mt-1 text-xs text-rose-700">
            {trends.undercut.length} where someone here is cheaper than you.
          </p>
        ) : null}
      </header>

      {trends.board.length === 0 ? (
        <p className="px-2 py-10 text-center text-sm text-muted-foreground">
          No shop in {trends.region} has stock listed, so there is no market to read yet.
        </p>
      ) : (
        <ul className="space-y-2">
          {trends.board.map((row) => (
            <Row key={row.ingredient} row={row} />
          ))}
        </ul>
      )}

      <p className="px-1 py-4 text-center text-[11px] leading-relaxed text-muted-foreground">
        Ordered the way cooks see it: most perishable first, then cheapest.
      </p>
    </div>
  );
}
