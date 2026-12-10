import { beforeAll, describe, expect, it } from "vitest";

import { deleteKratosIdentity } from "@apps/hash-api/src/auth/ory-kratos";
import { ensureSystemGraphIsInitialized } from "@apps/hash-api/src/graph/ensure-system-graph-is-initialized";
import { generateSystemEntityTypeSchema } from "@apps/hash-api/src/graph/ensure-system-graph-is-initialized/migrate-ontology-types/util";
import { createEntity } from "@apps/hash-api/src/graph/knowledge/primitive/entity";
import { createEntityType } from "@apps/hash-api/src/graph/ontology/primitive/entity-type";
import { createPropertyType } from "@apps/hash-api/src/graph/ontology/primitive/property-type";
import { getRoots } from "@blockprotocol/graph/stdlib";
import { Logger } from "@local/hash-backend-utils/logger";
import {
  type HashEntity,
  queryEntitySubgraph,
  type QueryEntitySubgraphRequest,
} from "@local/hash-graph-sdk/entity";
import {
  currentTimeInstantTemporalAxes,
  pageOrNotificationNotArchivedFilter,
} from "@local/hash-isomorphic-utils/graph-queries";
import { blockProtocolDataTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";
import { generateTypeId } from "@local/hash-isomorphic-utils/ontology-types";

import {
  createTestImpureGraphContext,
  createTestUser,
  textDataTypeId,
} from "../../../util";

import type { User } from "@apps/hash-api/src/graph/knowledge/system-types/user";
import type {
  EntityId,
  EntityTypeWithMetadata,
  PropertyTypeWithMetadata,
} from "@blockprotocol/type-system";
import type { EntityQueryCursor } from "@local/hash-graph-client";

const logger = new Logger({
  environment: "test",
  level: "debug",
  serviceName: "integration-tests",
});

const graphContext = createTestImpureGraphContext();
const { graphApi } = graphContext;

type TemporalAxes = QueryEntitySubgraphRequest["temporalAxes"];

type ReadEdition = {
  entityId: EntityId;
  editionId: string;
  archived: boolean;
};

/**
 * Pages of an entity read, continued at the first page's pinned temporal axes,
 * neither skip nor repeat a matching edition while entities are created,
 * edited, archived and drafted between pages.
 *
 * The requests follow the shape `hashEntityReadRequest` builds for Brunch's
 * `hash_query_entities` tool, in
 * `apps/hash-frontend/src/pages/environments/[uuid].page/process-editor/petrinaut-editor/process-petrinaut/brunch-hash-graph-reads.ts`:
 * a filter on type and web that leaves archived entities out, drafts included,
 * a small `limit`, the first page at the current time and every later page at
 * the first page's resolved temporal axes plus the graph's `cursor`. Entities
 * are read through `subgraph.roots`, as the tool reads them. Check a change to
 * that request against this test.
 *
 * Unlike the tool, which sends its default traversal, these requests send no
 * traversal paths. That doesn't weaken the test: the graph takes a page's roots
 * and its cursor from the root query, which applies the limit before any
 * traversal runs (see the entity subgraph read in
 * `libs/@local/graph/postgres-store/src/store/postgres/knowledge/entity/mod.rs`),
 * so traversal can't change which roots a page holds, their order or the
 * cursor.
 */
describe("Entity read paging at pinned temporal axes", () => {
  let testUser: User;
  let namePropertyType: PropertyTypeWithMetadata;
  let entityType: EntityTypeWithMetadata;

  const authentication = () => ({ actorId: testUser.accountId });

  const nameProperties = (name: string) => ({
    value: {
      [namePropertyType.metadata.recordId.baseUrl]: {
        value: name,
        metadata: { dataTypeId: blockProtocolDataTypes.text.dataTypeId },
      },
    },
  });

  const createMatchingEntity = (name: string) =>
    createEntity(graphContext, authentication(), {
      webId: testUser.accountId,
      entityTypeIds: [entityType.schema.$id],
      properties: nameProperties(name),
    });

  const renamePatch = (name: string) => ({
    op: "replace" as const,
    path: [namePropertyType.metadata.recordId.baseUrl],
    property: {
      value: name,
      metadata: { dataTypeId: blockProtocolDataTypes.text.dataTypeId },
    },
  });

  const draftOf = (entity: HashEntity, name: string) =>
    entity.patch(graphApi, authentication(), {
      draft: true,
      propertyPatches: [renamePatch(name)],
      provenance: graphContext.provenance,
    });

  const editLive = (entity: HashEntity, name: string) =>
    entity.patch(graphApi, authentication(), {
      propertyPatches: [renamePatch(name)],
      provenance: graphContext.provenance,
    });

  /** The request `hashEntityReadRequest` builds for this type and web. */
  const readRequest = ({
    temporalAxes,
    limit,
    cursor,
  }: {
    temporalAxes: TemporalAxes;
    limit?: number;
    cursor?: EntityQueryCursor;
  }): QueryEntitySubgraphRequest => ({
    filter: {
      all: [
        {
          any: [
            {
              equal: [
                { path: ["type", "versionedUrl"] },
                { parameter: entityType.schema.$id },
              ],
            },
          ],
        },
        {
          any: [
            {
              equal: [{ path: ["webId"] }, { parameter: testUser.accountId }],
            },
          ],
        },
        { equal: [{ path: ["archived"] }, { parameter: false }] },
        pageOrNotificationNotArchivedFilter,
      ],
    },
    temporalAxes,
    traversalPaths: [],
    includeDrafts: true,
    includePermissions: false,
    includeEntityTypes: "resolved",
    ...(limit === undefined ? {} : { limit }),
    ...(cursor === undefined ? {} : { cursor }),
  });

  const read = async (request: QueryEntitySubgraphRequest) => {
    const { subgraph, cursor } = await queryEntitySubgraph(
      { graphApi },
      authentication(),
      request,
    );
    const editions: ReadEdition[] = getRoots(subgraph).map((entity) => ({
      entityId: entity.metadata.recordId.entityId,
      editionId: entity.metadata.recordId.editionId,
      archived: entity.metadata.archived,
    }));
    return {
      editions,
      cursor: cursor ?? undefined,
      resolvedTemporalAxes: subgraph.temporalAxes.resolved,
    };
  };

  beforeAll(async () => {
    await ensureSystemGraphIsInitialized({
      logger,
      context: graphContext,
      seedSystemPolicies: true,
    });

    testUser = await createTestUser(graphContext, "pagingtest", logger);

    namePropertyType = await createPropertyType(
      graphContext,
      authentication(),
      {
        webId: testUser.accountId,
        schema: {
          title: "Name",
          description: "The name of a thing",
          oneOf: [{ $ref: textDataTypeId }],
        },
      },
    );

    entityType = await createEntityType(graphContext, authentication(), {
      webId: testUser.accountId,
      schema: generateSystemEntityTypeSchema({
        entityTypeId: generateTypeId({
          webShortname: testUser.shortname!,
          kind: "entity-type",
          title: "Paged Thing",
        }),
        title: "Paged Thing",
        description: "A thing read a page at a time",
        properties: [{ propertyType: namePropertyType }],
        outgoingLinks: [],
      }),
    });

    return async () => {
      await deleteKratosIdentity({
        kratosIdentityId: testUser.kratosIdentityId,
      });
    };
  });

  it("returns every edition matching at the pinned time exactly once, while entities change between pages", async () => {
    // One at a time, so that no two editions share a transaction time.
    const liveEntities: HashEntity[] = [];
    for (let i = 0; i < 12; i++) {
      liveEntities.push(await createMatchingEntity(`Thing ${i}`));
    }
    for (const entity of liveEntities.slice(0, 3)) {
      await draftOf(entity, "Drafted before the read");
    }

    const firstPage = await read(
      readRequest({ temporalAxes: currentTimeInstantTemporalAxes, limit: 4 }),
    );
    const pinnedAxes: TemporalAxes = firstPage.resolvedTemporalAxes;

    // Independently of paging: every edition matching at the pinned time, in
    // the graph's order, before anything changes.
    const unpaged = await read(readRequest({ temporalAxes: pinnedAxes }));
    expect(unpaged.cursor).toBeUndefined();
    // 12 live entities and 3 drafts.
    expect(unpaged.editions).toHaveLength(15);
    expect(unpaged.editions.every(({ archived }) => !archived)).toBe(true);

    const baselineByEdition = new Map(
      unpaged.editions.map((edition) => [edition.editionId, edition]),
    );
    const liveById = new Map(
      liveEntities.map((entity) => [entity.metadata.recordId.entityId, entity]),
    );

    const pages: ReadEdition[][] = [firstPage.editions];

    const returnedEntityIds = new Set(
      firstPage.editions.map(({ entityId }) => entityId),
    );
    const changedEntityIds = new Set<EntityId>();
    const createdEntityIds: EntityId[] = [];
    const draftEntityIds: EntityId[] = [];
    const edited: { entityId: EntityId; newEditionId: string }[] = [];
    const archivedEntityIds: EntityId[] = [];

    /** A live matching entity not yet returned and not already changed. */
    const nextUnreturnedLive = () =>
      liveEntities.find(({ metadata: { recordId } }) => {
        const { entityId } = recordId;
        return (
          !returnedEntityIds.has(entityId) && !changedEntityIds.has(entityId)
        );
      });

    const changeBetweenPages = async (gap: number) => {
      const created = await createMatchingEntity(`Created after page ${gap}`);
      createdEntityIds.push(created.metadata.recordId.entityId);

      const toEdit = nextUnreturnedLive();
      if (toEdit) {
        changedEntityIds.add(toEdit.metadata.recordId.entityId);
        const editedEntity = await editLive(toEdit, `Edited after page ${gap}`);
        edited.push({
          entityId: toEdit.metadata.recordId.entityId,
          newEditionId: editedEntity.metadata.recordId.editionId,
        });
      }

      const toArchive = nextUnreturnedLive();
      if (toArchive) {
        changedEntityIds.add(toArchive.metadata.recordId.entityId);
        await toArchive.archive(
          graphApi,
          authentication(),
          graphContext.provenance,
        );
        archivedEntityIds.push(toArchive.metadata.recordId.entityId);
      }

      const toDraft =
        nextUnreturnedLive() ??
        liveEntities.find(
          ({ metadata }) => !changedEntityIds.has(metadata.recordId.entityId),
        );
      if (toDraft) {
        changedEntityIds.add(toDraft.metadata.recordId.entityId);
        const draft = await draftOf(toDraft, `Drafted after page ${gap}`);
        draftEntityIds.push(draft.metadata.recordId.entityId);
      }
    };

    let cursor = firstPage.cursor;
    while (cursor !== undefined) {
      await changeBetweenPages(pages.length);

      const page = await read(
        readRequest({ temporalAxes: pinnedAxes, limit: 4, cursor }),
      );
      pages.push(page.editions);
      for (const { entityId } of page.editions) {
        returnedEntityIds.add(entityId);
      }
      cursor = page.cursor;
    }

    // Every kind of change happened at least once between pages.
    expect(pages.length).toBeGreaterThanOrEqual(3);
    expect(createdEntityIds.length).toBeGreaterThan(0);
    expect(edited.length).toBeGreaterThan(0);
    expect(archivedEntityIds.length).toBeGreaterThan(0);
    expect(draftEntityIds.length).toBeGreaterThan(0);

    const pagedEditions = pages.flat();
    const pagedEditionIds = pagedEditions.map(({ editionId }) => editionId);

    // (b) No edition is returned twice.
    expect(new Set(pagedEditionIds).size).toBe(pagedEditionIds.length);

    // (a) The pages together are exactly the editions matching at the pinned
    // time: none missing, none extra.
    expect(new Set(pagedEditionIds)).toEqual(new Set(baselineByEdition.keys()));

    // (c) Each page continues the graph's order, read through `roots`: the
    // pages in sequence are the unpaged read's order.
    expect(pagedEditionIds).toEqual(
      unpaged.editions.map(({ editionId }) => editionId),
    );

    // (d) None of the changes made between pages shows.
    const pagedEntityIds = new Set(
      pagedEditions.map(({ entityId }) => entityId),
    );
    for (const entityId of [...createdEntityIds, ...draftEntityIds]) {
      expect(pagedEntityIds.has(entityId)).toBe(false);
    }
    for (const { entityId, newEditionId } of edited) {
      expect(pagedEditionIds).not.toContain(newEditionId);
      const returned = pagedEditions.filter(
        (edition) => edition.entityId === entityId,
      );
      expect(returned).toHaveLength(1);
      expect(returned[0]?.editionId).toBe(
        liveById.get(entityId)?.metadata.recordId.editionId,
      );
    }
    for (const entityId of archivedEntityIds) {
      const returned = pagedEditions.filter(
        (edition) => edition.entityId === entityId,
      );
      expect(returned).toEqual([
        {
          entityId,
          editionId: liveById.get(entityId)?.metadata.recordId.editionId,
          archived: false,
        },
      ]);
    }
  });
});
