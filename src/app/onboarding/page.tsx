import type { Metadata } from "next";
import { Onboarding } from "@/components/prefs/onboarding";

export const metadata: Metadata = { title: "About you - MasAsk" };

export default function OnboardingPage() {
  return <Onboarding />;
}
