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
import { exportSubmitted, type BackupStore } from "./backup.ts";
import { loadConfig } from "./config.ts";
import { createDeps } from "./deps.ts";
import * as Sentry from "@sentry/cloudflare";

interface WorkerEnv {
  HYPERDRIVE: { connectionString: string };
  /** Private R2 bucket for the daily copy of submitted applications. */
  BACKUPS?: BackupStore;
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

    /**
     * Cron trigger (wrangler.jsonc), once a day: copy the submitted
     * applications to the backup bucket, then clean up expired data. The copy
     * goes first, so it never depends on the cleanup having worked.
     */
    async scheduled(_event: unknown, env: WorkerEnv, ctx: WorkerContext) {
      const deps = depsFor(env);
      const backup = async () => {
        try {
          if (!env.BACKUPS) throw new Error("no BACKUPS bucket is bound to this Worker");
          const result = await exportSubmitted(deps.pool, env.BACKUPS, new Date());
          console.log("backed up", JSON.stringify(result));
        } catch (error) {
          // A missed backup is silent otherwise; nobody is watching at 09:17 UTC.
          console.error("backup failed:", error);
          Sentry.captureException(error);
        }
      };
      ctx.waitUntil(
        backup()
          .then(() => purgeExpired(deps.pool))
          .then((counts) => console.log("purged", JSON.stringify(counts)))
          .catch((error) => console.error("purge failed:", error))
          .finally(() => closePool(deps)),
      );
    },
  },
);
