import { app } from "@/server/app";

// Every HTTP verb the Elysia app serves has to be re-exported here. Next.js
// routes by exported handler name, so a verb missing from this file is a 405
// from the framework — Elysia never sees the request, and the route it does
// define looks simply broken. Add the verb here when you add it there.
export const GET = app.handle;
export const POST = app.handle;
export const PUT = app.handle;
export const PATCH = app.handle;
export const DELETE = app.handle;
