import { getFlowRunEntityWithWorkflowId } from "@local/hash-backend-utils/flows";
import { canAnswerInputRequest } from "@local/hash-isomorphic-utils/flows/can-answer-input-request";
import { getAcceptedDecision } from "@local/hash-isomorphic-utils/flows/decision-request";
import { hasValidResponseData } from "@local/hash-isomorphic-utils/flows/input-response-data";
import { externalInputResponseSignal } from "@local/hash-isomorphic-utils/flows/signals";
import { FlowRunStatus } from "@local/hash-isomorphic-utils/graphql/api-types.gen";

import * as Error from "../../error";

import type {
  MutationSubmitExternalInputResponseArgs,
  ResolverFn,
} from "../../api-types.gen";
import type { LoggedInGraphQLContext } from "../../context";
import type {
  ExternalInputRequest,
  ExternalInputResponseSignal,
} from "@local/hash-isomorphic-utils/flows/types";

/**
 * Signals a response to one of a run's open input requests, from the user. A response the run wouldn't take is refused
 * here rather than ignored by the workflow without a word, as is one the step that asked couldn't read.
 *
 * The open requests saved on the run's entity are a copy of the workflow's, which still decides what it takes: e.g.
 * only the first answer to a decision. Who can answer is `canAnswerInputRequest`'s to decide.
 */
export const submitExternalInputResponse: ResolverFn<
  Promise<boolean>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationSubmitExternalInputResponseArgs
> = async (
  _,
  { response: responseWithoutUser, flowRunEntityId, expectedExecutionId },
  { authentication, dataSources, temporal },
) => {
  const submittedAt = Date.now();
  const flowRun = await getFlowRunEntityWithWorkflowId({
    flowRunEntityId,
    graphApiClient: dataSources.graphApi,
    storageProvider: dataSources.uploadProvider,
    temporalClient: temporal,
    userAuthentication: authentication,
  });

  if (!flowRun) {
    throw Error.notFound(`Flow with id ${flowRunEntityId} not found`);
  }

  const { flowRunEntity, workflowId, executionId } = flowRun;

  /* Runs from before the status was saved on their entity have none, and are refused here too. */
  const status = flowRunEntity.properties[
    "https://hash.ai/@h/types/property-type/status/"
  ] as FlowRunStatus | undefined;

  if (status !== FlowRunStatus.Running || !executionId) {
    throw Error.badRequest(
      `Flow run ${flowRunEntityId} isn't running, so it takes no responses`,
    );
  }

  if (expectedExecutionId != null && expectedExecutionId !== executionId) {
    throw Error.code(
      "CONFLICT",
      "the run was reset. Review the new request before answering.",
    );
  }

  const response: ExternalInputResponseSignal = {
    ...responseWithoutUser,
    resolvedBy: authentication.actorId,
    submittedAt,
  };

  const openInputRequests = (flowRunEntity.properties[
    "https://hash.ai/@h/types/property-type/open-input-request/"
  ] ?? []) as ExternalInputRequest[];

  const request = openInputRequests.find(
    ({ requestId, type }) =>
      requestId === response.requestId && type === response.type,
  );

  if (!request) {
    throw Error.notFound(
      `Flow run ${flowRunEntityId} has no open ${response.type} request with id ${response.requestId}`,
    );
  }

  if (!canAnswerInputRequest(request, response.resolvedBy)) {
    throw Error.forbidden(
      `Only the people asked can respond to request ${request.requestId}`,
    );
  }

  /* The workflow drops an answer that comes after the deadline without a word, so it's refused here. */
  if (request.expiresAt && Date.parse(request.expiresAt) <= submittedAt) {
    throw Error.badRequest(`Request ${request.requestId} has expired`);
  }

  if (
    !hasValidResponseData(response) ||
    (request.type === "decision" && !getAcceptedDecision(request, response))
  ) {
    throw Error.badUserInput(
      `Request ${request.requestId} doesn't accept this answer`,
    );
  }

  /* A reset between validation and signalling must not redirect the answer to the new execution. */
  await temporal.workflow
    .getHandle(workflowId, executionId)
    .signal(externalInputResponseSignal, response);

  return true;
};
