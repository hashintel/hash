import { Result } from "effect";

import {
  type EntityRootType,
  isEntityVertex,
  type QueryTemporalAxesUnresolved,
  type Subgraph,
} from "@blockprotocol/graph";
import {
  extractDraftIdFromEntityId,
  extractEntityUuidFromEntityId,
  extractWebIdFromEntityId,
} from "@blockprotocol/type-system";
import { typedKeys } from "@local/advanced-types/typed-entries";
import { publicUserAccountId } from "@local/hash-backend-utils/public-user-account-id";
import { actorHeaders } from "@local/hash-graph-client";
import {
  ConversationClassificationError,
  ensureConversationClassificationsPreserved,
} from "@local/hash-graph-sdk/conversation-entity-restrictions";
import {
  type CreateEntityParameters,
  type DiffEntityInput,
  HashEntity,
  HashLinkEntity,
  type PatchEntityParameters,
  queryEntities,
  queryEntitySubgraph,
  summarizeEntities,
} from "@local/hash-graph-sdk/entity";
import { parseEntityIdTarget } from "@local/hash-graph-sdk/hashql-queries";
import { getActorGroupRole } from "@local/hash-graph-sdk/principal/actor-group";
import { timeInstantTemporalAxes } from "@local/hash-graph-sdk/temporal-axes";
import {
  enabledFeatureFlagsPropertyBaseUrl,
  shortnamePropertyBaseUrl,
} from "@local/hash-graph-sdk/user-entity-restrictions";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";
import { simplifyProperties } from "@local/hash-isomorphic-utils/simplify-properties";
import { Program } from "@local/hashql";
import * as Draft from "@local/hashql/Draft";

import * as GraphQlError from "../../../graphql/error";
import { linkedTreeFlatten } from "../../../util";
import {
  hasMatchingUserKratosSession,
  runHashqlProgram,
} from "../../hashql-client";
import { afterCreateEntityHooks } from "./entity/after-create-entity-hooks";
import { afterUpdateEntityHooks } from "./entity/after-update-entity-hooks";
import { beforeCreateEntityHooks } from "./entity/before-create-entity-hooks";
import { beforeUpdateEntityHooks } from "./entity/before-update-entity-hooks";
import { createLinkEntity, isEntityLinkEntity } from "./link-entity";

import type {
  EntityDefinition,
  LinkedEntityDefinition,
} from "../../../graphql/api-types.gen";
import type { ImpureGraphFunction } from "../../context-types";
import type {
  BaseUrl,
  Entity,
  EntityEditionId,
  EntityId,
  LinkData,
  PropertyObject,
  PropertyPatchOperation,
  TeamId,
  TypeIdsAndPropertiesForEntity,
  VersionedUrl,
  WebId,
} from "@blockprotocol/type-system";
import type { Subtype } from "@local/advanced-types/subtype";
import type { ActionName } from "@local/hash-graph-authorization/types";
import type {
  DiffEntityResult,
  Filter,
  HasPermissionForEntitiesParams,
} from "@local/hash-graph-client";
import type {
  UserPermissions,
  UserPermissionsOnEntities,
} from "@local/hash-graph-sdk/authorization";
import type { TraversalPath } from "@local/hash-graph-store/types";
import type { UserProperties } from "@local/hash-isomorphic-utils/system-types/user";

/** @todo: potentially directly export this from the subgraph package */
export type PropertyValue = PropertyObject[BaseUrl];

type CreateEntityFunction<Properties extends TypeIdsAndPropertiesForEntity> =
  ImpureGraphFunction<
    Omit<CreateEntityParameters<Properties>, "linkData" | "provenance"> & {
      outgoingLinks?: (Omit<
        CreateEntityParameters,
        "linkData" | "provenance"
      > & {
        linkData: Omit<LinkData, "leftEntityId">;
      })[];
    },
    Promise<HashEntity<Properties>>
  >;

type CreateEntityWithLinksFunction<
  Properties extends TypeIdsAndPropertiesForEntity,
> = ImpureGraphFunction<
  Omit<CreateEntityParameters<Properties>, "linkData" | "provenance"> & {
    linkedEntities?: LinkedEntityDefinition[];
  },
  Promise<HashEntity<Properties>>,
  false,
  true
>;

/**
 * Create an entity.
 */
export const createEntity = async <
  Properties extends TypeIdsAndPropertiesForEntity,
