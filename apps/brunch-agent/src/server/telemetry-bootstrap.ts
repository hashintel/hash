/**
 * Side-effect entry the application module imports first, so the exporters
 * exist by the time Flue asks the OpenTelemetry globals for its tracer and
 * meter.
 */

import { configureErrorRendering } from "@flue/runtime/internal";

import { installBrunchTelemetry } from "./telemetry.ts";

// Flue resets its process-wide dev flag when the previous Vite runtime closes.
// Restore keyed-instrumentation replacement before this module re-evaluates.
if (process.env.NODE_ENV === "development")
  configureErrorRendering({ devMode: true });

// Awaited so an unreachable development collector is dropped before Flue
// reads the OpenTelemetry globals; `db.ts` already awaits at module level.
const telemetry = await installBrunchTelemetry();

/**
 * Flushes and shuts the exporters down. The Postgres runner's close hook calls
 * it during a normal shutdown; a failed startup calls it before the process
 * exits.
 */
export const shutdownBrunchTelemetry = (): Promise<void> =>
  telemetry.shutdown();

/**
 * Sends the spans, metrics and log records the exporters hold and leaves them
 * running. The SQLite store's close calls it: when a source change reloads the
 * dev app, Flue closes that store while the server, and its exporters, run on.
 */
export const flushBrunchTelemetry = (): Promise<void> => telemetry.flush();
