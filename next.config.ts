import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Hands route navigations to React's <ViewTransition>, and through it the
  // browser's View Transitions API. Load-bearing for src/components/route-swap.tsx
  // rather than decoration: a page cannot be animated *out* from inside React,
  // because a layout's `children` is not the page — it is a router-driven node
  // that always renders whichever route is current, so holding a copy of it
  // holds nothing and renders the *incoming* page twice. The browser's own
  // snapshot of the outgoing screen is the only thing left to slide.
  //
  // Experimental only in Next's sense of the flag: the API is a baseline web
  // standard, it needs no canary React (the App Router already bundles one), and
  // where it is missing the navigation simply cuts the way it used to.
  experimental: {
    viewTransition: true,
  },
  images: {
    // Profile pictures come from Google's `picture` claim at first login
    // (db/schema.surql), which is always a googleusercontent CDN host. Recipe
    // photos come from the Cookpad index (`recipe.image`, db/data/recipes.json)
    // and are shown on the cooking session's dish card. Nothing else is
    // remote-loaded: uploads render through Stream's own components.
    remotePatterns: [
      { protocol: "https", hostname: "*.googleusercontent.com" },
      { protocol: "https", hostname: "img-global.cpcdn.com" },
    ],
  },
};

export default nextConfig;
