import { extractBaseUrl } from "@blockprotocol/type-system";
import {
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import * as GraphQlError from "../../../../graphql/error";

import type {
  Entity,
  PropertyPatchOperation,
  VersionedUrl,
} from "@blockprotocol/type-system";

const isFlowRun = (entityTypeIds: readonly VersionedUrl[]) =>
  entityTypeIds.some(
    (entityTypeId) =>
      extractBaseUrl(entityTypeId) ===
      systemEntityTypes.flowRun.entityTypeBaseUrl,
  );

/**
 * A run's `workflow-id` names the Temporal workflow its run is, so only the run sets it: the run's editors can't point
 * it at another workflow, or make another entity into a run. Every way of updating an entity goes through this, so
 * that none can.
 */
export const assertUpdateKeepsFlowRunWorkflow = ({
  entity,
  entityTypeIds,
  propertyPatches,
}: {
  entity: Entity;
  entityTypeIds?: readonly VersionedUrl[] | null;
  propertyPatches?: readonly PropertyPatchOperation[];
}) => {
  if (isFlowRun(entity.metadata.entityTypeIds)) {
    if (
      propertyPatches?.some(
        ({ path: [firstKey] }) =>
          firstKey === undefined ||
          firstKey === systemPropertyTypes.workflowId.propertyTypeBaseUrl,
      )
    ) {
      throw GraphQlError.forbidden("A flow run's workflow can't be changed.");
    }
  } else if (entityTypeIds && isFlowRun(entityTypeIds)) {
    throw GraphQlError.forbidden("An entity can't be made into a flow run.");
  }
};
