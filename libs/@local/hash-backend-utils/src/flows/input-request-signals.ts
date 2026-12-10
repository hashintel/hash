import { defineQuery, defineSignal } from "@temporalio/workflow";

import type {
  ExternalInputRequestSignal,
  ExternalInputResponseSignal,
  FlowSignalType,
} from "@local/hash-isomorphic-utils/flows/types";
import type { QueryDefinition } from "@temporalio/workflow";

/*
 * How a step's activity asks for input from outside the run, such as a person's answer or a page's HTML from the
 * browser plugin, and waits for it. The answer comes back through `externalInputResponseSignal`, which callers outside
 * the workers send. The run's workflow handles these (see `processFlowWorkflow`).
 */

export const externalInputRequestSignal = defineSignal<
  [ExternalInputRequestSignal]
>("externalInputRequest" satisfies FlowSignalType);

export type ExternalInputQueryRequest = {
  requestId: string;
};

/** Gives the response to a request, or null if it hasn't had one. */
export type GetExternalInputResponseQuery = QueryDefinition<
  ExternalInputResponseSignal | null,
  [ExternalInputQueryRequest],
  "getExternalInputResponse"
>;

export const getExternalInputResponseQuery: GetExternalInputResponseQuery =
  defineQuery("getExternalInputResponse");
