import { getFlowRunEntityWithWorkflowId } from "@local/hash-backend-utils/flows";
import { temporalNamespace } from "@local/hash-backend-utils/temporal";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";

import { checkEntityPermission } from "../../../graph/knowledge/primitive/entity";
import * as Error from "../../error";

import type { MutationResetFlowArgs, ResolverFn } from "../../api-types.gen";
import type { LoggedInGraphQLContext } from "../../context";

export const cancelFlow: ResolverFn<
  Promise<boolean>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationResetFlowArgs
> = async (
  _,
  { flowRunEntityId },
  { authentication, dataSources, provenance, temporal, user },
) => {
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

  const { flowRunEntity: flow, workflowId } = flowRun;

  const userCanModify = await checkEntityPermission(
    { graphApi: dataSources.graphApi, provenance },
    authentication,
    {
      entityId: flow.entityId,
      permission: "updateEntity",
    },
  );

  if (!userCanModify) {
    throw Error.forbidden("You do not have permission to cancel this flow.");
  }

  await temporal.workflowService.requestCancelWorkflowExecution({
    namespace: temporalNamespace,
    workflowExecution: {
      workflowId,
    },
    reason: `Cancelled via GraphQL API by @${user.shortname}`,
    requestId: generateUuid(),
  });

  return true;
};
