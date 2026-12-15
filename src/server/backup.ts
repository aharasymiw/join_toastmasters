import type { Pool } from "pg";

/**
 * A second copy of the submitted applications, outside the database.
 *
 * Once a day the Worker writes every submitted application, and the account
 * rows they belong to, as one JSON file into a private storage bucket. Each
 * day gets its own file, so a bad day in the database does not overwrite the
 * good copy from the day before. Restoring is described in README.md.
 */

/** The part of an R2 bucket this needs, so tests can pass a stand-in. */
export interface BackupStore {
  put(
    key: string,
    body: string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
}

export interface BackupResult {
  key: string;
  applications: number;
  bytes: number;
}

/** applications/2026-12-15.json, by the UTC date. */
export function backupKey(now: Date): string {
  return `applications/${now.toISOString().slice(0, 10)}.json`;
}

export async function exportSubmitted(
  pool: Pool,
  store: BackupStore,
  now: Date,
): Promise<BackupResult> {
  // Postgres writes the JSON itself, so every value is exactly what a restore
  // with jsonb_populate_recordset reads back: no dates or numbers pass through
  // JavaScript on the way.
  const { rows } = await pool.query<{ body: string; applications: number }>(
    `SELECT jsonb_build_object(
              'exportedAt', to_jsonb(now()),
              'migrations', (SELECT COALESCE(jsonb_agg(name ORDER BY name), '[]'::jsonb)
                               FROM schema_migrations),
              'users', (SELECT COALESCE(jsonb_agg(to_jsonb(u) ORDER BY u."id"), '[]'::jsonb)
                          FROM "user" u
                         WHERE EXISTS (SELECT 1 FROM application a
                                        WHERE a.user_id = u."id" AND a.status = 'submitted')),
              'applications', (SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.submitted_at, a.id),
                                               '[]'::jsonb)
                                 FROM application a
                                WHERE a.status = 'submitted')
            )::text AS body,
            (SELECT count(*)::int FROM application WHERE status = 'submitted') AS applications`,
  );
  const row = rows[0];
  if (!row) throw new Error("the export query returned nothing");

  const key = backupKey(now);
  await store.put(key, row.body, { httpMetadata: { contentType: "application/json" } });
  return {
    key,
    applications: row.applications,
    bytes: new TextEncoder().encode(row.body).length,
  };
}
