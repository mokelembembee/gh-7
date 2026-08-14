import { createRootRoute, createRoute, createRouter, Outlet } from "@tanstack/react-router";
import { ChatApp } from "@/components/chat/chat-app";
import { VendorApp } from "@/components/vendor/vendor-app";
import { Onboarding } from "@/components/prefs/onboarding";
import { LoginForm } from "@/components/auth/login-form";
import { MarketApp } from "@/components/market/market-app";
import { InviteLanding } from "@/components/chat/invite-landing";
import { HomePage } from "@/routes/home";
import { CreditsPage } from "@/routes/credits";

// The old Next root layout: a full-height <main> the phone-frame removal left as
// the app viewport. Every route renders inside it.
const rootRoute = createRootRoute({
  component: () => (
    <main className="flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-white">
      <Outlet />
    </main>
  ),
});

const index = createRoute({ getParentRoute: () => rootRoute, path: "/", component: HomePage });
const chat = createRoute({ getParentRoute: () => rootRoute, path: "/chat", component: ChatApp });
const vendor = createRoute({
  getParentRoute: () => rootRoute,
  path: "/vendor",
  component: VendorApp,
});
const onboarding = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding",
  component: Onboarding,
});
const credits = createRoute({
  getParentRoute: () => rootRoute,
  path: "/credits",
  component: CreditsPage,
});

// `next` and `auth_error` arrive as query params, as before. Google-config is now
// a client concern: the button is offered and the API reports if it's unset.
function safeNext(next: string | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
  return next;
}
const login = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: (s: Record<string, unknown>): { auth_error?: string; next?: string } => ({
    ...(typeof s.auth_error === "string" ? { auth_error: s.auth_error } : {}),
    ...(typeof s.next === "string" ? { next: s.next } : {}),
  }),
  component: function LoginRoute() {
    const { auth_error, next } = login.useSearch();
    return <LoginForm googleEnabled authError={auth_error ?? null} next={safeNext(next)} />;
  },
});

const market = createRoute({
  getParentRoute: () => rootRoute,
  path: "/market",
  validateSearch: (s: Record<string, unknown>): { ingredient?: string } => ({
    ...(typeof s.ingredient === "string" ? { ingredient: s.ingredient } : {}),
  }),
  component: function MarketRoute() {
    const { ingredient } = market.useSearch();
    return <MarketApp ingredient={ingredient ?? null} />;
  },
});

const invite = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$token",
  component: function InviteRoute() {
    const { token } = invite.useParams();
    return <InviteLanding token={token} />;
  },
});

const routeTree = rootRoute.addChildren([
  index,
  chat,
  vendor,
  onboarding,
  credits,
  login,
  market,
  invite,
]);

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
