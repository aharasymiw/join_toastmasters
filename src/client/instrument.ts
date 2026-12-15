import * as Sentry from "@sentry/react";
Sentry.init({
  dsn: "https://b89eec1b739d7db610b2f1e55d9f0e52@o87286.ingest.us.sentry.io/4510034993545216",
  // integrations: [
  //   // enables automatic instrumentation
  //   Sentry.browserTracingIntegration(),
  //   // enables Session Replay
  //   Sentry.replayIntegration(),
  //   // enables the User Feedback Widget
  //   Sentry.feedbackIntegration({
  //     // Additional integration configuration goes in here
  //     colorScheme: "system",
  //   }),
  // ],
  // // Enables Tracing.
  // // Set to 1.0 to capture 100% of spans for tracing.
  // // We recommend reducing this value in production.
  // tracesSampleRate: 1.0,
  // // Set trace propagation targets for your API requests
  // tracePropagationTargets: [/^\//, /^https:\/\/yourserver\.io\/api/],
  // // Capture replays for 10% of all sessions,
  // // plus for 100% of sessions with an error
  // // Requires Sentry.replayIntegration()
  // replaysSessionSampleRate: 0.1,
  // replaysOnErrorSampleRate: 1.0,
});
