import { Elysia } from "elysia";
import { authRoutes } from "./auth";
import { chatRoutes } from "./chat";
import { cookRoutes } from "./cook";
import { demandRoutes } from "./demand";
import { HttpError } from "./errors";
import { groupRoutes } from "./groups";
import { marketRoutes, salesRoutes } from "./market";
import { offerRoutes } from "./offers";
import { prefsRoutes } from "./prefs";
import { searchRoutes } from "./search";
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
  // Browse/discovery, and the only ranking a cook can ask for without a room.
  // It shares its ranker with the cook flow (src/lib/search.ts) and differs only
  // in what it is handed: this one has no pooled pantry to start from.
  .use(searchRoutes)
  // The tenant side: shops, their stock, and the market they sell into. Their
  // listings are what the `surplus` view aggregates, so this is where the
  // ranking the client side runs on actually comes from.
  .use(vendorRoutes)
  // A drop, and a cook's claim on one. The write side of the aggregation below:
  // scattered orders are worth nothing to a farmer until they are pooled against
  // a single date.
  .use(offerRoutes)
  // ...and the pooled answer, read back by the vendor who has to harvest it.
  // Kept out of vendorRoutes because it shares nothing with stock management: it
  // reads only the `demand`/`offer_headline` views, and the reason it can — while
  // never reading an order — is the whole point (see ./demand.ts).
  .use(demandRoutes)
  // Buying from one named shop, which is the opposite trade-off to a drop: no
  // pooling, no anonymity, and therefore an exact answer to whose stock is
  // committed. See ./market.ts.
  .use(marketRoutes)
  // The same purchases read from behind the counter. Under /vendor rather than
  // /market because it is the shop's worklist, not a storefront.
  .use(salesRoutes);

export type App = typeof app;
