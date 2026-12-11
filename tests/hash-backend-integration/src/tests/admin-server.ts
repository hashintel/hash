import {
  ensureHashSystemAccountExists,
  systemAccountId,
} from "@apps/hash-api/src/graph/system-account";
import { Logger } from "@local/hash-backend-utils/logger";
import { StatusCode } from "@local/status";

import { createTestImpureGraphContext } from "./util";

import type { Status } from "@local/status";
import type { ErrorInfo } from "@local/status/type-defs/status-payloads/error-info";

type GraphStatus = Status<ErrorInfo>;

// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
const port = process.env.HASH_GRAPH_ADMIN_PORT || "4001";

const serviceSecret =
  process.env.HASH_GRAPH_SERVICE_SECRET ?? "hash-svc-local-dev-secret";

const logger = new Logger({
  environment: "test",
  level: "debug",
  serviceName: "integration-tests",
});

const secretHeaders = { Authorization: `HASH-Service ${serviceSecret}` };

/**
 * Headers naming the system machine as the acting actor.
 */
const actorHeaders = async () => {
  const context = createTestImpureGraphContext();

  await context.graphApi.seedSystemPolicies();
  await ensureHashSystemAccountExists({ logger, context });

  return {
    ...secretHeaders,
    "X-Authenticated-User-Actor-Id": systemAccountId,
  };
};

/**
 * Delete a user and all associated data (entities, Kratos identity, Hydra sessions, email subscriptions).
 *
 * Accepts either a user ID or an email address.
 */
export const deleteUser = async (
  params: { userId: string } | { email: string },
) => {
  const response = await fetch(`http://127.0.0.1:${port}/users/delete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(await actorHeaders()),
    },
    body: JSON.stringify(params),
  });

  const status = (await response.json()) as GraphStatus;
  if (status.code !== StatusCode.Ok) {
    throw new Error(`Could not delete user: ${JSON.stringify(status)}`);
  }
  return status;
};
