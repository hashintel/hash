import { defineQuery, defineSignal } from "@temporalio/workflow";

import type {
  ExternalInputRequestSignal,
  ExternalInputResponseSignal,
  FlowSignalType,
} from "@local/hash-isomorphic-utils/flows/types";

/*
 * How a step's activity asks for input from outside the run, such as a person's answer or a page's HTML from the
 * browser plugin, and waits for it. The answer comes back through `externalInputResponseSignal`, which callers outside
 * the workers send. The run's workflow handles these (see `processFlowWorkflow`).
 */

/**
 * The longest a request may be as JSON, in characters, well under Temporal's 4 MiB message limit even when every
 * character takes three bytes. A longer one wouldn't reach the run, or would make saving the run's open requests fail.
 */
export const maxInputRequestLength = 500_000;

export const externalInputRequestSignal = defineSignal<
  [ExternalInputRequestSignal]
>("externalInputRequest" satisfies FlowSignalType);

/** Gives the response to a request, or null if it hasn't had one. */
export const getExternalInputResponseQuery = defineQuery<
  ExternalInputResponseSignal | null,
  [{ requestId: string }]
>("getExternalInputResponse");