>(
  ...args: Parameters<CreateEntityFunction<Properties>>
): ReturnType<CreateEntityFunction<Properties>> => {
  const [context, authentication, params] = args;
  const { outgoingLinks, ...createParams } = params;

  const { graphApi, provenance } = context;
  const { actorId } = authentication;

  let properties = params.properties;

  for (const beforeCreateHook of beforeCreateEntityHooks) {
    if (createParams.entityTypeIds.includes(beforeCreateHook.entityTypeId)) {
      const { properties: hookReturnedProperties } =
        await beforeCreateHook.callback({
          context,
          properties,
          authentication,
        });

      properties = hookReturnedProperties;
    }
  }

  const entity = await HashEntity.create<Properties>(
    graphApi,
    { actorId },
    {
      ...createParams,
      properties,
      provenance,
    },
  );

  for (const createOutgoingLinkParams of outgoingLinks ?? []) {
    await createLinkEntity(context, authentication, {
      ...createOutgoingLinkParams,
      linkData: {
        ...createOutgoingLinkParams.linkData,
        leftEntityId: entity.metadata.recordId.entityId,
      },
    });
  }

  for (const afterCreateHook of afterCreateEntityHooks) {
    if (entity.metadata.entityTypeIds.includes(afterCreateHook.entityTypeId)) {
      void afterCreateHook
        .callback({
          context,
          entity,
          authentication,
        })
        .catch((error) => {
          context.logger?.error("After-create entity hook failed", {
            actorId: authentication.actorId,
            entityId: entity.metadata.recordId.entityId,
            entityTypeId: afterCreateHook.entityTypeId,
            error,
          });
        });
    }
  }

  return entity;
};

type GetLatestEntityByIdFunction<
  Properties extends TypeIdsAndPropertiesForEntity =
    TypeIdsAndPropertiesForEntity,
> = ImpureGraphFunction<
  {
    entityId: EntityId;
  },
  Promise<HashEntity<Properties>>
>;

/**
 * Queries the latest unarchived edition for `(webId, entityUuid, draftId)` at `now`.
 *
 * Pass `draftId = ""` for the live edition (`None()`) or a draft UUID for a specific draft series
 * (`Some(DraftId(Uuid(draftId)))`).
 */
const latestEntityByIdProgram = Draft.program(
  {
    webId: String,
    entityUuid: String,
    draftId: String,
    now: BigInt,
  },
  ($, { webId, entityUuid, draftId, now }) => {
    const { None, Some } = $.prelude();
    const { core, graph } = $.modules();
    const { Uuid } = core.uuid;
    const { ActorGroupEntityUuid } =
      graph.modules.types.modules.principal.modules.actor_group.values;
    const { WebId } =
      graph.modules.types.modules.principal.modules.actor_group.modules.web
        .values;
    const { DraftId, EntityUuid } =
      graph.modules.types.modules.knowledge.modules.entity.values;

    return $.query
      .entities(timeInstantTemporalAxes(now))
      .filter("vertex", (_, vertex) => {
        const isNotArchived = $.isFalse(vertex.metadata.archived);
        const isEntityUuid = $.eq(
          vertex.metadata.record_id.entity_id.entity_uuid,
          EntityUuid(Uuid(entityUuid)),
        );
        const isWebId = $.eq(
          vertex.metadata.record_id.entity_id.web_id,
          WebId(ActorGroupEntityUuid(Uuid(webId))),
        );

        // HACK(BE-XXX): use type classes, type narrowing and/or deserialisation protocols instead
        const isDraftId = $.eq(
          vertex.metadata.record_id.entity_id.draft_id,
          $.if($.eq(draftId, ""), {
            then: () => None(),
            else: () => Some(DraftId(Uuid(draftId))),
          }),
        );

        return isNotArchived.and(isEntityUuid).and(isWebId).and(isDraftId);
      })
      .collect();
  },
).pipe(Result.getOrThrow, Program.program);

/**
 * Checks whether an unarchived edition matching `(webId, entityUuid, draftId, includeDrafts)` is
 * readable at `now`.
 *
 * When `draftId` is non-empty, requires that exact draft; otherwise accepts live and any draft when
 * `includeDrafts` is `true`, or live (`$.isNone(draft_id)`) when `false`. Uses `.collect()` because
 * `::graph::tail` does not yet expose an existence or count tail. The program reads no field of an
 * entity outside its filter, so a run that asks for partial entities fetches none.
 */
