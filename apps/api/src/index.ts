// Standalone entrypoint for the Elysia API. Previously this app was mounted
// inside Next.js at /api/[[...slugs]]; now it runs as its own Bun server on its
// own origin (default :3300). The web app (apps/web, :3000) calls it directly
// with credentialed CORS requests — no dev proxy (see apps/api/src/app.ts).
import { app } from "./app";

const port = Number(process.env.PORT ?? 3300);

app.listen(port);

console.log(`@gh7/api listening on http://localhost:${port}`);
