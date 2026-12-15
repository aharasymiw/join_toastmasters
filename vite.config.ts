import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
import { sentryCloudflareVitePlugin } from "@sentry/cloudflare/vite";

import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [
    react(),
    cloudflare(),
    sentryCloudflareVitePlugin(),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    // Keep every asset a real file: the Content-Security-Policy has no
    // 'unsafe-inline', and fonts must come from 'self', not data: URIs.
    assetsInlineLimit: 0,
  },
  server: {
    port: 5173,
    strictPort: true,
    // In development the browser talks to Vite; Vite passes /api to the Node server.
    proxy: { "/api": "http://localhost:8787" },
  },
  fmt: {},
  lint: {
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
});
