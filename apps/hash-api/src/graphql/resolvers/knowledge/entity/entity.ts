import {
  extractBaseUrl,
  extractEntityUuidFromEntityId,
  mustHaveAtLeastOne,
} from "@blockprotocol/type-system";
import { isGraphConflict } from "@local/hash-backend-utils/create-graph-client";
import {
  HashEntity,
  queryEntities,
  queryEntitySubgraph,
  searchEntities,
  serializeQueryEntitiesResponse,
  serializeQueryEntitySubgraphResponse,
  serializeSearchEntitiesResponse,
  queryEntitiesTable,
  summarizeEntities,
  type CreateEntityParameters,
} from "@local/hash-graph-sdk/entity";
import {
  createPolicy,
  deletePolicyById,
  queryPolicies,
} from "@local/hash-graph-sdk/policy";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import {
  canUserReadEntity,
  createEntityWithLinks,
  getLatestEntityById,
  updateEntity,
  updateEntities,
} from "../../../../graph/knowledge/primitive/entity";
import {
  createLinkEntity,
  isEntityLinkEntity,
  updateLinkEntity,
} from "../../../../graph/knowledge/primitive/link-entity";
import { AuthorizationSubjectKind } from "../../../api-types.gen";
import * as Error from "../../../error";
import { graphQLContextToImpureGraphContext } from "../../util";

import type {
  MutationAddEntityViewerArgs,
  MutationArchiveEntitiesArgs,
  MutationArchiveEntityArgs,
  MutationCreateEntityArgs,
  MutationRemoveEntityViewerArgs,
  MutationUpdateEntitiesArgs,
  MutationUpdateEntityArgs,
  Query,
  QueryQueryEntitiesTableArgs,
  QuerySummarizeEntitiesArgs,
  QueryQueryEntitiesArgs,
  QuerySearchEntitiesArgs,
  QueryQueryEntitySubgraphArgs,
  QueryValidateEntityArgs,
  ResolverFn,
} from "../../../api-types.gen";
import type { GraphQLContext, LoggedInGraphQLContext } from "../../../context";
import type {
  Entity,
  EntityId,
  EntityUuid,
  WebId,
} from "@blockprotocol/type-system";
import type { EntityValidationReport } from "@local/hash-graph-sdk/validation";

const reportConflict = (error: unknown): never => {
  if (isGraphConflict(error)) {
    throw Error.code(
      "CONFLICT",
      "The entity has changed. Reload it before saving again.",
    );
  }
  throw error;
};

const checkViewerChange = (
  entityTypeIds: Entity["metadata"]["entityTypeIds"],
) => {
  if (
    entityTypeIds.some(
      (id) =>
        extractBaseUrl(id) === systemEntityTypes.customView.entityTypeBaseUrl,
    )
  ) {
    throw Error.badUserInput("Change visibility in the view editor.");
  }
};

export const createEntityResolver: ResolverFn<
  Promise<Entity>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationCreateEntityArgs
> = async (
  _,
  {
    webId,
    entityUuid: requestedEntityUuid,
    properties,
    entityTypeIds,
    linkedEntities,
    linkData,
    draft,
    makePublic,
  },
  graphQLContext,
) => {
  const { authentication, user } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  let entity: Entity;

  const entityUuid = requestedEntityUuid ?? (generateUuid() as EntityUuid);
  if (makePublic) {
    checkViewerChange(mustHaveAtLeastOne(entityTypeIds));
  }
  const policies: CreateEntityParameters["policies"] = makePublic
    ? [
        {
          name: `public-view-entity-${entityUuid}`,
          effect: "permit",
          actions: ["viewEntity"],
          principal: null,
        } as const,
      ]
    : undefined;

  if (linkData) {
    const { leftEntityId, rightEntityId } = linkData;

    await Promise.all([
      canUserReadEntity(context, authentication, {
        entityId: leftEntityId,
        includeDrafts: draft ?? false,
      }),
      canUserReadEntity(context, authentication, {
        entityId: rightEntityId,
        includeDrafts: draft ?? false,
      }),
    ]);

    entity = await createLinkEntity(context, authentication, {
      webId: webId ?? (user.accountId as WebId),
      entityUuid,
      properties,
      linkData: {
        leftEntityId,
        rightEntityId,
      },
      entityTypeIds: mustHaveAtLeastOne(entityTypeIds),
      draft: draft ?? undefined,
      policies,
    });
  } else {
    entity = await createEntityWithLinks(context, authentication, {
      webId: webId ?? (user.accountId as WebId),
      entityUuid,
      entityTypeIds: mustHaveAtLeastOne(entityTypeIds),
      properties,
      linkedEntities: linkedEntities ?? undefined,
      draft: draft ?? undefined,
      policies,
    });
  }

  return entity;
};

