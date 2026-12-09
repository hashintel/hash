import { getFlowRunEntityWithWorkflowId } from "@local/hash-backend-utils/flows";

import type { GraphApi } from "../../graph/context-types";
import type { User } from "../../graph/knowledge/system-types/user";
import type { FileStorageProvider } from "@local/hash-backend-utils/file-storage";
import type { CancelInferEntitiesWebsocketRequestMessage } from "@local/hash-isomorphic-utils/ai-inference-types";
import type { Client } from "@temporalio/client";

export const handleCancelInferEntitiesRequest = async ({
  graphApiClient,
  storageProvider,
  temporalClient,
  message,
  user,
}: {
  graphApiClient: GraphApi;
  storageProvider: FileStorageProvider;
  temporalClient: Client;
  message: Omit<CancelInferEntitiesWebsocketRequestMessage, "cookie">;
  user: User;
}) => {
  const { flowRunEntityId } = message;

  const flowRun = await getFlowRunEntityWithWorkflowId({
    userAuthentication: { actorId: user.accountId },
    flowRunEntityId,
    graphApiClient,
    storageProvider,
    temporalClient,
  });

  if (!flowRun) {
    return;
  }

  const workflowHandle = temporalClient.workflow.getHandle(flowRun.workflowId);

  void workflowHandle.cancel();
};
