import { cors } from "@elysiajs/cors";
import { Elysia } from "elysia";
import { authRoutes } from "./auth";
import { chatRoutes } from "./chat";
import { chatGroupRoutes } from "./chat/groups";
import { chatMessageRoutes } from "./chat/messages";
import { chatCookRoutes } from "./chat/cook";
import { chatCatalogRoutes } from "./chat/catalog";
import { chatMediaRoutes } from "./chat/media";
import { HttpError } from "./errors";
import { marketRoutes, salesRoutes } from "./market";
import { pantryRoutes } from "./pantry";
import { prefsRoutes } from "./prefs";
import { searchRoutes } from "./search";
import { vendorRoutes } from "./vendor";

// The API is an Elysia app served through the Next.js catch-all route at
// src/app/api/[[...slugs]]/route.ts — Elysia speaks WinterCG
// Request/Response, so `app.handle` plugs straight into a route handler.
export const app = new Elysia({ prefix: "/api" })
  // The web app is served from its own origin (apps/web, default :3000) and
  // calls this API cross-origin, so the browser needs an explicit allow-origin
  // and — because every request carries the session cookie — credentials. Read
  // straight from process.env (not env(), which validates SurrealDB config) so
  // importing this module stays side-effect-free. `origin` must echo a specific
  // host, never `*`, once credentials are allowed.
  .use(
    cors({
      origin: process.env.APP_URL ?? "http://localhost:3000",
      credentials: true,
    }),
  )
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
  // SurrealDB-native chat: realtime descriptor, groups/membership/invites,
  // messaging, the cooking session, image uploads, and the reference catalog.
  .use(chatRoutes)
  .use(chatGroupRoutes)
  .use(chatMessageRoutes)
  .use(chatCookRoutes)
  .use(chatMediaRoutes)
  .use(chatCatalogRoutes)
  // Who the cook is, and what they will and won't eat. Reached both by
  // onboarding and by the cook-time reconfirm, which pre-fills from it — see
  // ./prefs.ts for why writing it had to exist before either could.
  .use(prefsRoutes)
  // What a cook has in their kitchen — durable, private, and NOT the same thing
  // as a room's pooled fridge. See ./pantry.ts for why they are separate.
  .use(pantryRoutes)
  // Browse/discovery, and the only ranking a cook can ask for without a room.
  // It shares its ranker with the cook flow (src/lib/search.ts) and differs only
  // in what it is handed: this one has no pooled pantry to start from.
  .use(searchRoutes)
  // The tenant side: shops, their stock, and the market they sell into. Their
  // listings are what the `surplus` view aggregates, so this is where the
  // ranking the client side runs on actually comes from.
  .use(vendorRoutes)
  // Buying from a named shop: the storefront over `listing`, and the only way
  // anything is actually bought. See ./market.ts.
  .use(marketRoutes)
  // The same purchases read from behind the counter. Under /vendor rather than
  // /market because it is the shop's worklist, not a storefront.
  .use(salesRoutes);

export type App = typeof app;
