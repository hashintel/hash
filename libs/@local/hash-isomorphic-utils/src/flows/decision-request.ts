import { entityIdFromComponents } from "@blockprotocol/type-system";

import { isDecisionAnswer } from "./input-response-data.js";

import type {
  ExternalInputRequestSignal,
  ExternalInputResponseSignal,
  StepOutput,
} from "./types.js";
import type { WebId } from "@blockprotocol/type-system";

/**
 * The outputs of a step that waits for a decision (see `ActionDefinition.awaitsDecision`), from the answer it accepted:
 * the chosen choice's output, named by its value, with its label; the comment, if there is one; and the user who
 * answered, as `reviewer`. The workflow and the run's events both build them with this, so the two agree.
 */
export const getDecisionOutputs = (
  request: ExternalInputRequestSignal<"decision">,
  response: ExternalInputResponseSignal<"decision">,
): StepOutput[] => {
  const { choice, comment } = response.data;
  const label =
    request.data.choices.find(({ value }) => value === choice)?.label ?? choice;
  const trimmedComment = comment?.trim();

  return [
    { outputName: choice, payload: { kind: "Text", value: label } },
    ...(trimmedComment
      ? [
          {
            outputName: "comment",
            payload: { kind: "Text", value: trimmedComment },
          } satisfies StepOutput,
        ]
      : []),
    {
      outputName: "reviewer",
      /* A user's entity is in their own web, with their account's id as its own. */
      payload: {
        kind: "EntityId",
        value: entityIdFromComponents(
          response.resolvedBy as WebId,
          response.resolvedBy,
        ),
      },
    },
  ];
};

/** Why a step that waits for a decision failed when no one answered in time. */
export const getDecisionExpiredMessage = (expiresAfterSeconds: number) => {
  const days = expiresAfterSeconds / (24 * 60 * 60);

  return Number.isInteger(days)
    ? `No one answered within ${days} ${days === 1 ? "day" : "days"}`
    : "No one answered in time";
};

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
