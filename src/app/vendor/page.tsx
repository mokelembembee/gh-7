import type { Metadata } from "next";
import { VendorApp } from "@/components/vendor/vendor-app";

export const metadata: Metadata = { title: "Shop - MasAsk" };

export default function VendorPage() {
  return <VendorApp />;
}
