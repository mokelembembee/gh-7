import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/login-form";
import { googleEnv } from "@/server/env";

export const metadata: Metadata = { title: "Sign In - MasAsk" };

// Only ever bounce back to a path on this app: `next` arrives in a URL anyone
// can hand a user, so an absolute one would make this an open redirect.
function safeNext(next: string | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/chat";
  return next;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ auth_error?: string; next?: string }>;
}) {
  const { auth_error, next } = await searchParams;
  // googleEnv() needs the base env; swallow config errors so a half-configured
  // machine still gets a login page (the Google button just hides).
  let googleEnabled = false;
  try {
    googleEnabled = googleEnv() !== null;
  } catch {}
  return (
    <LoginForm
      googleEnabled={googleEnabled}
      authError={auth_error ?? null}
      next={safeNext(next)}
    />
  );
}
