import { status as grpcStatus } from "@grpc/grpc-js";
import {
  isGrpcServiceError,
  ServiceError,
  WorkflowNotFoundError,
} from "@temporalio/client";

import { readStoredFlowRunRecordHeader } from "../run-record.js";
import {
  getFlowRunOrigin,
  isFlowRunEntityOfOrigin,
} from "./flow-run-origin.js";
import { getFlowRunEntityById } from "./get-flow-run-entity-by-id.js";

import type { FileStorageProvider } from "../../file-storage.js";
import type { FlowRunOrigin } from "./flow-run-origin.js";
import type { ActorEntityUuid, EntityId } from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type { FlowRun as FlowRunEntity } from "@local/hash-isomorphic-utils/system-types/shared";
import type { Client as TemporalClient } from "@temporalio/client";

/**
 * A run's entity, if the user can view it, and the Temporal workflow of the run, if the entity is the run's.
 *
 * The entity's `workflow-id` names the workflow, but anyone can create a `Flow Run` entity in their own web that names
 * another user's workflow. So it's only trusted when what the run's starter wrote of the run, which no user can
 * write, names the web the entity is in and the user who created it: the memo Temporal keeps of the workflow while
 * it has it, or the header of the record the run stored when it ended, once Temporal has dropped the workflow. A run
 * that neither says anything about can't be acted on or read.
 */
export const getFlowRunEntityWithWorkflowId = async ({
  storageProvider,
  temporalClient,
  ...params
}: {
  flowRunEntityId: EntityId;
  graphApiClient: GraphApi;
  storageProvider: FileStorageProvider;
  temporalClient: TemporalClient;
  userAuthentication: { actorId: ActorEntityUuid };
}): Promise<{
  flowRunEntity: HashEntity<FlowRunEntity>;
  workflowId: string;
  /** The execution Temporal verified, or null when only the stored record remains. */
  executionId: string | null;
} | null> => {
  const flowRunEntity = await getFlowRunEntityById(params);

  if (!flowRunEntity) {
    return null;
  }

  const workflowId =
    flowRunEntity.properties[
      "https://hash.ai/@h/types/property-type/workflow-id/"
    ];

  // Temporal's default workflow ID limit is 1,000 UTF-8 bytes.
  if (!workflowId.trim() || Buffer.byteLength(workflowId) > 1_000) {
    return null;
  }

  let origin: FlowRunOrigin | null;
  let executionId: string | null = null;

  try {
    const { memo, runId } = await temporalClient.workflow
      .getHandle(workflowId)
      .describe();

    executionId = runId;
    origin = getFlowRunOrigin(memo ?? {});
  } catch (error) {
    const grpcError = error instanceof ServiceError ? error.cause : error;
    if (
      isGrpcServiceError(grpcError) &&
      grpcError.code === grpcStatus.INVALID_ARGUMENT
    ) {
      return null;
    }

    if (!(error instanceof WorkflowNotFoundError)) {
      throw error;
    }

    const storedHeader = await readStoredFlowRunRecordHeader({
      storageProvider,
      workflowId,
    });

    origin = storedHeader && getFlowRunOrigin(storedHeader);
  }

  if (!origin || !isFlowRunEntityOfOrigin(flowRunEntity, origin)) {
    return null;
  }

  return { flowRunEntity, workflowId, executionId };
};
