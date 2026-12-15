/**
 * Cloudflare Workers entry point.
 *
 * Static files (the built SPA) are served by the Workers assets layer; this
 * code only sees /api/* (see wrangler.jsonc). Postgres is reached through
 * Hyperdrive, which pools connections close to the database.
 *
 * A Worker cannot keep a socket open between requests, so the pool and
 * everything built on it are created per request and closed afterwards.
 */
import { createApp, type Deps } from "./app.ts";
import { purgeExpired } from "./applications.ts";
import { loadConfig } from "./config.ts";
import { createDeps } from "./deps.ts";
import * as Sentry from "@sentry/cloudflare";

interface WorkerEnv {
  HYPERDRIVE: { connectionString: string };
  [name: string]: unknown;
}

interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
}

function depsFor(env: WorkerEnv): Deps {
  const config = loadConfig({
    NODE_ENV: "production",
    ...env,
    DATABASE_URL: env.HYPERDRIVE.connectionString,
    // Cloudflare sets this header itself and overwrites any client value.
    CLIENT_IP_HEADER: "cf-connecting-ip",
  });
  return createDeps(config, { max: 3 });
}

/** Closing a pool makes its idle sockets report "closed"; that is not news. */
function closePool(deps: Deps): Promise<void> {
  deps.pool.removeAllListeners("error");
  deps.pool.on("error", () => {});
  return deps.pool.end();
}

const app = createApp({
  resolve: (c) => depsFor(c.env as WorkerEnv),
  release: (c, deps) => c.executionCtx.waitUntil(closePool(deps)),
  // Set by Cloudflare's edge for the connection the request arrived on.
  tlsVersion: (c) => (c.req.raw as Request & { cf?: { tlsVersion?: string } }).cf?.tlsVersion,
  // api.onError turns errors into a polite 500, so Sentry never sees them
  // unless we hand them over here.
  reportError: (error) => Sentry.captureException(error),
});

export default Sentry.withSentry(
  (env: WorkerEnv) => ({ dsn: env.SENTRY_DSN as string | undefined }),
  {
    fetch: app.fetch,

    /** Cron trigger (wrangler.jsonc): daily cleanup of expired data. */
    async scheduled(_event: unknown, env: WorkerEnv, ctx: WorkerContext) {
      const deps = depsFor(env);
      ctx.waitUntil(
        purgeExpired(deps.pool)
          .then((counts) => console.log("purged", JSON.stringify(counts)))
          .catch((error) => console.error("purge failed:", error))
          .finally(() => closePool(deps)),
      );
    },
  },
);
