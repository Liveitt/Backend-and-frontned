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
  // Deploy workflows pass the commit directly so the UI can be built before
  // `build_info.py` is stamped; local builds fall back to the stamped file.
  const fromEnv = process.env.VITE_BUILD_SHA?.trim();
  if (fromEnv) return fromEnv;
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

/**
 * The dev-server port comes from WEB_PORT so `.env` (documented in
 * .env.example) actually moves the Vite server instead of being advisory.
 */
function devPort(): number {
  if (process.env.WEB_PORT) {
    const fromEnv = Number(process.env.WEB_PORT);
    if (Number.isInteger(fromEnv) && fromEnv > 0) return fromEnv;
  }
  try {
    const raw = readFileSync(resolve(process.cwd(), "../.env"), "utf8");
    const match = raw.match(/^WEB_PORT=(\d+)/m);
    if (match) return Number(match[1]);
  } catch {
    // No repo-root .env — fall through to the default port.
  }
  return 7180;
}

export default defineConfig({
  plugins: [react()],
  define: {
    "import.meta.env.VITE_BUILD_SHA": JSON.stringify(embeddedBuild()),
  },
  server: {
    host: "0.0.0.0",
    port: devPort(),
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.VITE_API_PROXY || "http://localhost:8180",
        changeOrigin: true,
      },
    },
  },
});
