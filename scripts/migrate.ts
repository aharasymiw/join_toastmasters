/**
 * Applies migrations/*.sql in filename order, once each.
 *
 *   node --env-file=.env scripts/migrate.ts
 *
 * Needs only DATABASE_URL. Safe to run on every deploy: applied files are
 * recorded in schema_migrations, each file runs in its own transaction, and an
 * advisory lock keeps two deploys from migrating at the same time.
 */
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const dir = join(import.meta.dirname, "..", "migrations");
const client = new pg.Client({ connectionString });
await client.connect();

try {
  await client.query("SELECT pg_advisory_lock(7201924)");
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
  const applied = new Set(
    (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map(
      (row) => row.name,
    ),
  );

  const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
  let count = 0;
  for (const name of files) {
    if (applied.has(name)) continue;
    const sql = await readFile(join(dir, name), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`Migration ${name} failed`, { cause: error });
    }
    console.log(`applied ${name}`);
    count += 1;
  }
  console.log(count === 0 ? "database is up to date" : `applied ${count} migration(s)`);
} finally {
  await client.query("SELECT pg_advisory_unlock(7201924)").catch(() => {});
  await client.end();
}
