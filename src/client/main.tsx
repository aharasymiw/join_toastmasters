import "./instrument.ts";
import "@fontsource-variable/montserrat/wght.css";
import "@fontsource-variable/source-sans-3/wght.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import * as Sentry from "@sentry/react";

const container = document.getElementById("app");

if (!container) throw new Error("#app is missing from index.html");

// Browsers from about 2020 and 2021 can load this file but lack things the form
// uses later (Object.hasOwn in the state lookup, <dialog> for confirmations).
// Starting there would break part-way through an application, so leave the
// "newer browser" message from index.html in place and show it at once.
const canRunTheForm =
  typeof Object.hasOwn === "function" &&
  typeof HTMLDialogElement === "function" &&
  typeof HTMLDialogElement.prototype.showModal === "function";

if (canRunTheForm) {
  const root = createRoot(container, {
    // Called when an error is thrown and not caught by an ErrorBoundary.
    onUncaughtError: Sentry.reactErrorHandler((error, errorInfo) => {
      console.warn("Uncaught error", error, errorInfo.componentStack);
    }),
    // Called when React catches an error in an ErrorBoundary.
    onCaughtError: Sentry.reactErrorHandler(),
    // Called when React automatically recovers from errors.
    onRecoverableError: Sentry.reactErrorHandler(),
  });

  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
} else {
  document.getElementById("too-old")?.classList.add("too-old-now");
}
