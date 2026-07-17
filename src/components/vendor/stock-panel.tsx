"use client";

import { useMemo, useState } from "react";
import { Pause, Play, Plus, Search, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COURIER_BY_ID, courierOptions, shelfLifeUnknown } from "@/lib/expedition";
import { apiFetch } from "@/lib/api";
import type { CatalogIngredient, VendorListing, VendorProfile } from "./use-vendor";

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const rupiah = (value: number) => `Rp${value.toLocaleString("id-ID")}`;

/** Shelf life, said the way a seller would say it. */
function shelfLabel(days: number | null): string {
  if (days === null) return "keeps well";
  if (days <= 3) return `${days} days — spoils fast`;
  return `${days} days`;
}

// ---------------------------------------------------------------------------
// one row of stock
// ---------------------------------------------------------------------------

function ListingRow({
  listing,
  profile,
  onChanged,
  onError,
}: {
  listing: VendorListing;
  profile: VendorProfile;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [price, setPrice] = useState(String(listing.priceIdrPerKg));
  const [quantity, setQuantity] = useState(String(listing.quantityKg));
  const [busy, setBusy] = useState(false);

  // Recomputed here rather than read off the listing so the vendor can see the
  // couriers their shop offers but this ingredient cannot use — the listing only
  // stores the ones that survived. A greyed-out row with a reason teaches the
  // rule; a silently shorter list just looks broken.
  const options = courierOptions(profile.couriers, listing.shelfLifeDays);
  const blocked = options.filter((option) => !option.ok);

  const save = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await apiFetch(`/api/vendor/listings/${listing.ingredient}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      setEditing(false);
      await onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save that.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/vendor/listings/${listing.ingredient}`, { method: "DELETE" });
      await onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not remove that.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li
      className={`rounded-xl border border-border p-3 ${listing.status === "paused" ? "bg-muted/40" : ""}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">
            {listing.name}
            {listing.status === "paused" ? (
              <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                paused
              </span>
            ) : null}
          </p>
          <p className="text-xs text-muted-foreground">{shelfLabel(listing.shelfLifeDays)}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold tabular-nums">{rupiah(listing.priceIdrPerKg)}</p>
          <p className="text-xs tabular-nums text-muted-foreground">
            {listing.quantityKg.toLocaleString("id-ID")} kg
          </p>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap gap-1">
        {listing.couriers.map((id) => (
          <span
            key={id}
            className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground"
          >
            {COURIER_BY_ID.get(id)?.name ?? id}
          </span>
        ))}
        {blocked.map((option) => (
          <span
            key={option.courier.id}
            title={option.reason}
            className="rounded-full border border-dashed border-border px-2 py-0.5 text-[10px] text-muted-foreground/50 line-through"
          >
            {option.courier.name}
          </span>
        ))}
      </div>

      {blocked.length > 0 ? (
        <p className="mt-1.5 text-[11px] text-muted-foreground">{blocked[0].reason}</p>
      ) : null}
      {shelfLifeUnknown(listing.shelfLifeDays) ? (
        <p className="mt-1.5 flex items-start gap-1 text-[11px] text-muted-foreground">
          <TriangleAlert className="mt-px size-3 shrink-0" />
          We have no shelf life on record for this, so every courier is offered. You know its
          condition better than we do.
        </p>
      ) : null}

      {editing ? (
        <div className="mt-3 space-y-2">
          <div className="flex gap-2">
            <label className="flex-1 space-y-1">
              <span className="text-[11px] text-muted-foreground">Rp / kg</span>
              <input
                className={fieldClasses}
                inputMode="numeric"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
              />
            </label>
            <label className="flex-1 space-y-1">
              <span className="text-[11px] text-muted-foreground">kg in stock</span>
              <input
                className={fieldClasses}
                inputMode="decimal"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </label>
          </div>
          <div className="flex gap-2">
            <Button
              className="flex-1"
              disabled={busy}
              onClick={() => {
                const priceValue = Number(price);
                const quantityValue = Number(quantity);
                if (!Number.isInteger(priceValue) || priceValue < 1) {
                  return onError("Price must be a whole number of rupiah, at least 1.");
                }
                if (!Number.isFinite(quantityValue) || quantityValue < 0) {
                  return onError("Quantity cannot be negative.");
                }
                void save({
                  priceIdrPerKg: priceValue,
                  quantityKg: quantityValue,
                  status: listing.status,
                });
              }}
            >
              Save
            </Button>
            <Button variant="outline" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2.5 flex gap-1.5">
          <Button variant="outline" className="flex-1 text-xs" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            aria-label={listing.status === "active" ? "Pause" : "Resume"}
            onClick={() =>
              void save({
                priceIdrPerKg: listing.priceIdrPerKg,
                quantityKg: listing.quantityKg,
                status: listing.status === "active" ? "paused" : "active",
              })
            }
          >
            {listing.status === "active" ? <Pause className="size-4" /> : <Play className="size-4" />}
          </Button>
          <Button variant="destructive" disabled={busy} aria-label="Remove" onClick={() => void remove()}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// add stock
// ---------------------------------------------------------------------------

function AddStock({
  catalog,
  taken,
  onAdded,
  onError,
  onClose,
}: {
  catalog: CatalogIngredient[];
  taken: Set<string>;
  onAdded: () => Promise<void>;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);

  // Already-listed ingredients are filtered out rather than shown as duplicates:
  // (vendor, ingredient) is UNIQUE, so picking one again would silently edit the
  // existing listing instead of adding a second.
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return catalog
      .filter((item) => !taken.has(item.id))
      .filter((item) => !needle || item.name.toLowerCase().includes(needle))
      .slice(0, 40);
  }, [catalog, taken, query]);

  const add = async (ingredient: string) => {
    setBusy(true);
    try {
      // Price and quantity are placeholders the vendor edits straight after —
      // one tap to get it on the shelf beats a four-field form before anything
      // exists to look at.
      await apiFetch(`/api/vendor/listings/${ingredient}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ priceIdrPerKg: 1000, quantityKg: 0 }),
      });
      await onAdded();
      onClose();
    } catch (err) {
      // The shelf-life guard lands here: "None of your couriers can deliver
      // Pakcoy while it is still good."
      onError(err instanceof Error ? err.message : "Could not add that.");
    } finally {
      setBusy(false);
    }
  };

  // The cook's own add screen, one app over (chat/items-panel.tsx), and drawn
  // the same way on purpose: same bar, same Close, same search. It replaces the
  // shelf below the scene rather than covering the screen — an `absolute inset-0`
  // overlay would now be measured against a panel that scrolls, so it would sit
  // at the top of the scroll and be a screen tall wherever you happened to be.
  //
  // No autoFocus: the panel is the scroller, so focusing this on mount would
  // scroll the scene off before you had looked at it.
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            className={`${fieldClasses} pl-8`}
            placeholder="Search ingredients…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      <ul className="p-2">
        {matches.map((item) => (
          <li key={item.id}>
            <button
              disabled={busy}
              onClick={() => void add(item.id)}
              className="flex w-full items-baseline justify-between gap-2 rounded-lg px-2 py-2 text-left hover:bg-muted disabled:opacity-40"
            >
              <span className="text-sm">{item.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{item.categoryLabel}</span>
            </button>
          </li>
        ))}
        {matches.length === 0 ? (
          <li className="px-2 py-8 text-center text-sm text-muted-foreground">
            {query ? `Nothing called “${query}”.` : "You already list everything we carry."}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function StockPanel({
  profile,
  listings,
  catalog,
  onChanged,
  onError,
}: {
  profile: VendorProfile;
  listings: VendorListing[];
  catalog: CatalogIngredient[];
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const taken = useMemo(() => new Set(listings.map((l) => l.ingredient)), [listings]);

  if (adding) {
    return (
      <AddStock
        catalog={catalog}
        taken={taken}
        onAdded={onChanged}
        onError={onError}
        onClose={() => setAdding(false)}
      />
    );
  }

  return (
    <div className="p-3">
      {/* At the top of the shelf rather than pinned under it, which is what the
          filmstrip costs: the panel scrolls as one piece now, scene and all, so
          there is no longer a bottom of the screen to pin anything to. The same
          place the cook's "Add ingredients" sits, one app over. */}
      <Button size="sm" variant="outline" className="w-full" onClick={() => setAdding(true)}>
        <Plus className="size-3.5" />
        Add stock
      </Button>

      {listings.length === 0 ? (
        <p className="px-2 py-10 text-center text-sm text-muted-foreground">
          Nothing on the shelf yet. What have you got too much of?
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {listings.map((listing) => (
            <ListingRow
              key={listing.ingredient}
              listing={listing}
              profile={profile}
              onChanged={onChanged}
              onError={onError}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
