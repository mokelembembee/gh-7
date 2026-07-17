import type { Metadata } from "next";
import { MarketApp } from "@/components/market/market-app";

export const metadata: Metadata = { title: "Pasar - MasAsk" };

export default function MarketPage() {
  return <MarketApp />;
}