const canUserReadEntityProgram = Draft.program(
  {
    webId: String,
    entityUuid: String,
    draftId: String,
    includeDrafts: Boolean,
    now: BigInt,
  },
  ($, { webId, entityUuid, draftId, includeDrafts, now }) => {
    const { "==": eq, Some } = $.prelude();
    const { core, graph } = $.modules();
    const { Uuid } = core.uuid;
    const { ActorGroupEntityUuid } =
      graph.modules.types.modules.principal.modules.actor_group.values;
    const { WebId } =
      graph.modules.types.modules.principal.modules.actor_group.modules.web
        .values;
    const { DraftId, EntityUuid } =
      graph.modules.types.modules.knowledge.modules.entity.values;

    return $.query
      .entities(timeInstantTemporalAxes(now))
      .filter("vertex", (_, vertex) => {
        const isNotArchived = $.isFalse(vertex.metadata.archived);
        const isEntityUuid = $.eq(
          vertex.metadata.record_id.entity_id.entity_uuid,
          EntityUuid(Uuid(entityUuid)),
        );
        const isWebId = $.eq(
          vertex.metadata.record_id.entity_id.web_id,
          WebId(ActorGroupEntityUuid(Uuid(webId))),
        );
        const matchesDraftPolicy = $.if($.ne(draftId, ""), {
          then: () =>
            eq(
              vertex.metadata.record_id.entity_id.draft_id,
              Some(DraftId(Uuid(draftId))),
            ),
          else: () =>
            $.if(includeDrafts, {
              then: () => true,
              else: () =>
                $.isNone(vertex.metadata.record_id.entity_id.draft_id),
            }),
        });

        return isNotArchived
          .and(isEntityUuid)
          .and(isWebId)
          .and(matchesDraftPolicy);
      })
      .collect();
  },
).pipe(Result.getOrThrow, Program.program);

const missingEntityError = (entityId: EntityId): Error =>
  new Error(
    `Entity with entityId ${entityId} doesn't exist or cannot be accessed by requesting user.`,
  );

const duplicateEntityError = (
  entityId: EntityId,
  unexpectedEntityIds: readonly EntityId[],
): Error =>
  new Error(
    `Latest entity with entityId ${entityId} returned more than one result with ids: ${unexpectedEntityIds.join(", ")}`,
  );

/**
 * Get the latest edition of an entity by its entityId. See notes on params.
 *
 * This function does NOT implement:
 * 1. The ability to get the latest draft version without knowing its id.
 * 2. The ability to get ALL versions of an entity at a given timestamp, i.e. if there is a live and one or more drafts
 *    – use {@link getEntitySubgraphResponse} instead, includeDrafts, and match on its webId and uuid
 *
 * @param params.entityId the id of the entity, in one of the following formats:
 *    - `[webUuid]~[entityUuid]` for the 'live', non-draft version of the entity
 *    - `[webUuid]~[entityUuid]~[draftUuid]` for a specific draft series identified by the draftUuid.
 *    - Each entity may have either no live version and a single draft series, or one live version and zero to many
 *   draft series representing potential updates to the entity.
 *
 * @throws Error if one of the following is true:
 *   1. if the entityId does not exist or is inaccessible to the requesting user
 *   2. if there is somehow more than one edition for the requested entityId at the current time, which is an internal
 *   fault
 */
export const getLatestEntityById = async <
  Properties extends TypeIdsAndPropertiesForEntity =
    TypeIdsAndPropertiesForEntity,
