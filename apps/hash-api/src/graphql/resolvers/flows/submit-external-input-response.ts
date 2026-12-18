import { getFlowRunEntityWithWorkflowId } from "@local/hash-backend-utils/flows";
import { externalInputResponseSignal } from "@local/hash-isomorphic-utils/flows/signals";

import * as Error from "../../error";

import type {
  MutationSubmitExternalInputResponseArgs,
  ResolverFn,
} from "../../api-types.gen";
import type { LoggedInGraphQLContext } from "../../context";

export const submitExternalInputResponse: ResolverFn<
  Promise<boolean>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationSubmitExternalInputResponseArgs
> = async (
  _,
  { response, flowRunEntityId },
  { authentication, dataSources, temporal },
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

  const handle = temporal.workflow.getHandle(flowRun.workflowId);

  await handle.signal(externalInputResponseSignal, response);

  return true;
};
