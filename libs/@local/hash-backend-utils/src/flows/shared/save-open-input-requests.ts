import { mapOpenInputRequestsToEntityProperty } from "@local/hash-isomorphic-utils/flows/mappings";
import { systemPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { getFlowRunEntityByWorkflowId } from "./get-flow-run-entity-by-workflow-id.js";

import type {
  ActorEntityUuid,
  PropertyPatchOperation,
} from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";
import type { ExternalInputRequest } from "@local/hash-isomorphic-utils/flows/types";

export type OpenInputRequestChange =
  | { opened: ExternalInputRequest }
  | { removedRequestId: string };

type RequestUpdate =
  | { change: OpenInputRequestChange }
  | { openInputRequests: ExternalInputRequest[]; append?: boolean };

export type SaveOpenInputRequestsParams = RequestUpdate & {
  temporalWorkflowId: string;
  userAuthentication: { actorId: ActorEntityUuid };
};

const requestProperty =
  systemPropertyTypes.openInputRequest.propertyTypeBaseUrl;

const getRequestPatches = (
  saved: ExternalInputRequest[] | undefined,
  update: RequestUpdate,
): PropertyPatchOperation[] => {
  let requests: ExternalInputRequest[];
  if ("change" in update) {
    if ("removedRequestId" in update.change) {
      const { removedRequestId } = update.change;
      const index =
        saved?.findIndex(({ requestId }) => requestId === removedRequestId) ??
        -1;
      return index < 0
        ? []
        : [{ op: "remove", path: [requestProperty, index] }];
    }
    requests = [update.change.opened];
  } else {
    requests = update.openInputRequests;
  }

  const property = mapOpenInputRequestsToEntityProperty(requests);
  // A reset or an older activity may still replace the entire snapshot.
  if (!saved || ("openInputRequests" in update && !update.append)) {
    return [{ op: "add", path: [requestProperty], property }];
  }

  let appendIndex = saved.length;
  return property.value.map((item) => {
    const existing = saved.findIndex(
      ({ requestId }) => requestId === item.value.requestId,
    );
    // Retrying an open replaces its existing entry. New requests are shown newest first.
    return existing >= 0
      ? { op: "replace", path: [requestProperty, existing], property: item }
      : {
          op: "add",
          path: [requestProperty, "change" in update ? 0 : appendIndex++],
          property: item,
        };
  });
};

export const saveOpenInputRequests = async ({
  graphApiClient,
  temporalWorkflowId,
  userAuthentication,
  ...update
}: SaveOpenInputRequestsParams & {
  graphApiClient: GraphApi;
}): Promise<void> => {
  const flowRunEntity = await getFlowRunEntityByWorkflowId({
    graphApiClient,
    temporalWorkflowId,
    userAuthentication,
  });

  if (!flowRunEntity) {
    throw new Error(`Run ${temporalWorkflowId} has no entity to save to`);
  }

  const propertyPatches = getRequestPatches(
    flowRunEntity.properties[
      "https://hash.ai/@h/types/property-type/open-input-request/"
    ] as ExternalInputRequest[] | undefined,
    update,
  );
  if (propertyPatches.length === 0) {
    return;
  }
  await flowRunEntity.patch(graphApiClient, userAuthentication, {
    propertyPatches,
    provenance: {
      actorType: "machine",
      origin: {
        type: "flow",
        id: flowRunEntity.metadata.recordId.entityId,
      },
    },
  });
};