>(
  ...args: Parameters<GetLatestEntityByIdFunction<Properties>>
): ReturnType<GetLatestEntityByIdFunction<Properties>> => {
  const [context, authentication, { entityId }] = args;

  const { webId, entityUuid, draftId } = parseEntityIdTarget(entityId);

  // All GraphQL entity queries require a signed-in Kratos user; fall back to `GraphApi` only when
  // `hash-api` runs internally as a non-session machine actor (such as `systemAccountId`).
  if (hasMatchingUserKratosSession(context, authentication)) {
    const {
      value: [entity, ...unexpectedEntities],
    } = await runHashqlProgram(context, latestEntityByIdProgram, {
      webId,
      entityUuid,
      draftId: draftId ?? "",
      now: BigInt(Date.now()),
    });

    if (unexpectedEntities.length > 0) {
      throw duplicateEntityError(
        entityId,
        unexpectedEntities.map(
          (unexpectedEntity) =>
            HashEntity.fromHashql(unexpectedEntity).entityId,
        ),
      );
    }

    if (entity === undefined) {
      throw missingEntityError(entityId);
    }

    return HashEntity.fromHashql<Properties>(entity);
  }

  const allFilter: Filter[] = [
    {
      equal: [{ path: ["uuid"] }, { parameter: entityUuid }],
    },
    {
      equal: [{ path: ["webId"] }, { parameter: webId }],
    },
    { equal: [{ path: ["archived"] }, { parameter: false }] },
  ];

  if (draftId) {
    /**
     * If the requested entityId includes a draftId, we know we're looking for a specific draft
     */
    allFilter.push({
      equal: [{ path: ["draftId"] }, { parameter: draftId }],
    });
  } else {
    /**
     * If the entityId does not contain a draftId, exclude any draft versions of the entity.
     * Otherwise, a request for an entityId unqualified by a draftId might return a live version
     * and one or more draft versions, which is currently an error in the function.
     */
    allFilter.push({
      not: { exists: { path: ["draftId"] } },
    });
  }

  const {
    entities: [entity, ...unexpectedEntities],
  } = await queryEntities<Properties>(context, authentication, {
    filter: {
      all: allFilter,
    },
    temporalAxes: currentTimeInstantTemporalAxes,
    includeDrafts: Boolean(draftId),
    includePermissions: false,
  });

  if (unexpectedEntities.length > 0) {
    throw duplicateEntityError(
      entityId,
      unexpectedEntities.map(
        (unexpectedEntity) => unexpectedEntity.metadata.recordId.entityId,
      ),
    );
  }

  if (entity === undefined) {
    throw missingEntityError(entityId);
  }

  return entity;
};

/**
 * Check whether the requested entityId exists and is accessible by the requesting user.
 * Useful when creating links to check that a given entityId is a valid link target without needing its contents.
 *
 * If the existence of ONLY a draft version is acceptable, pass includeDrafts: true.
 *
 * @param params.entityId the id of the entity, in one of the following formats:
 *    - `[webUuid]~[entityUuid]` for the 'live', non-draft version of the entity
 *    - `[webUuid]~[entityUuid]~[draftUuid]` for a specific draft series identified by the draftUuid.
 *    - Each entity may have either no live version and a single draft series, or one live version and zero to many
 *   draft series representing potential updates to the entity.
 * @param params.includeDrafts
 *    - count the existence of a draft as the entity existing.
 *    - this parameter will be treated as `true` if an entityId CONTAINING a draftUuid is passed
 *    - useful for when creating a draft link or link to/from a draft entity, because a draft source/target is
 *   permissible
 *
 * @returns true if at least one version of the entity exists
 * @throws Error if the entity does not exist as far as the requesting user is concerned
 */
export const canUserReadEntity: ImpureGraphFunction<
  {
    entityId: EntityId;
    includeDrafts: boolean;
  },
  Promise<boolean>
> = async (context, authentication, params) => {
  const { entityId, includeDrafts } = params;

  const { webId, entityUuid, draftId } = parseEntityIdTarget(entityId);

  if (hasMatchingUserKratosSession(context, authentication)) {
    const { value: entities } = await runHashqlProgram(
      context,
      canUserReadEntityProgram,
      {
        webId,
        entityUuid,
        draftId: draftId ?? "",
        includeDrafts,
        now: BigInt(Date.now()),
      },
      { unsafePartialEntities: true }, // we don't read any entities, we are only counting them
    );

    if (entities.length === 0) {
      throw missingEntityError(entityId);
    }

    return true;
  }

  const allFilter: Filter[] = [
    {
      equal: [{ path: ["uuid"] }, { parameter: entityUuid }],
    },
    {
      equal: [{ path: ["webId"] }, { parameter: webId }],
    },
    { equal: [{ path: ["archived"] }, { parameter: false }] },
  ];

  if (draftId) {
    /**
     * If the requested entityId includes a draftId, we know we're looking for a specific draft
     */
    allFilter.push({
      equal: [{ path: ["draftId"] }, { parameter: draftId }],
    });
  }

  const { count } = await summarizeEntities(context, authentication, {
    filter: {
      all: allFilter,
    },
    temporalAxes: currentTimeInstantTemporalAxes,
    includeDrafts: Boolean(draftId) || includeDrafts,
    includeCount: true,
  });

  // Deny on a missing/zero count rather than failing open: a permission check must not
  // grant access when the count is absent (`count` is typed optional on the response).
  if (!count) {
    throw missingEntityError(entityId);
  }

  return true;
};

/**
 * Create an entity along with any new/existing entities specified through links.
 */
export const createEntityWithLinks = async <
  Properties extends TypeIdsAndPropertiesForEntity,
