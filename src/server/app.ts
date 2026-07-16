import { Elysia } from "elysia";
import { authRoutes } from "./auth";
import { chatRoutes } from "./chat";
import { cookRoutes } from "./cook";
import { HttpError } from "./errors";
import { groupRoutes } from "./groups";
import { prefsRoutes } from "./prefs";
import { vendorRoutes } from "./vendor";

// The API is an Elysia app served through the Next.js catch-all route at
// src/app/api/[[...slugs]]/route.ts — Elysia speaks WinterCG
// Request/Response, so `app.handle` plugs straight into a route handler.
export const app = new Elysia({ prefix: "/api" })
  // Services signal user-facing failures by throwing HttpError; anything else
  // falls through to Elysia's default handling (500 / validation errors).
  .onError(({ error, set }) => {
    if (error instanceof HttpError) {
      set.status = error.status;
      return { error: error.message };
    }
  })
  .get("/health", () => ({ ok: true }))
  .use(authRoutes)
  .use(chatRoutes)
  .use(groupRoutes)
  // Who the cook is, and what they will and won't eat. Reached both by
  // onboarding and by the cook-time reconfirm, which pre-fills from it — see
  // ./prefs.ts for why writing it had to exist before either could.
  .use(prefsRoutes)
  // Carries its own /groups/:id/cook/* paths rather than a prefix — the cooking
  // session is per-group, but the ingredient catalog it reads is not.
  .use(cookRoutes)
  // The tenant side: shops, their stock, and the market they sell into. Their
  // listings are what the `surplus` view aggregates, so this is where the
  // ranking the client side runs on actually comes from.
  .use(vendorRoutes);

export type App = typeof app;
