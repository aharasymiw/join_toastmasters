import * as Sentry from "@sentry/react";
Sentry.init({
  dsn: "https://d4b34a647765e984daa1bffce91452d6@o4512579525083136.ingest.us.sentry.io/4512579946479616",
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