>(
  ...args: Parameters<CreateEntityWithLinksFunction<Properties>>
): ReturnType<CreateEntityWithLinksFunction<Properties>> => {
  const [context, authentication, params] = args;
  const {
    entityTypeIds,
    properties,
    linkedEntities,
    entityUuid,
    policies,
    ...createParams
  } = params;

  const entitiesInTree = linkedTreeFlatten<
    EntityDefinition,
    LinkedEntityDefinition,
    "linkedEntities",
    "entity"
  >(
    {
      entityTypeIds,
      entityProperties: properties,
      linkedEntities,
    },
    "linkedEntities",
    "entity",
  );

  /**
   * @todo Once the graph API validates the required links of entities on creation, this may have to be reworked in
   *   order to create valid entities. this code currently creates entities first, then links them together. See
   *   https://linear.app/hash/issue/H-2986
   */
  const entities = await Promise.all(
    entitiesInTree.map(async (definition) => {
      const { existingEntityId, parentIndex, meta } = definition;

      if (
        !existingEntityId &&
        (!definition.entityProperties || !definition.entityTypeIds)
      ) {
        throw new Error(
          `One of existingEntityId or (entityProperties && entityTypeIds) must be provided in linked entity definition: ${JSON.stringify(
            definition,
          )}`,
        );
      }

      /**
       * This will throw an error if existingEntityId does not have a draftId and there is no live version of the
       * entity being linked to. We currently only use this field for updating block collections, which do not link to
       * draft entities, but would need changing if we change this. H-2430 which would introduce draft/live versions of
       * pages which may affect this.
       */
      const isRootEntity = definition.parentIndex === -1;

      const entity = existingEntityId
        ? await getLatestEntityById<Properties>(context, authentication, {
            entityId: existingEntityId,
          })
        : await createEntity<Properties>(context, authentication, {
            ...createParams,
            ...(isRootEntity ? { entityUuid, policies } : {}),
            properties: definition.entityProperties!,
            entityTypeIds:
              definition.entityTypeIds as Properties["entityTypeIds"],
          });

      return {
        link: meta
          ? {
              parentIndex,
              meta,
            }
          : undefined,
        entity,
      };
    }),
  );

  let rootEntity: HashEntity<Properties>;
  if (entities[0]) {
    // First element will be the root entity.
    rootEntity = entities[0].entity;
  } else {
    throw GraphQlError.internal("Could not create entity tree");
  }

  await Promise.all(
    entities.map(async ({ link, entity }) => {
      if (link) {
        const parentEntity = entities[link.parentIndex];
        if (!parentEntity) {
          throw GraphQlError.notFound("Could not find parent entity");
        }

        // links are created as an outgoing link from the parent entity to the children.
        await createLinkEntity(context, authentication, {
          ...createParams,
          properties: { value: {} },
          linkData: {
            leftEntityId: parentEntity.entity.metadata.recordId.entityId,
            rightEntityId: entity.metadata.recordId.entityId,
          },
          entityTypeIds: [link.meta.linkEntityTypeId],
          draft:
            /** If either side of the link is a draft entity, the link entity must be draft also */
            params.draft ||
            !!extractDraftIdFromEntityId(entity.metadata.recordId.entityId),
        });
      }
    }),
  );

  return rootEntity;
};

type UpdateEntityFunction<Properties extends TypeIdsAndPropertiesForEntity> =
  ImpureGraphFunction<
    {
      entity: HashEntity<Properties>;
      entityTypeIds?: [VersionedUrl, ...VersionedUrl[]];
      propertyPatches?: PropertyPatchOperation[];
      draft?: boolean;
      archived?: boolean;
    },
    Promise<HashEntity<Properties>>,
    false,
    true
  >;

const prepareEntityUpdate: ImpureGraphFunction<
  Parameters<UpdateEntityFunction<TypeIdsAndPropertiesForEntity>>[2],
  Promise<PatchEntityParameters>,
  false,
  true
