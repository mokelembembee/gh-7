import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE } from "@/server/session";
import { Landing } from "@/components/landing/landing";

// Session-aware entry point: signed-in users land in the chat, everyone else
// on the login page. Cookie presence is only a hint — /chat re-validates the
// session against the API and bounces back to /login when it is stale.
/*
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ auth_error?: string }>;
}) {
  const [jar, params] = await Promise.all([cookies(), searchParams]);
  if (!jar.has(SESSION_COOKIE)) {
    const suffix = params.auth_error
      ? `?auth_error=${encodeURIComponent(params.auth_error)}`
      : "";
    redirect(`/login${suffix}`);
  }
  redirect("/chat");
}
*/

const HomePage = () => <Landing />;

export default HomePage