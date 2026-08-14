"use client";

import { useState } from "react";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { COURIERS, type CourierId } from "@gh7/core/expedition";
import { apiFetch } from "@/lib/api";
import type { ShopInput, VendorProfile } from "./use-vendor";

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

// The regions that currently have a market. Free-form in the schema on purpose
// (a third market should not need a migration), but offered as a list here
// because a vendor typing "Jakarta Selatan" would silently open a market of one
// — the region string is the surplus view's grouping key, so it has to match
// the one the cooks' preferences use.
const REGIONS = ["JAKARTA", "BANDUNG"];

export function ShopForm({
  profile,
  onSaved,
}: {
  profile: VendorProfile | null;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(profile?.name ?? "");
  const [region, setRegion] = useState(profile?.region ?? REGIONS[0]);
  const [address, setAddress] = useState(profile?.address ?? "");
  const [location, setLocation] = useState<[number, number] | null>(profile?.location ?? null);
  const [couriers, setCouriers] = useState<CourierId[]>(profile?.couriers ?? ["AMBIL_SENDIRI"]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (id: CourierId) =>
    setCouriers((current) =>
      current.includes(id) ? current.filter((c) => c !== id) : [...current, id],
    );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) return setError("Your shop needs a name.");
    if (couriers.length === 0) {
      return setError("Pick at least one way to get produce to a buyer.");
    }
    setBusy(true);
    setError(null);
    try {
      const body: ShopInput = {
        name: name.trim(),
        region,
        address: address.trim(),
        location,
        couriers,
      };
      await apiFetch("/api/vendor/me", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      await onSaved();
    } catch (err) {
      // The interesting failure: dropping a courier that existing stock depends
      // on. The server names the stock, so surface it verbatim rather than a
      // generic "could not save".
      setError(err instanceof Error ? err.message : "Could not save your shop.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="space-y-5 p-4" onSubmit={submit}>
      {!profile ? (
        <header className="space-y-1">
          <h2 className="text-lg font-semibold tracking-tight">Open your shop</h2>
          <p className="text-sm text-muted-foreground">
            Your stock is what tells cooks near you what to cook this week.
          </p>
        </header>
      ) : null}

      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Shop name</span>
        <input
          className={fieldClasses}
          placeholder="Tini's Fresh Greens"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Region</span>
        <select
          className={fieldClasses}
          value={region}
          onChange={(event) => setRegion(event.target.value)}
        >
          {REGIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <span className="block text-xs text-muted-foreground">
          Your stock counts toward this region&apos;s surplus, and cooks here see it first.
        </span>
      </label>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Address</span>
        <textarea
          className={`${fieldClasses} resize-none`}
          rows={2}
          placeholder="Jl. Tebet Barat Dalam Raya No. 12"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
      </label>

      <div className="space-y-1.5">
        <span className="text-sm font-medium">Pin on the map</span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={() => {
              // Coordinates are optional by design — an address is enough to
              // open a shop, and demanding a lat/long at signup would turn away
              // a vendor who does not know how to find one.
              navigator.geolocation?.getCurrentPosition(
                (pos) => setLocation([pos.coords.longitude, pos.coords.latitude]),
                () => setError("Could not read your location — the address is enough."),
              );
            }}
          >
            <MapPin className="size-4" />
            {location ? "Update pin" : "Use my location"}
          </Button>
          {location ? (
            <button
              type="button"
              className="text-xs text-muted-foreground underline-offset-4 hover:underline"
              onClick={() => setLocation(null)}
            >
              Clear
            </button>
          ) : null}
        </div>
        {location ? (
          // Shown latitude-first because that is the order a person reads a
          // coordinate in, even though it travels as GeoJSON [lng, lat].
          <p className="text-xs tabular-nums text-muted-foreground">
            {location[1].toFixed(4)}, {location[0].toFixed(4)}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <span className="text-sm font-medium">Expedition</span>
        <p className="text-xs text-muted-foreground">
          How you can get produce to a buyer. Each listing only offers the ones fast enough to
          arrive while it is still good.
        </p>
        <div className="space-y-1.5">
          {COURIERS.map((courier) => {
            const on = couriers.includes(courier.id);
            return (
              <button
                key={courier.id}
                type="button"
                onClick={() => toggle(courier.id)}
                aria-pressed={on}
                className={`flex w-full items-start gap-3 rounded-lg border p-2.5 text-left transition-colors ${
                  on ? "border-primary bg-primary/5" : "border-border hover:bg-muted"
                }`}
              >
                <span
                  className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded border ${
                    on ? "border-primary bg-primary text-primary-foreground" : "border-input"
                  }`}
                >
                  {on ? <span className="text-[9px] leading-none">✓</span> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{courier.name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {courier.transitDays === 0 ? "today" : `${courier.transitDays} days`}
                    </span>
                  </span>
                  <span className="block text-xs text-muted-foreground">{courier.note}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <Button type="submit" className="w-full" disabled={busy}>
        {busy ? "Saving…" : profile ? "Save shop" : "Open shop"}
      </Button>
    </form>
  );
}
