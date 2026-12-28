import {
  getInputRequests,
  getOpenInputRequests,
} from "@local/hash-isomorphic-utils/flows/run-events";
import { parseStepRunId } from "@local/hash-isomorphic-utils/flows/step-run-id";

import { isAnsweredByPerson } from "../shared/run-state";

import type { PersonRequestType } from "../shared/run-state";
import type { FlowRunEvent } from "@local/hash-isomorphic-utils/flows/run-events";
import type { ExternalInputRequest } from "@local/hash-isomorphic-utils/flows/types";

/** A question a run put to a person, as its events give it: with its answer once given, or when and why it closed. */
export type RunRequest = ExternalInputRequest<PersonRequestType> & {
  /** Neither answered nor closed while its run is still going, so it can still be answered. */
  open: boolean;
};

/**
 * The run's requests to people, from its events, in the order they were asked. A run that has finished has no open
 * requests.
 */
export const getRunRequests = (events: FlowRunEvent[]): RunRequest[] => {
  const openRequestIds = new Set(
    getOpenInputRequests(events).map(({ requestId }) => requestId),
  );

  return (
    getInputRequests(events)
      .filter(isAnsweredByPerson)
      /* An answer whose request isn't in the events has no time it was asked, and nothing of what was asked. */
      .filter(({ raisedAt }) => raisedAt)
      .toSorted((left, right) => left.raisedAt.localeCompare(right.raisedAt))
      .map((request) => ({
        ...request,
        open: openRequestIds.has(request.requestId),
      }))
  );
};

/**
 * The requests of a step's runs, each item's after those of the items before it: a step that runs per item asks for
 * its items in no order.
 */
export const getRequestsOfStep = (
  requests: RunRequest[],
  stepRunIds: Set<string>,
): RunRequest[] =>
  requests
    .filter(({ stepId }) => stepRunIds.has(stepId))
    .toSorted(
      (left, right) =>
        (parseStepRunId(left.stepId).itemIndex ?? 0) -
        (parseStepRunId(right.stepId).itemIndex ?? 0),
    );

/**
 * When the first of the requests to expire does, for a step that runs per item, and whether that has passed: a request
 * stays open until the run closes it. `null` if none expires.
 */
export const getFirstExpiry = (
  requests: Pick<RunRequest, "expiresAt">[],
  now: Date,
): { expiresAt: Date; expired: boolean } | null => {
  const [expiresAt] = requests
    .flatMap((request) =>
      request.expiresAt ? [new Date(request.expiresAt)] : [],
    )
    .toSorted((left, right) => left.getTime() - right.getTime());

  return expiresAt ? { expiresAt, expired: expiresAt <= now } : null;
};
