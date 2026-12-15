# Evaluation Forum — membership application

The site at **join.evaluation.forum**. A prospective member confirms their email with a
one-time code, fills out the Toastmasters membership application (pages 1–2 of Item 800),
and submits it. They can stop partway; an unsent application is kept for 30 days.

- **Frontend:** React single-page app, built with Vite+ (`vp`).
- **Backend:** Hono, with better-auth (email one-time codes) and `pg` for Postgres.
- **Email:** Resend.
- **Hosting:** Cloudflare Workers + Hyperdrive, with Postgres hosted elsewhere (e.g. Neon).
  The same app also runs as an ordinary Node server (`src/server/node.ts`), which is what
  local development uses.

## Run it locally

You need Node 24+, `vp`, and a Postgres database.

```sh
cp .env.example .env          # then set DATABASE_URL and BETTER_AUTH_SECRET
vp install
vp run migrate                # creates the tables
vp run dev:api                # API on http://localhost:8787  (terminal 1)
vp dev                        # site on http://localhost:5173 (terminal 2)
```

With `RESEND_API_KEY` blank, nothing is emailed: sign-in codes and confirmation emails are
printed in the `dev:api` terminal.

| Command                 | What it does                                                  |
| ----------------------- | ------------------------------------------------------------- |
| `vp run test`           | Unit tests (fees, validation, emails, IP handling)            |
| `vp check`              | Format, lint and type-check                                   |
| `vp run build`          | Type-check, then build the SPA into `dist/client`             |
| `vp run start`          | Serve API + built SPA from Node on `PORT`                     |
| `vp run preview:worker` | Run the real Workers runtime locally on http://localhost:8788 |

`preview:worker` needs a `.dev.vars` file (git-ignored) and a local database string:

```sh
printf 'NODE_ENV=development\nAPP_URL=http://localhost:8788\nBETTER_AUTH_SECRET=%s\n' "$(openssl rand -base64 48)" > .dev.vars
export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE="postgres://user:password@127.0.0.1:5432/signup_dev"
vp run build && vp run preview:worker
```

## Where things are

```
migrations/            SQL, applied in order by scripts/migrate.ts
src/shared/            Used by both browser and server
  schema.ts            Every validation rule (Zod)
  fees.ts              Dues, fees, totals: the only place money is computed
  tax.ts               Sales tax table  ← VERIFY BEFORE LAUNCH (see below)
src/server/
  app.ts               Routes, CSRF check, security headers, rate-limit calls
  auth.ts              better-auth: code length, lifetime, attempts, sessions
  rate-limit.ts        All limits (RULES) and the Postgres-backed limiter
  applications.ts      Every SQL statement for applications; 30-day expiry; purge
  email.ts             Resend + the three email templates
  node.ts / worker.ts  The two entry points (Node / Cloudflare Workers)
src/client/            The React app
public/_headers        Security headers for static files on Cloudflare
wrangler.jsonc         Cloudflare deployment config
```

## Deploying to Cloudflare

One-time setup:

