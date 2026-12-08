import { WorkflowNotFoundError } from "@temporalio/client";

import { extractWebIdFromEntityId } from "@blockprotocol/type-system";

import { getFlowRunEntityById } from "./get-flow-run-entity-by-id.js";

import type { ActorEntityUuid, EntityId } from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type { FlowRun as FlowRunEntity } from "@local/hash-isomorphic-utils/system-types/shared";
import type { Client as TemporalClient } from "@temporalio/client";

/**
 * A run's entity, if the user can view it, and the Temporal workflow of the run, if the entity is the run's.
 *
 * The entity's `workflow-id` names the workflow, but anyone can create a `Flow Run` entity in their own web that names
 * another user's workflow. So it's only trusted when the memo Temporal keeps of the workflow, written when the run
 * was started, names the web the entity is in and the user who created it: a run creates its entity in the web it
 * runs in, as the user who started it.
 *
 * Temporal drops a workflow some time after it closes, along with its memo. Such a run can't be acted on, and is read
 * from the record it stored when it ended, so its entity's `workflow-id` is used as it is.
 */
export const getFlowRunEntityWithWorkflowId = async ({
  temporalClient,
  ...params
}: {
  flowRunEntityId: EntityId;
  graphApiClient: GraphApi;
  temporalClient: TemporalClient;
  userAuthentication: { actorId: ActorEntityUuid };
}): Promise<{
  flowRunEntity: HashEntity<FlowRunEntity>;
  workflowId: string;
} | null> => {
  const flowRunEntity = await getFlowRunEntityById(params);

  if (!flowRunEntity) {
    return null;
  }

  const workflowId =
    flowRunEntity.properties[
      "https://hash.ai/@h/types/property-type/workflow-id/"
    ];

  let memo: Record<string, unknown> | undefined;

  try {
    ({ memo } = await temporalClient.workflow.getHandle(workflowId).describe());
  } catch (error) {
    if (error instanceof WorkflowNotFoundError) {
      return { flowRunEntity, workflowId };
    }
    throw error;
  }

  const { recordId, provenance } = flowRunEntity.metadata;

  if (
    memo?.webId !== extractWebIdFromEntityId(recordId.entityId) ||
    memo.userAccountId !== provenance.createdById
  ) {
    return null;
  }

  return { flowRunEntity, workflowId };
};
