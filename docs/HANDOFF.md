# Handoff notes

Status as of 2026-12-14. Update this file when something here changes.

This repository is public, so these notes leave out account ids, connection strings and
personal email addresses on purpose. Look those up in the service dashboards.

## What is live

| Piece           | State                                                                             |
| --------------- | --------------------------------------------------------------------------------- |
| Site            | https://join.evaluation.forum, served by the Worker `evaluation-forum-join`       |
| Database        | Neon project `join_toastmasters`: Postgres 17, `aws-us-west-2`, database `neondb` |
| Schema          | `migrations/001_init.sql` applied and recorded in `schema_migrations`             |
| Connection pool | Hyperdrive config `evaluation-forum-db`, caching disabled, SSL required           |
| Worker secrets  | `BETTER_AUTH_SECRET`, `RESEND_API_KEY` and `OFFICER_NOTIFY_EMAIL` are set         |
| Daily cleanup   | Cron trigger at 09:17 UTC purges expired drafts, sessions and codes               |
| Sending domain  | `evaluation.forum` verified in Resend; open and click tracking off                |
| Receiving       | Cloudflare Email Routing forwards `join@evaluation.forum` to the club's Gmail     |
| Other addresses | Rejected. The catch-all rule is off                                               |
| Gmail           | The club's Gmail account can send as `join@evaluation.forum` through Resend SMTP  |
| HTTPS           | "Always Use HTTPS" is on for the zone                                             |
| DMARC           | `v=DMARC1; p=none;`                                                               |

## Merged but not deployed yet

Merged in PR 1. Migrations 002 and 003 are already applied to production. Changes made to match Toastmasters' own Add Membership form, which a club officer fills in
from each application:

- Gender defaults to "Decline to respond", and the options follow Toastmasters' order.
- City and organization are limited to 35 characters and email to 100, like Toastmasters' form.
- A home number that matches the mobile number is refused.
- A new optional question asks who invited the applicant (the sponsor).
- **Officer page.** Anyone whose email is in `OFFICER_EMAILS` sees, after signing in with a
  code, every submitted application instead of the form. Each one is laid out in the order of
  Toastmasters' Add Membership form, with a plain-English copy button per answer (Toastmasters
  refuses accents and curly quotes; the original stays stored as typed). The officer
  countersigns there (typed name, a certification box, and the time are stored, once), so the
  application on file carries both signatures that Club Central asks the officer to confirm.
- The officer notification email links to the site. It still carries no personal details.

Still to do before or with the deploy: set the `OFFICER_EMAILS` Worker secret
(`vp exec wrangler secret put OFFICER_EMAILS`, or the dashboard: Settings, Variables and
Secrets, type Secret). `OFFICER_NOTIFY_EMAIL` is already set.

## Deploying

`.github/workflows/ci.yml` runs `vp check`, the tests and the build on every pull request.
A push to `main` runs them again, then `vp run migrate` against production, then
`vp run deploy`. It needs three GitHub Actions secrets: `CLOUDFLARE_API_TOKEN` (an account
token with "Edit Cloudflare Workers"), `CLOUDFLARE_ACCOUNT_ID`, and `DATABASE_URL` (Neon's
direct, unpooled connection string, because the migrate script takes an advisory lock).
Worker secrets such as `OFFICER_EMAILS` are still set in Cloudflare, not in GitHub.

## What has been tested

- Unit tests (50), lint, format and type-check pass.
- The whole flow was exercised in a headless browser against a local Postgres: sign-in,
  autosave, reload, save for later, clear, submit, and returning after submission. A phone-width
  layout was included.
- The same API flow passed under the local Workers runtime (`vp run preview:worker`).
- On production: the page loads with its security headers, HTTP redirects to HTTPS, health and
  session calls succeed, requests with a missing or foreign origin are refused, and a write
  reached Neon through Hyperdrive.

## What has not been tested

- **A real sign-in and submission on production.** When these notes were written, no real code
  email had been requested, so the first real Resend send from the app was still unconfirmed.
  The owner planned to do one full pass by hand: request a code, save, return, submit, then
  reply to the confirmation email and see the reply arrive in the club inbox.
- The path where a code is killed after 5 wrong guesses was confirmed locally, not on production.

## Open decisions for the owner

- **Tax table.** `src/shared/tax.ts` is an estimate: state-level rates only, with the new member
  fee taxed in CO, HI, LA, PA, TX and WA and dues taxed nowhere. Toastmasters' own per-state
  list could not be read automatically. Either verify it with Toastmasters or keep it labelled
  as an estimate. The form and the confirmation email both call it an estimate.
- **Retention.** Submitted applications are kept forever. Pick a period.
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
