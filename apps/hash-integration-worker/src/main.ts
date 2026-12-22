// Must be the first import so OTEL auto-instrumentations can patch
// http / grpc / Sentry's own monkey-patches before they apply.
import { otelSetup } from "./instrument.js"; // oxfmt-ignore

import * as Sentry from "@sentry/node";

import { sentryDataCollectionWithoutDefaultPii } from "@local/hash-isomorphic-utils/sentry-data-collection";

Sentry.init({
  dsn: process.env.HASH_TEMPORAL_WORKER_INTEGRATION_SENTRY_DSN,
  enabled: !!process.env.HASH_TEMPORAL_WORKER_INTEGRATION_SENTRY_DSN,
  environment:
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    process.env.SENTRY_ENVIRONMENT ||
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    process.env.ENVIRONMENT ||
    (process.env.NODE_ENV === "production" ? "production" : "development"),
  attachStacktrace: false,
  dataCollection: sentryDataCollectionWithoutDefaultPii,
  traceLifecycle: "static",
  // With our OpenTelemetry provider registered, spans belong to it: Sentry
  // tracing stays off so Sentry sends no spans of its own, and errors attach
  // to the active OpenTelemetry span. Without it, Sentry sets up a provider so
  // spans created through `@opentelemetry/api` reach Sentry.
  ...(otelSetup
    ? { integrations: [Sentry.openTelemetryIntegration()] }
    : {
        enableOpenTelemetrySetup: true,
        tracesSampleRate: process.env.NODE_ENV === "production" ? 1.0 : 0,
      }),
});

import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { config } from "dotenv-flow";

import { createGraphClient } from "@local/hash-backend-utils/create-graph-client";
import { getRequiredEnv } from "@local/hash-backend-utils/environment";
import { createCommonFlowActivities } from "@local/hash-backend-utils/flows";
import { Logger } from "@local/hash-backend-utils/logger";
import { runWorker } from "@local/hash-backend-utils/temporal/worker-bootstrap";
import { createVaultClient } from "@local/hash-backend-utils/vault";

import { createFlowActivities } from "./activities/flow-activities.js";
import * as workflows from "./workflows.js";

import type { WorkflowTypeMap } from "@local/hash-backend-utils/temporal-integration-workflow-types";
import type { WorkflowSource } from "@local/hash-backend-utils/temporal/worker-bootstrap";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const require = createRequire(import.meta.url);

// Ensures that all functions defined in WorkflowTypeMap are exported from the
// workflows file. They must be individually exported, and it's impossible to
// check completeness of exports in the file itself.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const exportMap: WorkflowTypeMap = workflows;

export const monorepoRootDir = path.resolve(__dirname, "../../..");

config({ silent: true, path: monorepoRootDir });

export const logger = new Logger({
  environment: process.env.NODE_ENV as "development" | "production" | "test",
  serviceName: "integration-worker",
});

const workflowSource: WorkflowSource =
  process.env.NODE_ENV === "production"
    ? {
        kind: "bundle",
        bundle: { codePath: require.resolve("../dist/workflow-bundle.js") },
      }
    : { kind: "path", workflowsPath: require.resolve("./workflows") };

async function run() {
  const graphApiClient = createGraphClient(logger, {
    host: getRequiredEnv("HASH_GRAPH_HTTP_HOST"),
    port: parseInt(getRequiredEnv("HASH_GRAPH_HTTP_PORT"), 10),
  });

  /*
   * Optional: without Vault the worker still runs, but steps that need a credential a user connected fail, saying
   * so.
   */
  const vaultClient = await createVaultClient({ logger });

  await runWorker({
    serviceName: "integration worker",
    taskQueue: "integration",
    healthCheckPort: 4300,
    activities: {
      ...createFlowActivities({ graphApiClient, vaultClient }),
      ...createCommonFlowActivities({ graphApiClient }),
    },
    workflowSource,
    otelSetup,
    logger,
  });
}

run().catch((error: unknown) => {
  logger.error("Error running worker", { error });
  process.exit(1);
});