1. **Postgres.** Create a database (Neon's free plan is enough to start), in a US region.
   Run the migrations against it from your machine:
   `DATABASE_URL="postgres://…" vp run migrate`
2. **Hyperdrive.** Create the connection pool **with caching off** — Hyperdrive caches
   `SELECT`s for up to a minute by default, which would serve stale sessions and drafts:
   ```sh
   vp exec wrangler hyperdrive create evaluation-forum-db \
     --connection-string="postgres://…" --caching-disabled
   ```
   Paste the id it prints into `wrangler.jsonc` (`hyperdrive[0].id`).
3. **Resend.** Verify a sending domain (e.g. `evaluation.forum`) in Resend and add the
   SPF/DKIM/DMARC records it gives you in Cloudflare DNS. Create an API key limited to
   sending. Make sure `EMAIL_FROM` in `wrangler.jsonc` is on that domain.
4. **Secrets.**
   ```sh
   openssl rand -base64 48 | vp exec wrangler secret put BETTER_AUTH_SECRET
   vp exec wrangler secret put RESEND_API_KEY
   vp exec wrangler secret put OFFICER_EMAILS        # officers' addresses, comma-separated
   vp exec wrangler secret put OFFICER_NOTIFY_EMAIL  # who hears about new applications
   ```
   In the dashboard, add these as Type **Secret**, never **Text**. The automatic deploy
   checks all four are set before it does anything, and stops if one is missing.
5. **Backup bucket.** Turn on R2 in the Cloudflare dashboard, then create the private bucket
   the daily backup writes to, and have it delete files after 90 days:
   ```sh
   vp exec wrangler r2 bucket create evaluation-forum-backups
   vp exec wrangler r2 bucket lifecycle add evaluation-forum-backups \
     --name expire-after-90-days --expire-days 90
   ```
   Never give the bucket a public address or a custom domain. A deploy fails until the
   bucket exists.
6. **Deploy:** `vp run deploy`. The `routes` entry attaches `join.evaluation.forum`.

After that, deploys are automatic: `.github/workflows/ci.yml` checks every pull request,
and each push to `main` (a merged PR) is checked again, has its new migrations applied, and
is deployed. It needs three GitHub Actions secrets, listed at the top of that file.

Recommended Cloudflare dashboard settings: "Always Use HTTPS" on; Minimum TLS Version 1.2
(not 1.3: see "Old browsers and TLS" below); DNSSEC on; a WAF rate-limiting rule on
`/api/auth/*` as an outer layer; Bot Fight Mode on.

Later schema changes: add `migrations/00N_name.sql` and merge. The workflow migrates
before it deploys. Keep migrations additive (new columns, new tables) so the code that is
still live keeps working while it runs.

## Backups

Submitted applications are the one thing here that cannot be recreated, so there are two
copies besides the live database:

- **Neon's history.** Neon can restore the whole database to any moment in its history
  window. On the free plan that window is 6 hours, so it only helps with a mistake caught
  the same day.
- **A daily file outside Neon.** Each day at 09:17 UTC the Worker writes every submitted
  application, and the account rows they belong to, to the private R2 bucket
  `evaluation-forum-backups` as `applications/YYYY-MM-DD.json` (`src/server/backup.ts`).
  Every file is complete on its own. Drafts, sessions and codes are left out. If the copy
  fails, the Worker reports it to Sentry.

The files hold applicants' personal details. Keep the bucket private. Files are deleted
after 90 days, which also means an application removed on purpose lives on in the backups
for up to 90 days.

To put applications back, download the newest good file and run the restore script. It only
adds rows that are missing and never changes one that is still there:

```sh
vp exec wrangler r2 object get evaluation-forum-backups/applications/2026-12-15.json \
  --file backup.json
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/restore-applications.sql
```

## Sales tax: read this before launch

`src/shared/tax.ts` holds the table used to estimate line 3 (sales tax). It is a **seed, not
verified data**:

- Rates are **state-level only**. City, county and district taxes are not included, so the
  estimate is low wherever local tax applies.
- Which states tax the new member fee (currently CO, HI, LA, PA, TX, WA) and membership dues
  (currently none) is a best-knowledge guess. Toastmasters International publishes the real
  list as an interactive map that could not be read automatically:
  https://www.toastmasters.org/membership/leadership/tax-and-legal-resources/tax-rates
- The app labels the figure "Estimated sales tax" and tells the applicant that Toastmasters
  International sets the final amount. Keep that wording unless the table is verified.

Update the table (and `TAX_TABLE_VERSION`, which is stored with every submission), then run
`vp run test`.

## Security model, briefly

- **Sign-in:** 6-digit code, emailed; stored hashed; dies after 10 minutes, 5 wrong tries, or
  first use; a new request replaces it. No passwords exist.
- **Rate limits** (`RULES` in `rate-limit.ts`): per email and per IP on sending and checking
  codes, per user on saving and submitting, and a per-IP ceiling on the whole API. Stored in
  Postgres, keyed by HMAC, so limits hold across Workers and no email/IP is stored readable.
- **Sessions:** HttpOnly, SameSite=Strict, Secure cookie; ends after an hour idle. The session
  token never reaches JavaScript.
- **CSRF:** every state-changing request must carry our own `Origin` and be JSON.
- **Old browsers and TLS:** the zone accepts TLS 1.2 and 1.3. The page itself is public, and
  a browser too old to run the form shows a plain message with the club's email address
  (`index.html`; no script involved). Everything under `/api` refuses anything below
  TLS 1.3, using the version Cloudflare reports for the connection, so sign-in codes and
  applications only travel over 1.3. Raising the zone minimum to 1.3 would hide that message
  from the oldest devices. The form needs a browser from about 2022 or later.
- **XSS:** React escapes all output; a strict Content-Security-Policy allows scripts, styles
  and fonts only from the site itself; emails escape every interpolated value.
- **SQL injection:** every value is a bound parameter; column names come from a fixed list.
- **Validation:** the same Zod schemas run in the browser (for feedback) and on the server
  (as the gate). Unknown fields are rejected. Fees are always recomputed on the server.
  The database repeats the important rules as `CHECK` constraints.
- **Data lifetime:** unsent applications are deleted 30 days after their last save; expired
  sessions and codes are purged daily; people who verified an email but have no application
  are removed after 30 days. **Submitted applications are kept until you delete them.**

## Reading submitted applications

Club officers named in `OFFICER_EMAILS` sign in at the site with an emailed code and get the
officer page: every submitted application in Toastmasters' Add Membership order, with
plain-English copy buttons and a countersignature. For anything else, query the database:

```sql
SELECT submitted_at, first_name, last_name, email, mobile_phone, membership_type, sponsor_name,
       total_international_cents / 100.0 AS total_usd
  FROM application
 WHERE status = 'submitted'
 ORDER BY submitted_at DESC;
```

## License

The code is released under the [MIT License](LICENSE).

That license does not cover Toastmasters International's own material. The
Member's Agreement and Release, A Toastmaster's Promise, the fee descriptions
and the other wording taken from the Toastmasters membership application
(Item 800) belong to Toastmasters International and are reproduced here only so
a club can collect its own applications. This project is not affiliated with or
endorsed by Toastmasters International.
