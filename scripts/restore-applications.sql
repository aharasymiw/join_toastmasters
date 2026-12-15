-- Put submitted applications back from a daily backup file (see "Backups" in
-- README.md). Run it with psql from the folder that holds backup.json:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/restore-applications.sql
--
-- It only adds what is missing. Rows that are still in the database are left
-- exactly as they are, so running it twice, or against a database that lost
-- only some applications, is safe. It runs in one transaction: all or nothing.
--
-- The database should be on the migrations the file lists under "migrations".
-- A column added since the backup comes back empty for the restored rows.
\set content `cat backup.json`
BEGIN;
INSERT INTO "user"
  SELECT * FROM jsonb_populate_recordset(null::"user", :'content'::jsonb -> 'users')
  ON CONFLICT DO NOTHING;
INSERT INTO application
  SELECT * FROM jsonb_populate_recordset(null::application, :'content'::jsonb -> 'applications')
  ON CONFLICT DO NOTHING;
COMMIT;
