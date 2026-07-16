import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
