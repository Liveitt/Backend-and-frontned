import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Read the same commit stamp the deploy writes for `/api/health`.
 *
 * Embedding it in the bundle lets the app notice when a tab is running an old
 * version, even if that tab was opened from a cached page after a deploy.
 */
function embeddedBuild(): string {
  try {
    const file = resolve(process.cwd(), "../backend/app/build_info.py");
    const match = readFileSync(file, "utf8").match(
      /BUILD_SHA\s*=\s*"([^"]*)"/,
    );
    return match?.[1] ?? "";
  } catch {
    return "";
  }
}

export default defineConfig({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_BUILD_SHA": JSON.stringify(embeddedBuild()),
  },
  server: {
    host: "0.0.0.0",
    port: 7180,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.VITE_API_PROXY || "http://localhost:8180",
        changeOrigin: true,
      },
    },
  },
});
