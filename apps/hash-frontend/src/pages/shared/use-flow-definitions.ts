import { useQuery } from "@apollo/client";
import { useCallback, useMemo } from "react";

import { getRoots } from "@blockprotocol/graph/stdlib";
import { splitEntityId } from "@blockprotocol/type-system";
import { deserializeSubgraph } from "@local/hash-graph-sdk/subgraph";
import {
  getUnvalidatedFlowDefinitionFromEntity,
  validateFlowDefinitionEntity,
} from "@local/hash-isomorphic-utils/flows/mappings";
import { validateFlowDefinition } from "@local/hash-isomorphic-utils/flows/validate-flow-definition";
import {
  currentTimeInstantTemporalAxes,
  generateTimeInstantTemporalAxes,
  zeroedOntologyResolveDepths,
} from "@local/hash-isomorphic-utils/graph-queries";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { queryEntitySubgraphQuery } from "../../graphql/queries/knowledge/entity.queries";
import { recentEntities } from "./recent-entities";

import type {
  QueryEntitySubgraphQuery,
  QueryEntitySubgraphQueryVariables,
} from "../../graphql/api-types.gen";
import type { EntityRootType } from "@blockprotocol/graph";
import type {
  ActorEntityUuid,
  EntityEditionId,
  EntityId,
  Timestamp,
} from "@blockprotocol/type-system";
import type {
  Filter,
  QueryTemporalAxesUnresolved,
} from "@local/hash-graph-client";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type { FlowDefinition } from "@local/hash-isomorphic-utils/flows/types";
import type { FlowDefinition as FlowDefinitionEntity } from "@local/hash-isomorphic-utils/system-types/flowdefinition";

/**
 * A flow definition loaded from the graph, with the entity id of the `Flow Definition` entity that holds it. A flow
 * can be saved before it's valid, so its `flowDefinition` is null until its `diagnostics` have no errors.
 */
export type LoadedFlowDefinition = {
  flowDefinitionEntityId: EntityId;
  /** Whether the graph lets the user update the entity. */
  userCanUpdate: boolean;
  /** When the edition loaded was saved. */
  lastEditedAt: string;
  /** The account that saved the edition loaded. */
  lastEditedById: ActorEntityUuid;
} & ReturnType<typeof validateFlowDefinitionEntity>;

const userCanUpdateEntity = (
  data: QueryEntitySubgraphQuery,
  entityId: EntityId,
) => !!data.queryEntitySubgraph.entityPermissions?.[entityId]?.update;

const flowDefinitionsQueryVariables = (
  filter: Filter,
  temporalAxes: QueryTemporalAxesUnresolved,
): QueryEntitySubgraphQueryVariables => ({
  request: {
    filter: {
      all: [
        filter,
        {
          equal: [
            { path: ["type", "baseUrl"] },
            { parameter: systemEntityTypes.flowDefinition.entityTypeBaseUrl },
          ],
        },
        { equal: [{ path: ["archived"] }, { parameter: false }] },
      ],
    },
    graphResolveDepths: zeroedOntologyResolveDepths,
    traversalPaths: [],
    temporalAxes,
    includeDrafts: false,
    includePermissions: true,
  },
});

/**
 * The flow definitions the `Flow Definition` entities in a query's result hold, whether or not they're valid.
 */
const getFlowDefinitionsFromQueryResult = (
  data: QueryEntitySubgraphQuery | undefined,
): LoadedFlowDefinition[] => {
  if (!data) {
    return [];
  }

  const subgraph = deserializeSubgraph<
    EntityRootType<HashEntity<FlowDefinitionEntity>>
  >(data.queryEntitySubgraph.subgraph);

  return getRoots(subgraph).map((entity) => ({
    flowDefinitionEntityId: entity.metadata.recordId.entityId,
    userCanUpdate: userCanUpdateEntity(data, entity.metadata.recordId.entityId),
    lastEditedAt: entity.metadata.temporalVersioning.decisionTime.start.limit,
    lastEditedById: entity.metadata.provenance.edition.createdById,
    ...validateFlowDefinitionEntity(entity),
  }));
};

/**
 * The query for every flow definition the user can view. Creating or archiving a flow refetches it, so that the flows
 * list doesn't first show the cached list from before.
 */
export const flowDefinitionsQuery = {
  query: queryEntitySubgraphQuery,
  variables: flowDefinitionsQueryVariables(
    { all: [] },
    currentTimeInstantTemporalAxes,
  ),
};