> = async (context, authentication, params) => {
  const { entity, entityTypeIds, propertyPatches } = params;

  for (const beforeUpdateHook of beforeUpdateEntityHooks) {
    if (entity.metadata.entityTypeIds.includes(beforeUpdateHook.entityTypeId)) {
      await beforeUpdateHook.callback({
        context,
        previousEntity: entity,
        propertyPatches: propertyPatches ?? [],
        authentication,
      });
    }
  }

  /**
   * The SDK's patch method auto-enforces the base user property whitelist.
   * Here we extend it with properties that have special authorization
   * (validated by the before-update hook which runs above).
   *
   * - enabledFeatureFlags: the hook checks admin privileges
   * - shortname: the hook allows it only for incomplete users (first-time signup)
   */
  const additionalAllowedUrls = new Set([enabledFeatureFlagsPropertyBaseUrl]);

  const { shortname } = simplifyProperties<UserProperties>(
    entity.properties as UserProperties,
  );
  if (!shortname) {
    additionalAllowedUrls.add(shortnamePropertyBaseUrl);
  }

  return {
    entityTypeIds,
    draft: params.draft,
    propertyPatches,
    provenance: context.provenance,
    archived: params.archived,
    additionalAllowedPropertyBaseUrls: additionalAllowedUrls,
  };
};

const runAfterEntityUpdateHooks: ImpureGraphFunction<
  Parameters<UpdateEntityFunction<TypeIdsAndPropertiesForEntity>>[2] & {
    updatedEntity: HashEntity;
  },
  void,
  false,
  true
> = (context, authentication, { entity, propertyPatches, updatedEntity }) => {
  for (const afterUpdateHook of afterUpdateEntityHooks) {
    if (entity.metadata.entityTypeIds.includes(afterUpdateHook.entityTypeId)) {
      void afterUpdateHook.callback({
        context,
        previousEntity: entity,
        propertyPatches: propertyPatches ?? [],
        authentication,
        updatedEntity,
      });
    }
  }
};

export const updateEntities: ImpureGraphFunction<
  Parameters<UpdateEntityFunction<TypeIdsAndPropertiesForEntity>>[2][],
  Promise<HashEntity[]>,
  false,
  true
> = async (context, authentication, updates) => {
  const typeTransitions = updates.flatMap((update) =>
    !isEntityLinkEntity(update.entity) && update.entityTypeIds
      ? [
          {
            previousEntityTypeIds: update.entity.metadata.entityTypeIds,
            nextEntityTypeIds: update.entityTypeIds,
          },
        ]
      : [],
  );
  if (typeTransitions.length > 0) {
    try {
      await ensureConversationClassificationsPreserved({
        graphApi: context.graphApi,
        authentication,
        transitions: typeTransitions,
      });
    } catch (error) {
      if (error instanceof ConversationClassificationError) {
        throw GraphQlError.forbidden(error.message);
      }
      throw error;
    }
  }

  const patches = await Promise.all(
    updates.map(async (update) => {
      const params = isEntityLinkEntity(update.entity)
        ? {
            propertyPatches: update.propertyPatches,
            draft: update.draft,
            provenance: context.provenance,
          }
        : await prepareEntityUpdate(context, authentication, update);
      return update.entity.preparePatch(params);
    }),
  );

  const data = await context.graphApi.patchEntities(
    patches,
    actorHeaders(authentication.actorId),
  );
  if (data.length !== updates.length) {
    throw new Error("Bulk update returned an unexpected number of entities");
  }
  return data.map((entity, index) => {
    const update = updates[index];
    if (!update) {
      throw new Error("Bulk update returned more entities than requested");
    }
    const updatedEntity = isEntityLinkEntity(update.entity)
      ? new HashLinkEntity(entity)
      : new HashEntity(entity);
    if (!isEntityLinkEntity(update.entity)) {
      runAfterEntityUpdateHooks(context, authentication, {
        ...update,
        updatedEntity,
      });
    }
    return updatedEntity;
  });
};

/**
 * Update an entity.
 */
export const updateEntity = async <
  Properties extends TypeIdsAndPropertiesForEntity,
>(
  ...args: Parameters<UpdateEntityFunction<Properties>>
): ReturnType<UpdateEntityFunction<Properties>> => {
  const [context, authentication, params] = args;
  const { entity } = params;
  const patch = await prepareEntityUpdate(context, authentication, params);
  let updatedEntity: HashEntity<Properties>;
  try {
    updatedEntity = await entity.patch(context.graphApi, authentication, patch);
  } catch (error) {
    if (error instanceof ConversationClassificationError) {
      throw GraphQlError.forbidden(error.message);
    }
    throw error;
  }
  runAfterEntityUpdateHooks(context, authentication, {
    ...params,
    updatedEntity,
  });
  return updatedEntity;
};

/**
 * Get the incoming links of an entity.
 *
 * @param params.entity - the entity
 * @param params.linkEntityType (optional) - the specific link entity type of the incoming links
 */
export const getEntityIncomingLinks: ImpureGraphFunction<
  {
    entityId: EntityId;
    linkEntityTypeId?: VersionedUrl;
    includeDrafts?: boolean;
  },
  Promise<HashLinkEntity[]>
