import type { Metadata } from "next";
import { InviteLanding } from "@/components/chat/invite-landing";

export const metadata: Metadata = { title: "Join a group — MasAsk" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <InviteLanding token={token} />;
}
