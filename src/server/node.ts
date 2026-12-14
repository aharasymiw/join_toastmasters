/**
 * Node entry point: local development, and any ordinary Node host.
 *
 *   node --env-file=.env src/server/node.ts
 *
 * Serves the API and, when dist/client exists (after `vp build`), the built
 * single-page app with the same security headers.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { purgeExpired } from "./applications.ts";
import { loadConfig } from "./config.ts";
import { createDeps } from "./deps.ts";

const config = loadConfig(process.env);
const deps = createDeps(config, { max: 10 });

const app = createApp({
  resolve: () => deps,
  socketAddress: (c) => getConnInfo(c).remote.address,
});

const clientDir = join(import.meta.dirname, "..", "..", "dist", "client");
if (existsSync(clientDir)) {
  const indexHtml = await readFile(join(clientDir, "index.html"), "utf8");
  // Fingerprinted files can be cached forever; index.html never.
  app.use("/assets/*", async (c, next) => {
    await next();
    if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable");
  });
  app.use(serveStatic({ root: clientDir }));
  app.get("*", (c) => {
    c.header("Cache-Control", "no-cache");
    return c.html(indexHtml);
  });
}

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`${config.club.name} membership API listening on http://localhost:${info.port}`);
  if (!config.resendApiKey) {
    console.log("RESEND_API_KEY is not set: emails are printed here instead of sent.");
  }
});

// Housekeeping: once at start, then hourly.
const purge = () => purgeExpired(deps.pool).catch((error) => console.error("purge failed:", error));
void purge();
const timer = setInterval(purge, 60 * 60 * 1000);
timer.unref();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    clearInterval(timer);
    server.close(() => {
      void deps.pool.end().finally(() => process.exit(0));
    });
  });
}