/**
 * The current edition of every flow definition the user can view.
 */
export const useFlowDefinitions = (limit?: number) => {
  const { data, loading, error } = useQuery<
    QueryEntitySubgraphQuery,
    QueryEntitySubgraphQueryVariables
  >(flowDefinitionsQuery.query, {
    variables: {
      request: {
        ...flowDefinitionsQuery.variables.request,
        ...recentEntities(limit),
      },
    },
    fetchPolicy: "cache-and-network",
  });

  const flowDefinitions = useMemo(
    () => getFlowDefinitionsFromQueryResult(data),
    [data],
  );

  return { flowDefinitions, loading, error };
};

/**
 * A flow definition as it was at a moment, e.g. when a run started: the edition the run executed.
 */
export const useFlowDefinitionAtTime = (params: {
  flowDefinitionEntityId: EntityId | null;
  timestamp: Timestamp | null;
}): { flowDefinition: LoadedFlowDefinition | null; loading: boolean } => {
  const { flowDefinitionEntityId, timestamp } = params;

  const [webId, entityUuid] = flowDefinitionEntityId
    ? splitEntityId(flowDefinitionEntityId)
    : [];

  const { data, loading } = useQuery<
    QueryEntitySubgraphQuery,
    QueryEntitySubgraphQueryVariables
  >(queryEntitySubgraphQuery, {
    variables: flowDefinitionsQueryVariables(
      {
        all: [
          { equal: [{ path: ["webId"] }, { parameter: webId }] },
          { equal: [{ path: ["uuid"] }, { parameter: entityUuid }] },
        ],
      },
      timestamp
        ? generateTimeInstantTemporalAxes(timestamp)
        : currentTimeInstantTemporalAxes,
    ),
    skip: !flowDefinitionEntityId || !timestamp,
    fetchPolicy: "cache-first",
  });

  const flowDefinition = useMemo(
    () => getFlowDefinitionsFromQueryResult(data)[0] ?? null,
    [data],
  );

  return { flowDefinition, loading };
};

/**
 * A flow's definition as last saved, to edit, with the edition it's from, to give as `expectedEditionId` when saving
 * it. It doesn't need to be valid, only to have the shape of a definition, so that a half-built flow can be finished.
 */
export type FlowDefinitionToEdit = {
  flowDefinition: FlowDefinition<string>;
  editionId: EntityEditionId;
  userCanUpdate: boolean;
};

const getFlowDefinitionToEdit = (
  data: QueryEntitySubgraphQuery | undefined,
): FlowDefinitionToEdit | null => {
  if (!data) {
    return null;
  }

  const [entity] = getRoots(
    deserializeSubgraph<EntityRootType<HashEntity<FlowDefinitionEntity>>>(
      data.queryEntitySubgraph.subgraph,
    ),
  );

  if (!entity) {
    return null;
  }

  const { flowDefinition } = validateFlowDefinition(
    getUnvalidatedFlowDefinitionFromEntity(entity),
  );

  return (
    flowDefinition && {
      flowDefinition,
      editionId: entity.metadata.recordId.editionId,
      userCanUpdate: userCanUpdateEntity(
        data,
        entity.metadata.recordId.entityId,
      ),
    }
  );
};

/**
 * The current edition of a flow definition, to edit. `flow` is null when the flow doesn't exist, is archived, or
 * doesn't have the shape of a definition. `reload` fetches the current edition again, e.g. after someone else saved it.
 */
export const useFlowDefinitionToEdit = (flowDefinitionEntityId: EntityId) => {
  const [webId, entityUuid] = splitEntityId(flowDefinitionEntityId);

  const { data, loading, refetch } = useQuery<
    QueryEntitySubgraphQuery,
    QueryEntitySubgraphQueryVariables
  >(queryEntitySubgraphQuery, {
    variables: flowDefinitionsQueryVariables(
      {
        all: [
          { equal: [{ path: ["webId"] }, { parameter: webId }] },
          { equal: [{ path: ["uuid"] }, { parameter: entityUuid }] },
        ],
      },
      currentTimeInstantTemporalAxes,
    ),
    fetchPolicy: "network-only",
  });

  const flow = useMemo(() => getFlowDefinitionToEdit(data), [data]);

  const reload = useCallback(
    async () => getFlowDefinitionToEdit((await refetch()).data),
    [refetch],
  );

  return { flow, loading, reload };
};
