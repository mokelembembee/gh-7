import type { Metadata } from "next";
import { MarketApp } from "@/components/market/market-app";

export const metadata: Metadata = { title: "Market - MasAsk" };

// Read here rather than through useSearchParams, which would put MarketApp
// behind a Suspense boundary this page does not have.
export default async function MarketPage({
  searchParams,
}: {
  searchParams: Promise<{ ingredient?: string }>;
}) {
  const { ingredient } = await searchParams;
  return <MarketApp ingredient={ingredient ?? null} />;
}
