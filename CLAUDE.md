# Evaluation Forum membership application

Online membership application for a Toastmasters club, live at
https://join.evaluation.forum. People sign in with an emailed code, fill in a form based on
Toastmasters Item 800, and can save it for later or submit it.

- Setup, layout, deploy steps and the security model: [README.md](README.md)
- Current status, what is deployed and what is still open: [docs/HANDOFF.md](docs/HANDOFF.md).
  Read it at the start of a session and update it when something there changes.

## Working agreements

These come from the project owner.

- Use Vite+ (`vp`) for JavaScript and TypeScript tooling. Before reaching for another tool,
  check whether `vp` already does the job. No Homebrew, no MacPorts.
- Call out footguns as they come up. If a request looks like a mistake, warn, then do it anyway
  if the owner still wants it.
- If an explicit requirement seems better done differently, ask before building it the other
  way. Mentioning the change afterwards is not enough. Filling in something the owner did not
  specify is fine, as long as it is disclosed.
- Commit, push and deploy only when asked. Merging to `main` deploys (GitHub Actions), so
  merging counts as deploying. `main` is protected: work on a branch and open a pull request.
- This repository is public. Never commit secrets, connection strings, account ids or anyone's
  personal email address, and keep them out of these notes too.

## Commands

| Command                 | What it does                                             |
| ----------------------- | -------------------------------------------------------- |
| `vp install`            | Install dependencies                                     |
| `vp check`              | Format, lint and type-check                              |
| `vp fmt`                | Format                                                   |
| `vp run test`           | Unit tests. They need no database                        |
| `vp run build`          | Type-check, then build the SPA into `dist/client`        |
| `vp run dev:api`        | API on http://localhost:8787 (needs `.env` and Postgres) |
| `vp dev`                | SPA on http://localhost:5173, proxying `/api`            |
| `vp run preview:worker` | Real Workers runtime on http://localhost:8788            |
| `vp run migrate`        | Apply new files in `migrations/` to `DATABASE_URL`       |
| `vp run deploy`         | Build and deploy the Worker (production). Normally CI    |

Run `vp check` and `vp run test` before calling a change done.

## Easy to get wrong

- **Server TypeScript runs directly under Node 24** (type stripping). Imports need the `.ts`
  extension, and only erasable syntax works: no enums, no parameter properties.
- **`src/server/app.ts` must stay runtime-agnostic.** It runs on Node (`node.ts`) and on
  Cloudflare Workers (`worker.ts`). Node-only APIs belong in `node.ts`.
- **Never edit a migration that production has applied** (`001` to `004` so far). Schema
  changes go in a new `migrations/00N_name.sql`.
- **The database refuses to delete a submitted application** (`migrations/004`), to turn one
  back into a draft, or to `TRUNCATE` the table. A later migration or script that must do so
  has to run `SET LOCAL app.allow_submitted_delete = 'on'` in its transaction. Ask the owner
  first.
- **Hyperdrive caching must stay disabled.** With it on, sessions and drafts read stale for up
  to a minute.
- **Do not put `NODE_ENV` in `.env`.** Vite reads it and ships a development build of React.
- **Validation lives in `src/shared/schema.ts`** and is used by both the form and the server.
  Rules that span several fields go in `crossFieldIssues()`, not in a Zod `superRefine`, which
  is skipped while any single field is invalid.
- **Money is integer cents; tax rates are thousandths of a percent.** The server recomputes
  fees at submit time and stores a snapshot. Never trust amounts from the browser.
- **Every API request needs `Origin` equal to `APP_URL` and a JSON content type**, or the CSRF
  check returns 403 or 415. Remember this when testing with `curl`.
- **Tests import from `vite-plus/test`**, not from `vitest`.
- **The agreement text in `src/client/Agreement.tsx` is Toastmasters' wording, verbatim.**
  Do not reword it.
- **The state tax table in `src/shared/tax.ts` is an unverified estimate.** Bump
  `TAX_TABLE_VERSION` whenever it changes; the version is stored with each submission.

## Decisions already made

Do not reopen these unless the owner does.

- **Hosting:** Cloudflare Workers + Hyperdrive + Postgres on Neon. D1 and Cloudflare Containers
  were considered and declined.
- **Email:** everything uses `join@evaluation.forum`. The app sends through Resend. It is a
  mailbox someone reads, so the emails invite replies.
- **Submit button:** always enabled. An incomplete form lists what is missing and moves focus
  to the first problem. The owner approved this in place of a disabled button.
- **Club number and club city:** required fields that the applicant fills in.
- **Club dues and club new member fee:** fixed at 0 by config and shown greyed out.
- **Membership type:** defaults to New. The four history fields appear for any other type, and
  are required only for Transfer.
- **Drafts:** expire 30 days after the last save. The signature and the two agreement boxes
  are never saved in a draft.
- **TLS:** the zone minimum stays at 1.2 and `/api` alone requires 1.3. The club's audience
  includes old devices, and on 1.2 they can still read the "newer browser" message.
- **License:** MIT for the code. Toastmasters' text is theirs.