export const summarizeEntitiesResolver: ResolverFn<
  Query["summarizeEntities"],
  Record<string, never>,
  GraphQLContext,
  QuerySummarizeEntitiesArgs
> = async (_, { request }, graphQLContext) =>
  summarizeEntities(
    graphQLContextToImpureGraphContext(graphQLContext),
    graphQLContext.authentication,
    request,
  );

export const queryEntitiesTableResolver: ResolverFn<
  Query["queryEntitiesTable"],
  Record<string, never>,
  GraphQLContext,
  QueryQueryEntitiesTableArgs
> = async (_, { request }, graphQLContext) =>
  queryEntitiesTable(
    graphQLContextToImpureGraphContext(graphQLContext),
    graphQLContext.authentication,
    request,
  );

export const queryEntitiesResolver: ResolverFn<
  Query["queryEntities"],
  Record<string, never>,
  GraphQLContext,
  QueryQueryEntitiesArgs
> = async (_, { request }, graphQLContext) =>
  queryEntities(
    graphQLContextToImpureGraphContext(graphQLContext),
    graphQLContext.authentication,
    request,
  ).then(serializeQueryEntitiesResponse);

export const searchEntitiesResolver: ResolverFn<
  Query["searchEntities"],
  Record<string, never>,
  GraphQLContext,
  QuerySearchEntitiesArgs
> = async (_, { request }, graphQLContext) =>
  searchEntities(
    graphQLContextToImpureGraphContext(graphQLContext),
    graphQLContext.authentication,
    request,
  ).then(serializeSearchEntitiesResponse);

export const queryEntitySubgraphResolver: ResolverFn<
  Query["queryEntitySubgraph"],
  Record<string, never>,
  GraphQLContext,
  QueryQueryEntitySubgraphArgs
> = async (_, { request }, graphQLContext, __) =>
  queryEntitySubgraph(
    graphQLContextToImpureGraphContext(graphQLContext),
    graphQLContext.authentication,
    request,
  ).then(serializeQueryEntitySubgraphResponse);

export const updateEntityResolver: ResolverFn<
  Promise<Entity>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationUpdateEntityArgs
> = async (
  _,
  {
    entityUpdate: {
      draft,
      entityId,
      expectedEditionId,
      propertyPatches,
      entityTypeIds,
    },
  },
  graphQLContext,
) => {
  const { authentication, user } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  const isIncompleteUser = !user.isAccountSignupComplete;
  const isUpdatingOwnEntity =
    entityId === user.entity.metadata.recordId.entityId;

  // The user needs to have completed signup if they aren't updating their own user entity
  if (isIncompleteUser && !isUpdatingOwnEntity) {
    throw Error.forbidden(
      "You must complete the sign-up process to perform this action.",
    );
  }

  const entity = await getLatestEntityById(context, authentication, {
    entityId,
  });

  let updatedEntity: Entity;

  if (isEntityLinkEntity(entity)) {
    updatedEntity = await updateLinkEntity(context, authentication, {
      linkEntity: entity,
      propertyPatches,
      draft: draft ?? undefined,
      expectedEditionId: expectedEditionId ?? undefined,
    }).catch(reportConflict);
  } else {
    updatedEntity = await updateEntity(context, authentication, {
      entity,
      entityTypeIds: entityTypeIds
        ? mustHaveAtLeastOne(entityTypeIds)
        : undefined,
      propertyPatches,
      draft: draft ?? undefined,
      expectedEditionId: expectedEditionId ?? undefined,
    }).catch(reportConflict);
  }

  return updatedEntity;
};

export const updateEntitiesResolver: ResolverFn<
  Promise<Entity[]>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationUpdateEntitiesArgs
