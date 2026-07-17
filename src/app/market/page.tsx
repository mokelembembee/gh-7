import type { Metadata } from "next";
import { MarketApp } from "@/components/market/market-app";

export const metadata: Metadata = { title: "Market - MasAsk" };

export default function MarketPage() {
  return <MarketApp />;
}
