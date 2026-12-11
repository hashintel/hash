import { isDecisionAnswer } from "./input-response-data.js";

import type {
  ExternalInputRequestSignal,
  ExternalInputResponseSignal,
} from "./types.js";

/**
 * The response, if it answers a `decision` request in a way the request accepts: one of its choices, from one of its
 * assignees. A request takes the first response accepted; the caller keeps track of which came first.
 *
 * The workflow and the run's events both decide with this, so the run never shows an answer the workflow ignored.
 */
export const getAcceptedDecision = (
  request: ExternalInputRequestSignal,
  response: ExternalInputResponseSignal,
): ExternalInputResponseSignal<"decision"> | null => {
  if (
    request.type !== "decision" ||
    response.type !== "decision" ||
    response.requestId !== request.requestId
  ) {
    return null;
  }

  /*
   * A response reaches the workflow as whatever its sender gave, unchecked, and the workflow can't recover from a
   * throw while it handles one. So nothing about the answer's shape is assumed.
   */
  const answer: unknown = response.data;

  if (!isDecisionAnswer(answer)) {
    return null;
  }

  const isChoice = request.data.choices.some(
    ({ value }) => value === answer.choice,
  );
  const isAssignee = request.assignees?.includes(response.resolvedBy) ?? false;

  return isChoice && isAssignee ? response : null;
};
