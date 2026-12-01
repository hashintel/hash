import { isEntityId, splitEntityId } from "@blockprotocol/type-system";
import { getSimpleGraph } from "@local/hash-backend-utils/simplified-graph";
import { queryEntitySubgraph } from "@local/hash-graph-sdk/entity";
import {
  almostFullOntologyResolveDepths,
  currentTimeInstantTemporalAxes,
  generateEntityEditionFilter,
} from "@local/hash-isomorphic-utils/graph-queries";
import { StatusCode } from "@local/status";

import { graphApiClient } from "./graph-api-client.js";

import type { EntityId, UserId, WebId } from "@blockprotocol/type-system";
import type { BaseSimpleEntityFields } from "@local/hash-backend-utils/simplified-graph";
import type { Status } from "@local/status";

/** An entity as a model reads it best: its properties keyed by property title, with the titles of its types. */
type ModelEntity = Pick<BaseSimpleEntityFields, "entityTypes" | "properties">;

const failure = (code: StatusCode, message: string) => ({
  failure: { code, message, contents: [] } satisfies Status<never>,
});

/**
 * Loads entities a step gives a model, in the order given, as the user running the flow. Each entity ID loads exactly
 * the edition it names: the draft for one with a draft ID, otherwise the live edition.
 *
 * Every entity must be in the web the flow runs in, readable by the user, and not a link (the simple graph only
 * describes a link as part of the entity it starts from, which isn't loaded): one that isn't fails the step, rather
 * than being left out. `use` ends the sentence saying a link can't be used, e.g. "draft a message".
 */
export const loadEntitiesForModel = async ({
  entityIds,
  use,
  webId,
  userAuthentication,
}: {
  entityIds: EntityId[];
  use: string;
  webId: WebId;
  userAuthentication: { actorId: UserId };
}): Promise<{ entities: ModelEntity[] } | { failure: Status<never> }> => {
  for (const entityId of entityIds) {
    if (!isEntityId(entityId)) {
      return failure(
        StatusCode.InvalidArgument,
        `${String(entityId)} is not a valid EntityId.`,
      );
    }

    if (splitEntityId(entityId)[0] !== webId) {
      return failure(
        StatusCode.InvalidArgument,
        `Entity ${entityId} isn't in the web the flow runs in.`,
      );
    }
  }

  const { subgraph } = await queryEntitySubgraph(
    { graphApi: graphApiClient },
    userAuthentication,
    {
      filter: { any: entityIds.map(generateEntityEditionFilter) },
      graphResolveDepths: almostFullOntologyResolveDepths,
      traversalPaths: [],
      includeDrafts: true,
      temporalAxes: currentTimeInstantTemporalAxes,
      includePermissions: false,
    },
  );

  const foundEntityIds = new Set(subgraph.roots.map(({ baseId }) => baseId));
  const simpleEntities = getSimpleGraph(subgraph).entities;

  const missingEntityId = entityIds.find(
    (entityId) => !foundEntityIds.has(entityId),
  );

  if (missingEntityId) {
    return failure(
      StatusCode.NotFound,
      `Entity ${missingEntityId} wasn't found or you don't have access to it.`,
    );
  }

  const entities: ModelEntity[] = [];

  for (const entityId of entityIds) {
    const entity = simpleEntities.find(
      (simpleEntity) => simpleEntity.entityId === entityId,
    );

    if (!entity) {
      return failure(
        StatusCode.InvalidArgument,
        `Entity ${entityId} is a link, which can't be used to ${use}.`,
      );
    }

    entities.push({
      entityTypes: entity.entityTypes,
      properties: entity.properties,
    });
  }

  return { entities };
};
