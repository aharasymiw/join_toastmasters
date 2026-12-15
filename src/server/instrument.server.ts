import { defineCloudflareOptions } from "@sentry/cloudflare";
export default defineCloudflareOptions((env) => ({
  dsn: "https://b89eec1b739d7db610b2f1e55d9f0e52@o87286.ingest.us.sentry.io/4510034993545216",
  // Enables Tracing.
  // Set to 1.0 to capture 100% of spans for tracing.
  // We recommend reducing this value in production.
  // tracesSampleRate: 1.0,
}));
