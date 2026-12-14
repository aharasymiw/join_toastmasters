import pg from "pg";
import type { Deps } from "./app.ts";
import { createAuth } from "./auth.ts";
import type { Config } from "./config.ts";
import { createMailer } from "./email.ts";
import { RateLimiter } from "./rate-limit.ts";

/** Wire everything the app needs from one validated Config. */
export function createDeps(config: Config, poolOptions: { max: number }): Deps {
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: poolOptions.max,
    connectionTimeoutMillis: 10_000,
    // No query in this app should take seconds; fail instead of piling up.
    statement_timeout: 10_000,
  });
  pool.on("error", (error) => console.error("postgres pool error:", error.message));

  const mailer = createMailer(config);
  const limiter = new RateLimiter(pool, config.secret);
  const auth = createAuth({ config, pool, mailer, limiter });
  return { config, pool, auth, mailer, limiter };
}
