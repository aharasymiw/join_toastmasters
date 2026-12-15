/**
 * Fails when a secret the Worker needs is not set on Cloudflare.
 *
 *   wrangler secret list --format json | node scripts/check-worker-secrets.ts
 *
 * The deploy workflow runs this before migrating and deploying. Settings
 * must be Secrets, not plain-text variables: every deploy replaces plain-text
 * variables with the `vars` in wrangler.jsonc, but never touches secrets.
 * A plain-text OFFICER_EMAILS set in the dashboard was erased that way once.
 */
import { stdin } from "node:process";

const REQUIRED = [
  "BETTER_AUTH_SECRET",
  "RESEND_API_KEY",
  // Who sees the officer page instead of the applicant form.
  "OFFICER_EMAILS",
  // Who gets the "new application" alert.
  "OFFICER_NOTIFY_EMAIL",
];

let input = "";
for await (const chunk of stdin) input += chunk;

let names: string[];
try {
  // Anything Wrangler prints before the JSON (a banner, a warning) is skipped.
  const start = input.indexOf("[");
  const parsed: unknown = JSON.parse(start === -1 ? input : input.slice(start));
  if (!Array.isArray(parsed)) throw new Error("not a list");
  names = parsed.map((entry: { name?: unknown }) => String(entry?.name));
} catch {
  console.error("Could not read the secret list from Wrangler. Its output was:");
  console.error(input.slice(0, 2000));
  process.exit(1);
}

const missing = REQUIRED.filter((name) => !names.includes(name));
if (missing.length > 0) {
  console.error(`Missing Worker secrets: ${missing.join(", ")}`);
  console.error(
    "Add each one in Cloudflare (Workers & Pages → evaluation-forum-join → Settings → " +
      "Variables and Secrets) with Type: Secret, not Text, then re-run this workflow.",
  );
  process.exit(1);
}
console.log(`All ${REQUIRED.length} required Worker secrets are set.`);
