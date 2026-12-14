/**
 * Prints the SQL better-auth wants for its own tables, given our auth config.
 * Run after upgrading better-auth or changing auth.ts, and turn any difference
 * into a new file in migrations/:
 *
 *   node --env-file=.env scripts/print-auth-schema.ts
 */
import { getMigrations } from "better-auth/db/migration";
import pg from "pg";
import { createAuth } from "../src/server/auth.ts";
import { loadConfig } from "../src/server/config.ts";
import { createMailer } from "../src/server/email.ts";
import { RateLimiter } from "../src/server/rate-limit.ts";

const config = loadConfig(process.env);
const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 1 });
const auth = createAuth({
  config,
  pool,
  mailer: createMailer(config),
  limiter: new RateLimiter(pool, config.secret),
});
const { compileMigrations } = await getMigrations(auth.options);
const sql = await compileMigrations();
console.log(sql || "-- better-auth tables are up to date");
await pool.end();
