# Handoff notes

Status as of 2026-12-15. Update this file when something here changes.

This repository is public, so these notes leave out account ids, connection strings and
personal email addresses on purpose. Look those up in the service dashboards.

## What is live

| Piece            | State                                                                                                                                                                |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Site             | https://join.evaluation.forum, served by the Worker `evaluation-forum-join`                                                                                          |
| Database         | Neon project `join_toastmasters`: Postgres 18, `aws-us-west-2`, database `neondb`                                                                                    |
| Schema           | `migrations/001` to `003` applied and recorded in `schema_migrations`                                                                                                |
| Connection pool  | Hyperdrive config `evaluation-forum-db`, caching disabled, SSL required                                                                                              |
| Worker secrets   | `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `OFFICER_NOTIFY_EMAIL` and `OFFICER_EMAILS` are set                                                                          |
| Deploys          | Automatic: every merge to `main` checks, migrates and deploys (see Deploying)                                                                                        |
| Error monitoring | Sentry, errors only: `@sentry/react` in the browser, `@sentry/cloudflare` in the Worker (`SENTRY_DSN` in `wrangler.jsonc` vars). The CSP allows Sentry's ingest host |
| Daily job        | Cron trigger at 09:17 UTC copies submitted applications to the private R2 bucket `evaluation-forum-backups`, then purges expired drafts, sessions and codes          |
| Sending domain   | `evaluation.forum` verified in Resend; open and click tracking off                                                                                                   |
| Receiving        | Cloudflare Email Routing forwards `join@evaluation.forum` to the club's Gmail                                                                                        |
| Other addresses  | Rejected. The catch-all rule is off                                                                                                                                  |
| Gmail            | The club's Gmail account can send as `join@evaluation.forum` through Resend SMTP                                                                                     |
| HTTPS            | "Always Use HTTPS" is on for the zone                                                                                                                                |
| TLS              | Zone minimum is TLS 1.2. `/api` refuses anything below 1.3 (in the Worker); the page still loads on 1.2 so old browsers can read the "newer browser" message         |
| DNSSEC           | On since 2026-12-15 (Cloudflare is also the registrar)                                                                                                               |
| DMARC            | `v=DMARC1; p=none;`                                                                                                                                                  |

## Officer page and form changes (live since 2026-12-15)

PR 1 brought the form in line with Toastmasters' own Add Membership form, which a club officer
fills in from each application:

- Gender defaults to "Decline to respond", and the options follow Toastmasters' order.
- City and organization are limited to 35 characters and email to 100, like Toastmasters' form.
- A home number that matches the mobile number is refused.
- An optional question asks who invited the applicant (the sponsor).
- **Officer page.** Anyone whose email is in `OFFICER_EMAILS` sees, after signing in with a
  code, every submitted application instead of the form. Each one is laid out in the order of
  Toastmasters' Add Membership form, with a plain-English copy button per answer (Toastmasters
  refuses accents and curly quotes; the original stays stored as typed). The officer
  countersigns there (typed name, a certification box, and the time are stored, once), so the
  application on file carries both signatures that Club Central asks the officer to confirm.
  An officer's address can't also apply: the officer page replaces the form for it.
- The officer notification email links to the site. It still carries no personal details.

## Deploying

`.github/workflows/ci.yml` runs `vp check`, the tests and the build on every pull request.
A push to `main` runs them again, then `vp run migrate` against production, then
`vp run deploy`. It needs three GitHub Actions secrets: `CLOUDFLARE_API_TOKEN` (an account
token with "Edit Cloudflare Workers"), `CLOUDFLARE_ACCOUNT_ID`, and `DATABASE_URL` (Neon's
direct, unpooled connection string, because the migrate script takes an advisory lock).
Worker secrets such as `OFFICER_EMAILS` are still set in Cloudflare, not in GitHub. Set
them as Type **Secret**: a plain-text variable added in the dashboard was once erased by a
deploy. Two guards now stop a repeat. `keep_vars: true` in `wrangler.jsonc` keeps dashboard
variables, and the deploy job runs `scripts/check-worker-secrets.ts` first, which fails the
deploy and names any of the four required secrets that is missing. A new required secret
must be added to the list in that script.

**Merging a pull request into `main` deploys it to production.** The first automatic deploy
ran on 2026-12-15 and passed.

`main` is protected, for the owner too: changes arrive by pull request, and the `check` job
must pass before the merge button works. No approving review is needed. Direct pushes and
force pushes to `main` are refused. The `production` environment, which holds the three
deploy secrets, only accepts runs from `main`. In an emergency the protection can be switched
off under Settings → Branches.

## Versions

Checked 2026-12-15. With Vite+ moved to 1.10, every npm package was on its latest stable release.

- **Postgres 18 on Neon.** Moved from 17 on 2026-12-14 by creating a new Neon project and
  running the migrations; the test data was discarded on purpose. Neon cannot upgrade a project
  in place. Neon also offers Postgres 19, but Hyperdrive's documentation listed support only up to
  18.x at the time. Check that list before moving to 19.
- **Node 24** for local work and CI (`engines`, the workflow, README and CLAUDE.md all say 24).
  Node 26 became the active LTS in October 2026 and Node 24 is in maintenance. Production runs
  on Workers, so this only affects development, CI and the migrate script. Move all of those
  together if you move.
- **pnpm 12** waits a day before it installs a release (a supply-chain safeguard), so a package
  published in the last 24 hours won't show as outdated yet.

## What has been tested

- Unit tests (112), lint, format and type-check pass.
- The officer page's gate is tested through the real routes (`tests/officer-gate.test.ts`):
  signed-out visitors, applicants and near-miss addresses are refused before anything is read,
  and a countersignature records the signed-in officer once. The database is a stand-in in
  those tests, so they do not prove what the SQL itself returns.
- The "newer browser" message was checked in headless Chrome against three copies of the
  built site: a normal one (the message never shows), one whose script cannot be read (the
  message shows after 4 seconds), and one missing a feature the form needs (it shows at once).
  The TLS rule for `/api` is unit-tested (`tests/tls-gate.test.ts`).
- The whole flow was exercised in a headless browser against a local Postgres: sign-in,
  autosave, reload, save for later, clear, submit, and returning after submission. A phone-width
  layout was included.
- The same API flow passed under the local Workers runtime (`vp run preview:worker`).
- The daily backup was run in the local Workers runtime against a local Postgres: it wrote
  the file to local bucket storage, then the cleanup ran. A local database was then emptied
  and restored from a backup file with `scripts/restore-applications.sql`; every row came
  back identical, and a second run changed nothing.
- On production: the page loads with its security headers, HTTP redirects to HTTPS, health and
  session calls succeed, requests with a missing or foreign origin are refused, and a write
  reached Neon through Hyperdrive.

## What has not been tested

- **Replying to the confirmation email.** The owner has signed in, saved and submitted on
  production, and the code and confirmation emails arrived. Still to check by hand: reply to a
  confirmation email and see the reply arrive in the club inbox.
- The path where a code is killed after 5 wrong guesses was confirmed locally, not on production.
- **A restore from the real bucket.** The backup and the restore were tested locally. Once a
  few real files exist, download one and restore it into a scratch database to be sure.
- **A missed backup.** A backup that fails is reported to Sentry. One that never runs (the
  cron stops, the Worker is not deployed) is not noticed by anything.
- **Real old browsers.** The form is built for browsers from spring 2023 on and should run
  in ones from about 2022 (Chrome 93, Firefox 98, Safari 15.4). That floor comes from reading
  the built files, not from trying old devices.

## Open decisions for the owner

- **Tax table.** `src/shared/tax.ts` is an estimate: state-level rates only, with the new member
  fee taxed in CO, HI, LA, PA, TX and WA and dues taxed nowhere. Toastmasters' own per-state
  list could not be read automatically. Either verify it with Toastmasters or keep it labelled
  as an estimate. The form and the confirmation email both call it an estimate.
- **Retention.** Submitted applications are kept forever. Pick a period. Backup files are
  deleted after 90 days (a rule on the R2 bucket); keep that in step with whatever is chosen.
- **Time zone.** The dues month rolls over in `America/Denver`. Confirm the club's zone and set
  `APP_TIME_ZONE` if it differs.
- **Workers plan.** The paid plan ($5 a month) is recommended, because the free plan's CPU limit
  is tight for sign-in work. Confirm which plan the account is on.

## Things worth doing later

- Tighten DMARC from `p=none` to `p=quarantine` once mail has flowed cleanly for a while.
- Add a Cloudflare WAF rate-limiting rule on `/api/auth/*` as an outer layer, and turn on Bot
  Fight Mode.
- Watch Resend's free-plan limits: 100 emails a day and 3,000 a month, shared between the app
  and anything sent by hand from Gmail as `join@`.
- Neon's free plan keeps 6 hours of history and has no scheduled snapshots. A paid plan
  (Launch, pay for what is used) gives up to 7 days and daily snapshots.
- Neon's free plan sleeps after a few idle minutes, so the first request after a quiet spell
  takes a second or so longer.

## Picking this up on another machine

1. Install Node 24 or newer and Vite+ (`vp`), then run `vp install`.
2. `vp check` and `vp run test` work straight away. Neither needs a database or any secret.
3. To run the app, you need a Postgres database of your own:
   - copy `.env.example` to `.env`, set `DATABASE_URL` and a `BETTER_AUTH_SECRET` of 32 or more
     characters
   - `vp run migrate`
   - `vp run dev:api` in one terminal and `vp dev` in another
   - leave `RESEND_API_KEY` blank and sign-in codes are printed in the API terminal
4. `.env` and `.dev.vars` are git-ignored and do not travel with the repository.

Access that a new machine or a cloud session will not have until it is granted:

- **Deploying** happens in GitHub Actions on merge to `main`. A manual deploy needs a
  Cloudflare login (`vp exec wrangler login`) or a `CLOUDFLARE_API_TOKEN` with Workers access.
- **Production data** is reached through the Neon console or a Neon connector. Do not put the
  production connection string in a file in this repository.
- **Email settings** are in the Resend and Cloudflare dashboards.
- **Schema changes** need the production connection string to run `vp run migrate`, or can be
  applied through the Neon console. Either way, add a row to `schema_migrations` so the script
  does not apply the file twice.
