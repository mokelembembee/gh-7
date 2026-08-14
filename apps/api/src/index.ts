// Standalone entrypoint for the Elysia API. Previously this app was mounted
// inside Next.js at /api/[[...slugs]]; now it runs as its own Bun server, and
// the web app (apps/web) proxies /api → here in dev (see apps/web/vite.config.ts).
import { app } from "./app";

const port = Number(process.env.PORT ?? 3001);

app.listen(port);

console.log(`@gh7/api listening on http://localhost:${port}`);
