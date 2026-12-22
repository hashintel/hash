import { Context } from "@temporalio/activity";

import { getCustomerIoConnection } from "@local/hash-backend-utils/integrations/customer-io-integration";
import {
  createCustomerIoClient,
  CustomerIoRequestError,
} from "@local/hash-backend-utils/integrations/customer-io/client";
import { stringifyError } from "@local/hash-isomorphic-utils/stringify-error";
import { StatusCode } from "@local/status";

import { getFlowContext } from "../../shared/get-integration-flow-context.js";

import type { CustomerIoClient } from "@local/hash-backend-utils/integrations/customer-io/client";
import type { VaultClient } from "@local/hash-backend-utils/vault";
import type { GraphApi } from "@local/hash-graph-client";
import type { Status } from "@local/status";

/** What the Customer.io steps read the connection of the user a flow runs as with. */
export type CustomerIoServices = {
  graphApiClient: GraphApi;
  /** Absent on a worker without Vault, which can't read any user's connection. */
  vaultClient: VaultClient | undefined;
};

const failure = (code: StatusCode, message: string): Status<never> => ({
  code,
  message,
  contents: [],
});

/**
 * Runs `request` with a Customer.io client for the workspace the user the flow runs as connected, and returns the
 * outputs it makes. A missing or unreadable connection, or a failed request, fails the step with a message that reaches
 * everyone who can read the run, so the details of an unexpected error stay in the worker's logs.
 */
export const runWithCustomerIo = async <Output>(
  { graphApiClient, vaultClient }: CustomerIoServices,
  request: (client: CustomerIoClient) => Promise<Output[]>,
  signal?: AbortSignal,
): Promise<Status<{ outputs: Output[] }>> => {
  if (!vaultClient) {
    return failure(
      StatusCode.FailedPrecondition,
      "This HASH instance can't read the Customer.io connections its users save: its integration worker has no access to Vault.",
    );
  }

  let connection;

  try {
    connection = await getCustomerIoConnection({
      graphApiClient,
      userAccountId: (await getFlowContext()).userAuthentication.actorId,
      vaultClient,
    });
  } catch (error) {
    Context.current().log.warn(
      `Couldn't read the Customer.io connection: ${stringifyError(error)}`,
    );
    return failure(
      StatusCode.Unavailable,
      "The Customer.io connection of the user this flow runs as couldn't be read. Please try again.",
    );
  }

  if (!connection) {
    return failure(
      StatusCode.FailedPrecondition,
      "The user this flow runs as hasn't connected Customer.io. Once the Customer.io integration is enabled for their account, they can add a private key under Settings > Integrations.",
    );
  }

  try {
    const outputs = await request(
      createCustomerIoClient({ ...connection, signal }),
    );

    return { code: StatusCode.Ok, contents: [{ outputs }] };
  } catch (error) {
    if (!(error instanceof CustomerIoRequestError)) {
      throw error;
    }

    switch (error.outcome) {
      case "rejected":
        return failure(StatusCode.FailedPrecondition, error.message);
      case "unavailable":
        return failure(StatusCode.Unavailable, error.message);
      case "unexpected":
        return failure(StatusCode.Internal, error.message);
    }
  }
};
