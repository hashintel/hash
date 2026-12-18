import { isDeepStrictEqual } from "node:util";

import { mapOpenInputRequestsToEntityProperty } from "@local/hash-isomorphic-utils/flows/mappings";
import { getOpenInputRequests } from "@local/hash-isomorphic-utils/flows/run-events";
import { systemPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";
import { isStatus, StatusCode } from "@local/status";

import { getFlowRunEntityById } from "./get-flow-run-entity-by-id.js";
import { getFlowRunEntityByWorkflowId } from "./get-flow-run-entity-by-workflow-id.js";

import type {
  ActorEntityUuid,
  EntityId,
  PropertyPatchOperation,
} from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";
import type { FlowRunRecord } from "@local/hash-isomorphic-utils/flows/run-record";
import type { ExternalInputRequest } from "@local/hash-isomorphic-utils/flows/types";

export type OpenInputRequestChange =
  | { opened: ExternalInputRequest }
  | { removedRequestId: string };

type RequestUpdate =
  | { change: OpenInputRequestChange }
  | { openInputRequests: ExternalInputRequest[]; append?: boolean };

type RunParams = {
  temporalWorkflowId: string;
  userAuthentication: { actorId: ActorEntityUuid };
};
export type SaveOpenInputRequestsParams = RequestUpdate & RunParams;
type GraphRunParams = RunParams & { graphApiClient: GraphApi };

const requestProperty =
  systemPropertyTypes.openInputRequest.propertyTypeBaseUrl;

type RunEntity = NonNullable<
  Awaited<ReturnType<typeof getFlowRunEntityByWorkflowId>>
>;

const patchRequests = async (
  { graphApiClient, userAuthentication }: GraphRunParams,
  entity: RunEntity,
  propertyPatches: PropertyPatchOperation[],
) =>
  entity.patch(graphApiClient, userAuthentication, {
    expectedEditionId: entity.metadata.recordId.editionId,
    propertyPatches,
    provenance: {
      actorType: "machine",
      origin: { type: "flow", id: entity.metadata.recordId.entityId },
    },
  });

const withCurrentEdition = async <T>(
  params: GraphRunParams & { flowRunEntityId?: EntityId },
  update: (entity: RunEntity) => Promise<T>,
): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    const entity = params.flowRunEntityId
      ? await getFlowRunEntityById({
          ...params,
          flowRunEntityId: params.flowRunEntityId,
        })
      : await getFlowRunEntityByWorkflowId(params);
    if (!entity) {
      throw new Error(
        `Run ${params.temporalWorkflowId} has no entity to save to`,
      );
    }
    try {
      return await update(entity);
    } catch (error) {
      if (
        attempt >= 5 ||
        !(
          error instanceof Error &&
          "status" in error &&
          isStatus(error.status) &&
          (error.status.code === StatusCode.Aborted ||
            error.status.code === StatusCode.Cancelled)
        )
      ) {
        throw error;
      }
    }
  }
};

const savedRequests = (entity: RunEntity) =>
  entity.properties[
    "https://hash.ai/@h/types/property-type/open-input-request/"
  ] as ExternalInputRequest[] | undefined;

const putRequest = (
  saved: ExternalInputRequest[] | undefined,
  request: ExternalInputRequest,
  index: number,
  replace: boolean,
): PropertyPatchOperation => {
  const property = mapOpenInputRequestsToEntityProperty([request]);
  if (!saved) {
    return { op: "add", path: [requestProperty], property };
  }
  return {
    op: replace ? "replace" : "add",
    path: [requestProperty, index],
    property: property.value[0]!,
  };
};

/** Each write carries at most one request. A retry can resume from any saved prefix. */
const restoreSnapshot = async (
  params: GraphRunParams,
  initialEntity: RunEntity,
  requests: ExternalInputRequest[],
) => {
  let entity = initialEntity;
  for (const [index, request] of requests.entries()) {
    const saved = savedRequests(entity);
    if (isDeepStrictEqual(saved?.[index], request)) {
      continue;
    }
    const existing =
      saved?.findIndex(({ requestId }) => requestId === request.requestId) ??
      -1;
    const patches: PropertyPatchOperation[] = [];
    if (existing >= 0 && existing !== index) {
      patches.push({ op: "remove", path: [requestProperty, existing] });
    }
    patches.push(putRequest(saved, request, index, existing === index));
    entity = await patchRequests(params, entity, patches);
  }
  const saved = savedRequests(entity);
  if (saved && saved.length > requests.length) {
    if (!requests.length) {
      await patchRequests(params, entity, [
        {
          op: "add",
          path: [requestProperty],
          property: mapOpenInputRequestsToEntityProperty([]),
        },
      ]);
      return;
    }
    for (let index = saved.length - 1; index >= requests.length; index--) {
      entity = await patchRequests(params, entity, [
        { op: "remove", path: [requestProperty, index] },
      ]);
    }
  }
};

/** Read Temporal after the Graph edition so a competing writer invalidates the snapshot. */
export const restoreOpenInputRequests = (
  params: GraphRunParams & { flowRunEntityId: EntityId },
  readRecord: () => Promise<FlowRunRecord>,
) =>
  withCurrentEdition(params, async (entity) => {
    const { header, events } = await readRecord();
    await restoreSnapshot(params, entity, getOpenInputRequests(events));
    return header;
  });

export const saveOpenInputRequests = (
  params: SaveOpenInputRequestsParams & { graphApiClient: GraphApi },
): Promise<void> =>
  withCurrentEdition(params, async (initialEntity) => {
    let entity = initialEntity;
    if ("openInputRequests" in params && !params.append) {
      await restoreSnapshot(params, entity, params.openInputRequests);
      return;
    }
    const put = async (request: ExternalInputRequest, atFront: boolean) => {
      const saved = savedRequests(entity);
      const existing =
        saved?.findIndex(({ requestId }) => requestId === request.requestId) ??
        -1;
      const insertionIndex = atFront ? 0 : (saved?.length ?? 0);
      const index = existing >= 0 ? existing : insertionIndex;
      entity = await patchRequests(params, entity, [
        putRequest(saved, request, index, existing >= 0),
      ]);
    };
    if ("openInputRequests" in params) {
      for (const request of params.openInputRequests) {
        await put(request, false);
      }
    } else if ("opened" in params.change) {
      await put(params.change.opened, true);
    } else {
      const { removedRequestId } = params.change;
      const index =
        savedRequests(entity)?.findIndex(
          ({ requestId }) => requestId === removedRequestId,
        ) ?? -1;
      if (index >= 0) {
        await patchRequests(params, entity, [
          { op: "remove", path: [requestProperty, index] },
        ]);
      }
    }
  });