> = async (_, { entityUpdates }, graphQLContext) => {
  const { authentication, user } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  if (
    !user.isAccountSignupComplete &&
    entityUpdates.some(
      ({ entityId }) => entityId !== user.entity.metadata.recordId.entityId,
    )
  ) {
    throw Error.forbidden(
      "You must complete the sign-up process to perform this action.",
    );
  }

  const updates = await Promise.all(
    entityUpdates.map(
      async ({
        entityId,
        expectedEditionId,
        entityTypeIds,
        propertyPatches,
        draft,
      }) => {
        const entity = await getLatestEntityById(context, authentication, {
          entityId,
        });
        return {
          entity,
          entityTypeIds:
            !isEntityLinkEntity(entity) && entityTypeIds
              ? mustHaveAtLeastOne(entityTypeIds)
              : undefined,
          propertyPatches,
          draft: draft ?? undefined,
          expectedEditionId: expectedEditionId ?? undefined,
        };
      },
    ),
  );

  return updateEntities(context, authentication, updates).catch(reportConflict);
};

export const validateEntityResolver: ResolverFn<
  Promise<EntityValidationReport | undefined>,
  Record<string, never>,
  LoggedInGraphQLContext,
  QueryValidateEntityArgs
> = async (_, params, graphQLContext) => {
  const { authentication } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  const response = await HashEntity.validate(
    context.graphApi,
    authentication,
    params,
  );

  return response;
};

export const archiveEntityResolver: ResolverFn<
  Promise<boolean>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationArchiveEntityArgs
> = async (_, { entityId, expectedEditionId }, graphQLContext) => {
  const { authentication } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  const entity = await getLatestEntityById(context, authentication, {
    entityId,
  });

  await entity
    .archive(
      context.graphApi,
      authentication,
      context.provenance,
      expectedEditionId ?? undefined,
    )
    .catch(reportConflict);

  return true;
};

export const archiveEntitiesResolver: ResolverFn<
  Promise<boolean>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationArchiveEntitiesArgs
> = async (_, { entityIds }, graphQLContext) => {
  const { authentication } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  const archivedEntities: HashEntity[] = [];

  const entitiesThatCouldNotBeArchived: EntityId[] = [];

  await Promise.all(
    entityIds.map(async (entityId) => {
      try {
        const entity = await getLatestEntityById(context, authentication, {
          entityId,
        });

        await entity.archive(
          context.graphApi,
          authentication,
          context.provenance,
        );

        archivedEntities.push(entity);
      } catch {
        entitiesThatCouldNotBeArchived.push(entityId);
      }
    }),
  );

  if (entitiesThatCouldNotBeArchived.length > 0) {
    await Promise.all(
      archivedEntities.map((entity) =>
        entity.unarchive(context.graphApi, authentication, context.provenance),
      ),
    );

    throw Error.internal(
      `Couldn't archive entities with IDs ${entityIds.join(", ")}`,
    );
  }

  return true;
};

export const addEntityViewerResolver: ResolverFn<
  Promise<boolean>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationAddEntityViewerArgs
> = async (_, { entityId, viewer }, graphQLContext) => {
  if (viewer.kind !== AuthorizationSubjectKind.Public) {
    throw Error.badUserInput("Only public viewers can be added to an entity");
  }

  const { authentication } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  const entity = await getLatestEntityById(context, authentication, {
    entityId,
  });
  checkViewerChange(entity.metadata.entityTypeIds);
  const entityUuid = extractEntityUuidFromEntityId(entityId);
  await createPolicy(context.graphApi, authentication, {
    name: `public-view-entity-${entityUuid}`,
    effect: "permit",
    actions: ["viewEntity"],
    principal: null,
    resource: {
      type: "entity",
      id: entityUuid,
    },
  });

  return true;
};

export const removeEntityViewerResolver: ResolverFn<
  Promise<boolean>,
  Record<string, never>,
  LoggedInGraphQLContext,
  MutationRemoveEntityViewerArgs
> = async (_, { entityId, viewer }, graphQLContext) => {
  if (viewer.kind !== AuthorizationSubjectKind.Public) {
    throw Error.badUserInput(
      "Only public viewers can be removed from an entity",
    );
  }

  const { authentication } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  const entity = await getLatestEntityById(context, authentication, {
    entityId,
  });
  checkViewerChange(entity.metadata.entityTypeIds);
  const entityUuid = extractEntityUuidFromEntityId(entityId);
  const [policy] = await queryPolicies(context.graphApi, authentication, {
    name: `public-view-entity-${entityUuid}`,
    principal: {
      filter: "unconstrained",
    },
  });

  if (!policy) {
    return true; // No policy to delete, nothing to do
  }

  await deletePolicyById(context.graphApi, authentication, policy.id);

  return true;
};
