A **Bun-workspaces monorepo**:

- **`apps/api`** — the [Elysia](https://elysiajs.com) backend as a standalone
  server (`bun apps/api/src/index.ts`, port `3300`), backed by SurrealDB.
- **`apps/web`** — a [Vite](https://vite.dev) + React SPA (TanStack Router,
  Tailwind v4), port `3000`, which calls the api directly at its own origin
  (`VITE_API_URL`) with credentialed CORS requests — no dev proxy.
- **`apps/mobile`** — the [Expo](https://expo.dev) (React Native) app
  (`zero-tamagotchi`): expo-router + NativeWind. `bun run mobile` (or
  `bun run --filter @gh7/mobile start`). It carries its own Expo/Prettier/ESLint
  toolchain, so it's excluded from the repo-wide Biome scope.
- **`packages/core`** — shared domain logic (cooking match/pooling, chat/DTO
  types) used by both.

Authentication (username/password + Google OAuth) is built on SurrealDB's
native record access — see [docs/auth.md](docs/auth.md).

Groups & messaging (create groups capped at 3 per user, invites, media chat —
no calls) are built natively on SurrealDB: the browser opens its own live-query
WebSocket for realtime reads, while every write goes through the API, with
system-announcement / auto-moderation placeholders — see
[docs/chat.md](docs/chat.md).

Ingredient data (Indonesian names + LLM-readable IDs, nutrition, expiry) is
built from public-domain USDA datasets into `db/data/ingredients.json` — see
[docs/data.md](docs/data.md).

The vendor side (`role = 'tenant'`) is shops, their stock and their expedition —
and it is where the recipe ranking comes from: `surplus` is a computed view over
vendors' listings, so a shop dropping its kubis price changes what cooks nearby
are told to cook. See [docs/vendor.md](docs/vendor.md).

## Getting Started

```bash
bun install                                  # links the workspaces
cp apps/api/.env.example apps/api/.env.local # fill SURREAL_AUTH_JWT_KEY (openssl rand -hex 64)
bun run db:start                             # SurrealDB, in its own terminal
bun run db:migrate                           # + bun run db:seed for recipe data
bun dev                                      # runs apps/api (:3300) + apps/web (:3000)
```

Open [http://localhost:3000](http://localhost:3000) with your browser. The web
app calls the Elysia API directly at `http://localhost:3300` (override with
`VITE_API_URL`); the API grants the web origin credentialed CORS so the session
cookie rides along. Lint/format with Biome (`bun run lint` / `bun run format`).

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
