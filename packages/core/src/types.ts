// DTO shapes returned by the API and consumed by the web app. Extracted here so
// both apps/api (which produces them) and apps/web (which renders them) share one
// definition without the web depending on the server's runtime code. The `type`
// definitions live here; the serialisers that build them stay in apps/api.
import type { CourierId } from "./expedition";

// --- auth / identity (was apps/api src/db.ts) ---
export type UserRole = "client" | "tenant";

export type SessionUser = {
  id: string;
  username: string | null;
  email: string | null;
  name: string | null;
  image: string | null;
  role: UserRole;
  createdAt: string;
};

// --- the kitchen (was apps/api src/pantry.ts) ---
export type PantryItem = {
  ingredient: string;
  /** English display name, from the ingredient's `name_en`. */
  name: string;
  category: string;
  categoryLabel: string;
  /** Photo under the web app's /public, or null. */
  image: string | null;
  /** Null where FoodKeeper has no numeric fridge life — unknown, not fresh. */
  shelfLifeDays: number | null;
};

// --- the market (was apps/api src/market.ts) ---
export type ShopListing = {
  ingredient: string;
  name: string;
  image: string | null;
  priceIdrPerKg: number;
  quantityKg: number;
  /** Listed minus sold — derived from the `sold` view, never a stored counter. */
  remainingKg: number;
  couriers: CourierId[];
  shelfLifeDays: number | null;
};

export type Shop = {
  vendor: string;
  name: string;
  region: string;
  address: string;
  couriers: CourierId[];
  listings: ShopListing[];
};

export type PurchaseLine = {
  ingredient: string;
  name: string;
  qtyKg: number;
  priceIdrPerKg: number;
  priceIdr: number;
};

export type Purchase = {
  id: string;
  vendor: string;
  vendorName: string;
  /** Only present to the vendor — a cook does not need their own name back. */
  buyerName: string | null;
  courier: CourierId;
  status: "pending" | "confirmed" | "delivered";
  createdAt: string;
  lines: PurchaseLine[];
  /** Summed from the lines. Never stored. */
  total: number;
};

// --- the vendor side (was apps/api src/vendor.ts) ---
export type VendorProfile = {
  id: string;
  name: string;
  region: string;
  address: string;
  /** [longitude, latitude], or null. GeoJSON order, which is not map order. */
  location: [number, number] | null;
  couriers: CourierId[];
  createdAt: string;
};

export type VendorListing = {
  ingredient: string;
  name: string;
  image: string | null;
  priceIdrPerKg: number;
  quantityKg: number;
  status: "active" | "paused";
  couriers: CourierId[];
  shelfLifeDays: number | null;
  updatedAt: string;
};