> = async (context, authentication, params) => {
  const { entityId, includeDrafts = false } = params;
  const filter: Filter = {
    all: [
      {
        equal: [
          { path: ["rightEntity", "uuid"] },
          {
            parameter: extractEntityUuidFromEntityId(entityId),
          },
        ],
      },
      {
        equal: [
          { path: ["rightEntity", "webId"] },
          {
            parameter: extractWebIdFromEntityId(entityId),
          },
        ],
      },
      {
        equal: [{ path: ["archived"] }, { parameter: false }],
      },
    ],
  };

  if (params.linkEntityTypeId) {
    filter.all.push({
      equal: [
        { path: ["type", "versionedUrl"] },
        {
          parameter: params.linkEntityTypeId,
        },
      ],
    });
  }

  return await queryEntities(context, authentication, {
    filter,
    temporalAxes: currentTimeInstantTemporalAxes,
    includeDrafts,
    includePermissions: false,
  }).then(({ entities }) =>
    entities.map((linkEntity) => {
      if (!isEntityLinkEntity(linkEntity)) {
        throw new Error(
          `Entity with ID ${linkEntity.metadata.recordId.entityId} is not a link entity.`,
        );
      }
      return linkEntity;
    }),
  );
};

/**
 * Get the outgoing links of an entity.
 *
 * @param params.entityId - the entityId of the entity to get the outgoing links of
 * @param [params.linkEntityTypeVersionedUrl] (optional) – the specific link type of the outgoing links to filter to
 * @param [params.rightEntityId] (optional) – limit returned links to those with the specified right entity
 */
export const getEntityOutgoingLinks: ImpureGraphFunction<
  {
    entityId: EntityId;
    linkEntityTypeVersionedUrl?: VersionedUrl;
    rightEntityId?: EntityId;
    includeDrafts?: boolean;
  },
  Promise<HashLinkEntity[]>
> = async (context, authentication, params) => {
  const {
    entityId,
    linkEntityTypeVersionedUrl,
    rightEntityId,
    includeDrafts = false,
  } = params;

  const filter: Filter = {
    all: [
      {
        equal: [
          { path: ["leftEntity", "uuid"] },
          {
            parameter: extractEntityUuidFromEntityId(entityId),
          },
        ],
      },
      {
        equal: [
          { path: ["leftEntity", "webId"] },
          {
            parameter: extractWebIdFromEntityId(entityId),
          },
        ],
      },
      {
        equal: [{ path: ["archived"] }, { parameter: false }],
      },
    ],
  };

  if (linkEntityTypeVersionedUrl) {
    filter.all.push({
      equal: [
        { path: ["type", "versionedUrl"] },
        {
          parameter: linkEntityTypeVersionedUrl,
        },
      ],
    });
  }

  if (rightEntityId) {
    filter.all.push(
      {
        equal: [
          { path: ["rightEntity", "uuid"] },
          {
            parameter: extractEntityUuidFromEntityId(rightEntityId),
          },
        ],
      },
      {
        equal: [
          { path: ["rightEntity", "webId"] },
          {
            parameter: extractWebIdFromEntityId(rightEntityId),
          },
        ],
      },
    );
  }

  return await queryEntities(context, authentication, {
    filter,
    temporalAxes: currentTimeInstantTemporalAxes,
    includeDrafts,
    includePermissions: false,
  }).then(({ entities }) =>
    entities.map((linkEntity) => {
      if (!isEntityLinkEntity(linkEntity)) {
        throw new Error(
          `Entity with ID ${linkEntity.metadata.recordId.entityId} is not a link entity.`,
        );
      }
      return new HashLinkEntity(linkEntity);
    }),
  );
};

/**
 * Get subgraph rooted at the entity.
 *
 * @param params.entityId - the entityId of the entity
 * @param params.graphResolveDepths - the custom resolve depths of the subgraph
 */
export const getLatestEntityRootedSubgraph: ImpureGraphFunction<
  {
    entityId: EntityId;
    traversalPaths: TraversalPath[];
  },
  Promise<Subgraph<EntityRootType<HashEntity>>>,
  false,
  true
