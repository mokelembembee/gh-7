import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    // The web app talks to the standalone API directly at its own origin
    // (VITE_API_URL, default http://localhost:3300) with credentialed CORS
    // requests — no dev proxy. See src/lib/api.ts and the API's CORS config.
    port: 3000,
  },
});
