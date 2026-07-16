This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

The API is an [Elysia](https://elysiajs.com) app served through the Next.js
catch-all route `src/app/api/[[...slugs]]/route.ts`, backed by SurrealDB.
Authentication (username/password + Google OAuth) is built on SurrealDB's
native record access — see [docs/auth.md](docs/auth.md).

Groups & messaging (create groups capped at 3 per user, invites, media chat —
no calls) run on [Stream Chat](https://getstream.io/chat/) as a headless chat
backend, with system-announcement / auto-moderation placeholders — see
[docs/chat.md](docs/chat.md).

Ingredient data (Indonesian names + LLM-readable IDs, nutrition, expiry) is
built from public-domain USDA datasets into `db/data/ingredients.json` — see
[docs/data.md](docs/data.md).

The vendor side (`role = 'tenant'`) is shops, their stock and their expedition —
and it is where the recipe ranking comes from: `surplus` is a computed view over
vendors' listings, so a shop dropping its kubis price changes what cooks nearby
are told to cook. See [docs/vendor.md](docs/vendor.md).

## Getting Started

First, start SurrealDB and apply the schema, then run the development server:

```bash
cp .env.example .env.local   # fill SURREAL_AUTH_JWT_KEY (openssl rand -hex 64)
                             # + STREAM_API_KEY / STREAM_API_SECRET for chat
bun run db:start             # in its own terminal
bun run db:migrate
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
