import "@hashintel/petrinaut/styles.css";
import "@local/brand-fonts/hash-sans.css";
import "./app.css";
import "./sentry/instrument";
import * as Sentry from "@sentry/react";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { carryOverWalkthroughDismissal } from "./main/app/plugins/walkthrough/plugin/carry-over-dismissal";
import { router } from "./router";
import { SentryErrorTrackerProvider } from "./sentry/sentry-error-tracker-provider";
import { isTokenPlaygroundAvailable } from "./token-playground/boot";

carryOverWalkthroughDismissal();

if (isTokenPlaygroundAvailable()) {
  void import("./token-playground/mount").then(({ mountTokenPlayground }) =>
    mountTokenPlayground(),
  );
}

const root = createRoot(document.getElementById("root")!, {
  // Callback called when an error is thrown and not caught by an ErrorBoundary.
  onUncaughtError: Sentry.reactErrorHandler((error, errorInfo) => {
    // eslint-disable-next-line no-console
    console.warn("Uncaught error", error, errorInfo.componentStack);
  }),

  // Callback called when React catches an error in an ErrorBoundary.
  onCaughtError: Sentry.reactErrorHandler(),

  // Callback called when React automatically recovers from errors.
  onRecoverableError: Sentry.reactErrorHandler(),
});

root.render(
  <StrictMode>
    <SentryErrorTrackerProvider>
      <RouterProvider router={router} />
    </SentryErrorTrackerProvider>
  </StrictMode>,
);
