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
 * Each save carries at most one decision. Its serialized request uses at most three UTF-8 bytes per UTF-16 code
 * unit, leaving over 500 KiB for the activity arguments and Graph patch metadata below either 2 MiB limit.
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