> = async (context, authentication, params) => {
  const { entityId, traversalPaths } = params;

  const { subgraph } = await queryEntitySubgraph(context, authentication, {
    filter: {
      all: [
        {
          equal: [
            { path: ["uuid"] },
            {
              parameter: extractEntityUuidFromEntityId(entityId),
            },
          ],
        },
        {
          equal: [
            { path: ["webId"] },
            {
              parameter: extractWebIdFromEntityId(entityId),
            },
          ],
        },
        { equal: [{ path: ["archived"] }, { parameter: false }] },
      ],
    },
    traversalPaths,
    temporalAxes: currentTimeInstantTemporalAxes,
    includeDrafts: false,
    includePermissions: false,
  });

  return subgraph;
};

/**
 * Checks if the actor has permission for the given entities.
 *
 * Returns a map of entity IDs to the edition IDs that the actor has permission for. If the actor
 * has no permission for an entity, it will not be included in the map.
 */
export const hasPermissionForEntities: ImpureGraphFunction<
  Subtype<
    HasPermissionForEntitiesParams,
    {
      entityIds: EntityId[];
      action: Subtype<
        ActionName,
        "viewEntity" | "updateEntity" | "archiveEntity"
      >;
      temporalAxes: QueryTemporalAxesUnresolved;
      includeDrafts: boolean;
    }
  >,
  Promise<Record<EntityId, [EntityEditionId, ...EntityEditionId[]]>>
> = async ({ graphApi }, { actorId }, params) =>
  graphApi
    .hasPermissionForEntities(params, actorHeaders(actorId))
    .then(
      (data) =>
        data as Record<EntityId, [EntityEditionId, ...EntityEditionId[]]>,
    );

export const checkEntityPermission: ImpureGraphFunction<
  {
    entityId: EntityId;
    permission: Subtype<
      ActionName,
      "viewEntity" | "updateEntity" | "archiveEntity"
    >;
  },
  Promise<boolean>
> = async (context, authentication, params) =>
  hasPermissionForEntities(context, authentication, {
    action: params.permission,
    entityIds: [params.entityId],
    includeDrafts: true,
    temporalAxes: currentTimeInstantTemporalAxes,
  }).then((data) => !!data[params.entityId]);

export const checkPermissionsOnEntity: ImpureGraphFunction<
  { entity: Pick<Entity, "metadata"> },
  Promise<UserPermissions>
> = async (graphContext, { actorId }, params) => {
  const { entity } = params;

  const { entityId } = entity.metadata.recordId;

  const isAccountGroup = entity.metadata.entityTypeIds.includes(
    systemEntityTypes.organization.entityTypeId,
  );

  const isPublicUser = actorId === publicUserAccountId;

  const [entityEditable, membersEditable] = await Promise.all([
    isPublicUser
      ? Promise.resolve(false)
      : await checkEntityPermission(
          graphContext,
          { actorId },
          { entityId, permission: "updateEntity" },
        ),
    isAccountGroup
      ? isPublicUser
        ? Promise.resolve(false)
        : await getActorGroupRole(
            graphContext.graphApi,
            { actorId },
            {
              actorId,
              actorGroupId: extractEntityUuidFromEntityId(entityId) as
                | WebId
                | TeamId,
            },
          ).then((role) => role === "administrator")
      : null,
  ]);

  return {
    edit: entityEditable,
    view: true,
    editPermissions: entityEditable,
    viewPermissions: entityEditable,
    editMembers: membersEditable,
  };
};

export const checkPermissionsOnEntitiesInSubgraph: ImpureGraphFunction<
  { subgraph: Subgraph },
  Promise<UserPermissionsOnEntities>
> = async (graphContext, authentication, params) => {
  const { subgraph } = params;

  const entities: Entity[] = [];
  for (const editionMap of Object.values(subgraph.vertices)) {
    const latestEditionTimestamp = typedKeys(editionMap).sort().pop()!;
    const latestEdition = editionMap[latestEditionTimestamp];

    if (!latestEdition) {
      throw new Error("No latest edition found");
    }

    if (isEntityVertex(latestEdition)) {
      entities.push(latestEdition.inner);
    }
  }

  const userPermissionsOnEntities: UserPermissionsOnEntities = {};
  await Promise.all(
    entities.map(async (entity) => {
      const permissions = await checkPermissionsOnEntity(
        graphContext,
        authentication,
        { entity },
      );
      userPermissionsOnEntities[entity.metadata.recordId.entityId] =
        permissions;
    }),
  );

  return userPermissionsOnEntities;
};

export const calculateEntityDiff: ImpureGraphFunction<
  DiffEntityInput,
  Promise<DiffEntityResult>
> = async ({ graphApi }, { actorId }, params) =>
  graphApi.diffEntity(params, actorHeaders(actorId));
