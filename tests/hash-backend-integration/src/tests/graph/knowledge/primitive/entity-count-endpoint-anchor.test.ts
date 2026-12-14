import { readFileSync } from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

import { deleteKratosIdentity } from "@apps/hash-api/src/auth/ory-kratos";
import { ensureSystemGraphIsInitialized } from "@apps/hash-api/src/graph/ensure-system-graph-is-initialized";
import { generateSystemEntityTypeSchema } from "@apps/hash-api/src/graph/ensure-system-graph-is-initialized/migrate-ontology-types/util";
import {
  createEntity,
  getEntityOutgoingLinks,
} from "@apps/hash-api/src/graph/knowledge/primitive/entity";
import { createLinkEntity } from "@apps/hash-api/src/graph/knowledge/primitive/link-entity";
import { createEntityType } from "@apps/hash-api/src/graph/ontology/primitive/entity-type";
import { getRoots } from "@blockprotocol/graph/stdlib";
import { stripDraftIdFromEntityId } from "@blockprotocol/type-system";
import { Logger } from "@local/hash-backend-utils/logger";
import {
  type HashEntity,
  queryEntitySubgraph,
  type QueryEntitySubgraphRequest,
} from "@local/hash-graph-sdk/entity";
import { blockProtocolEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";
import { generateTypeId } from "@local/hash-isomorphic-utils/ontology-types";

import {
  createTestImpureGraphContext,
  createTestOrg,
  createTestUser,
} from "../../../util";

import type { Org } from "@apps/hash-api/src/graph/knowledge/system-types/org";
import type { User } from "@apps/hash-api/src/graph/knowledge/system-types/user";
import type {
  EntityId,
  EntityTypeWithMetadata,
  VersionedUrl,
  WebId,
} from "@blockprotocol/type-system";
import type { EntityQueryCursor, Filter } from "@local/hash-graph-client";

const logger = new Logger({
  environment: "test",
  level: "debug",
  serviceName: "integration-tests",
});

const graphContext = createTestImpureGraphContext();
const { graphApi } = graphContext;

type RecordedRequest = Omit<QueryEntitySubgraphRequest, "filter"> & {
  filter: { all: Filter[] };
};

/**
 * The `queryEntitySubgraph` requests Brunch's count tool sends for two counts
 * by links, as `brunch-hash-graph-reads.endpoint-anchor.test.ts` in
 * `apps/hash-frontend` records them from the tool and pins them. Its web and
 * type ids are placeholders, and each read after the `limit: 0` snapshot probe
 * names the snapshot it resolved by a marker.
 */
const fixture = JSON.parse(
  readFileSync(
    new URL("./entity-count-endpoint-anchor.requests.json", import.meta.url),
    "utf8",
  ),
) as {
  placeholders: Record<
    "webId" | "sourceType" | "stepLinkType" | "repeatedLinkType",
    string
  >;
  resolvedTemporalAxesMarker: string;
  counts: Record<
    "stepZero" | "repeatedHop",
    { input: unknown; requests: RecordedRequest[] }
  >;
};

/** `value` with each string equal to a key of `bindings` replaced by its value. */
const bound = (
  value: unknown,
  bindings: ReadonlyMap<string, unknown>,
): unknown =>
  typeof value === "string"
    ? bindings.has(value)
      ? bindings.get(value)
      : value
    : Array.isArray(value)
      ? value.map((item) => bound(item, bindings))
      : typeof value === "object" && value !== null
        ? Object.fromEntries(
            Object.entries(value).map(([key, item]) => [
              key,
              bound(item, bindings),
            ]),
          )
        : value;

/** A clause matching on a link's left or right entity: the endpoint anchor. */
const isEndpointAnchor = (clause: Filter) =>
  /"path":\["(leftEntity|rightEntity)"/.test(JSON.stringify(clause));

const withoutEndpointAnchor = (request: RecordedRequest): RecordedRequest => ({
  ...request,
  filter: {
    all: request.filter.all.filter((clause) => !isEndpointAnchor(clause)),
  },
});

const reads = (request: RecordedRequest, typeId: string) =>
  JSON.stringify(request.filter.all[0]).includes(
    `{"path":["type","versionedUrl"]},{"parameter":"${typeId}"}`,
  );

type ReadLink = { linkId: string; left: string; right: string };

const baseId = (entityId: EntityId): string =>
  stripDraftIdFromEntityId(entityId);

/**
 * Which links each qualifying source contributes: for each source, the base
 * ids of the links that start at it, sorted. A source with none is absent.
 */
const contributions = (
  sources: ReadonlySet<string>,
  links: readonly ReadLink[],
): Record<string, string[]> => {
  const bySource = new Map<string, Set<string>>();
  for (const { linkId, left } of links) {
    if (sources.has(left)) {
      bySource.set(left, (bySource.get(left) ?? new Set()).add(linkId));
    }
  }
  return Object.fromEntries(
    [...bySource.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([source, linkIds]) => [source, [...linkIds].sort()]),
  );
};

/** The sources from which two hops over `links` reach some entity. */
const reachingInTwoHops = (
  sources: ReadonlySet<string>,
  links: readonly ReadLink[],
) =>
  new Set(
    [...sources].filter((source) =>
      links.some(
        ({ left, right }) =>
          left === source &&
          links.some((secondHop) => secondHop.left === right),
      ),
    ),
  );

/**
 * A count by links may limit a link read to the counted types at the link's
 * starting end (the endpoint anchor) only where that can't change the count.
 * The law: at the same actor, resolved snapshot, web scope and flags, the
 * anchored link read the count tool sends and the same request without the
 * anchor give every qualifying source the same links. The anchored read may,
 * and here must, read fewer links: an anchor that pruned nothing would pass
 * the law without being tested by it. A link read the tool sends unanchored,
 * because its type is reused at a later hop, would lose a needed edge if it
 * were anchored; and an anchor on the wrong endpoint, on legitimate data,
 * takes a qualifying source's links away.
 *
 * The requests are the tool's own, recorded by the frontend test that pins
 * the fixture: nothing here builds a count request. This test only binds the
 * fixture's placeholders to the web and types it creates, and removes, moves
 * or adds the one anchor clause the comparisons need.
 *
 * Observed but not asserted, since no product rule settles them: whether the
 * counted read matches an entity of a subtype of the counted type, and how
 * the graph treats a draft link from a draft-only source.
 */
describe("Count by links endpoint anchor against the graph", () => {
  let testUser: User;
  let testOrg: Org;
  let sourceType: EntityTypeWithMetadata;
  let sourceSubtype: EntityTypeWithMetadata;
  let otherType: EntityTypeWithMetadata;
  let targetType: EntityTypeWithMetadata;
  let stepLinkType: EntityTypeWithMetadata;
  let repeatedLinkType: EntityTypeWithMetadata;

  /** Base ids of the world's entities, by role. */
  const ids = {} as Record<
    | "source"
    | "draftOnlySource"
    | "subtypeSource"
    | "otherSource"
    | "target"
    | "outsideTarget"
    | "middle"
    | "end"
    | "sourceToTarget"
    | "sourceToOutside"
    | "sourceToTargetStoredOutside"
    | "otherToTarget"
    | "subtypeToTarget"
    | "sourceToMiddle"
    | "middleToEnd",
    string
  > & { draftOnlyToTarget?: string };
  let draftLinkRejection: string | undefined;

  const authentication = () => ({ actorId: testUser.accountId });

  const createType = (
    title: string,
    options: {
      allOf?: VersionedUrl[];
      outgoingLinks?: EntityTypeWithMetadata[];
    } = {},
  ) =>
    createEntityType(graphContext, authentication(), {
      webId: testUser.accountId,
      schema: generateSystemEntityTypeSchema({
        entityTypeId: generateTypeId({
          webShortname: testUser.shortname!,
          kind: "entity-type",
          title,
        }),
        title,
        description: `${title} in a count by links`,
        ...(options.allOf === undefined ? {} : { allOf: options.allOf }),
        properties: [],
        outgoingLinks: (options.outgoingLinks ?? []).map((linkEntityType) => ({
          linkEntityType,
        })),
      }),
    });

  const createLinkType = (title: string) =>
    createEntityType(graphContext, authentication(), {
      webId: testUser.accountId,
      schema: {
        title,
        description: `${title} in a count by links`,
        type: "object",
        allOf: [{ $ref: blockProtocolEntityTypes.link.entityTypeId }],
        properties: {},
      },
    });

  const create = async (
    type: EntityTypeWithMetadata,
    { webId, draft }: { webId?: WebId; draft?: boolean } = {},
  ) => {
    const entity = await createEntity(graphContext, authentication(), {
      webId: webId ?? testUser.accountId,
      entityTypeIds: [type.schema.$id],
      properties: { value: {} },
      ...(draft === undefined ? {} : { draft }),
    });
    return baseId(entity.metadata.recordId.entityId);
  };

  const link = async (
    type: EntityTypeWithMetadata,
    left: string,
    right: string,
    { webId, draft }: { webId?: WebId; draft?: boolean } = {},
  ) => {
    const linkEntity = await createLinkEntity(graphContext, authentication(), {
      webId: webId ?? testUser.accountId,
      entityTypeIds: [type.schema.$id],
      properties: { value: {} },
      linkData: {
        leftEntityId: left as EntityId,
        rightEntityId: right as EntityId,
      },
      ...(draft === undefined ? {} : { draft }),
    });
    return baseId(linkEntity.metadata.recordId.entityId);
  };

  beforeAll(async () => {
    await ensureSystemGraphIsInitialized({
      logger,
      context: graphContext,
      seedSystemPolicies: true,
    });

    testUser = await createTestUser(graphContext, "anchortest", logger);
    // An org the user belongs to: readable, but outside the counted web.
    testOrg = await createTestOrg(
      {
        ...graphContext,
        provenance: { ...graphContext.provenance, actorType: "user" },
      },
      authentication(),
      "anchortestorg",
    );

    [stepLinkType, repeatedLinkType] = await Promise.all([
      createLinkType("Anchor Step Link"),
      createLinkType("Anchor Repeated Link"),
    ]);
    const outgoingLinks = [stepLinkType, repeatedLinkType];
    [sourceType, otherType, targetType] = await Promise.all([
      createType("Anchor Source", { outgoingLinks }),
      createType("Anchor Other", { outgoingLinks }),
      createType("Anchor Target"),
    ]);
    sourceSubtype = await createType("Anchor Source Subtype", {
      allOf: [sourceType.schema.$id],
      outgoingLinks,
    });

    ids.source = await create(sourceType);
    ids.draftOnlySource = await create(sourceType, { draft: true });
    ids.subtypeSource = await create(sourceSubtype);
    ids.otherSource = await create(otherType);
    ids.target = await create(targetType);
    ids.outsideTarget = await create(targetType, { webId: testOrg.webId });
    ids.middle = await create(otherType);
    ids.end = await create(targetType);

    // In the counted web: a source's link, its link to an entity in another
    // web, and a link from another type that an anchor at the source's end
    // must prune.
    ids.sourceToTarget = await link(stepLinkType, ids.source, ids.target);
    ids.sourceToOutside = await link(
      stepLinkType,
      ids.source,
      ids.outsideTarget,
    );
    ids.otherToTarget = await link(stepLinkType, ids.otherSource, ids.target);
    ids.subtypeToTarget = await link(
      stepLinkType,
      ids.subtypeSource,
      ids.target,
    );
    // A readable link from the source, stored outside the counted web.
    ids.sourceToTargetStoredOutside = await link(
      stepLinkType,
      ids.source,
      ids.target,
      { webId: testOrg.webId },
    );
    // Two hops over the same link type; the second starts at a non-source.
    ids.sourceToMiddle = await link(repeatedLinkType, ids.source, ids.middle);
    ids.middleToEnd = await link(repeatedLinkType, ids.middle, ids.end);

    // A draft link from a draft-only source, where the graph allows one.
    try {
      ids.draftOnlyToTarget = await link(
        stepLinkType,
        ids.draftOnlySource,
        ids.target,
        { draft: true },
      );
    } catch (error) {
      draftLinkRejection = (error as Error).message;
    }

    return async () => {
      await deleteKratosIdentity({
        kratosIdentityId: testUser.kratosIdentityId,
      });
    };
  });

  /** The fixture's requests for one count, bound to this world and snapshot. */
  const boundRequests = async (countName: keyof typeof fixture.counts) => {
    const placeholderBindings = new Map<string, unknown>([
      [fixture.placeholders.webId, testUser.accountId],
      [fixture.placeholders.sourceType, sourceType.schema.$id],
      [fixture.placeholders.stepLinkType, stepLinkType.schema.$id],
      [fixture.placeholders.repeatedLinkType, repeatedLinkType.schema.$id],
    ]);
    const [probe, ...rest] = bound(
      fixture.counts[countName].requests,
      placeholderBindings,
    ) as RecordedRequest[];
    expect(probe).toMatchObject({ limit: 0 });
    const { subgraph } = await queryEntitySubgraph(
      { graphApi },
      authentication(),
      probe as QueryEntitySubgraphRequest,
    );
    return bound(
      rest,
      new Map([
        [fixture.resolvedTemporalAxesMarker, subgraph.temporalAxes.resolved],
      ]),
    ) as RecordedRequest[];
  };

  /** Every page of one read, from the first to the last cursor. */
  const readAll = async (request: RecordedRequest) => {
    const entities: HashEntity[] = [];
    let cursor: EntityQueryCursor | undefined;
    do {
      const response = await queryEntitySubgraph(
        { graphApi },
        authentication(),
        {
          ...(request as QueryEntitySubgraphRequest),
          ...(cursor === undefined ? {} : { cursor }),
        },
      );
      entities.push(...getRoots(response.subgraph));
      cursor = response.cursor ?? undefined;
    } while (cursor !== undefined);
    return entities;
  };

  const readSources = async (request: RecordedRequest) =>
    new Set(
      (await readAll(request)).map((entity) =>
        baseId(entity.metadata.recordId.entityId),
      ),
    );

  const readLinks = async (request: RecordedRequest): Promise<ReadLink[]> =>
    (await readAll(request)).flatMap((entity) =>
      entity.linkData === undefined
        ? []
        : [
            {
              linkId: baseId(entity.metadata.recordId.entityId),
              left: baseId(entity.linkData.leftEntityId),
              right: baseId(entity.linkData.rightEntityId),
            },
          ],
    );

  const stepZeroReads = async () => {
    const requests = await boundRequests("stepZero");
    const countedRequest = requests.find((request) =>
      reads(request, sourceType.schema.$id),
    );
    const anchoredRequest = requests.find((request) =>
      reads(request, stepLinkType.schema.$id),
    );
    expect(requests).toHaveLength(2);
    expect(anchoredRequest?.filter.all.filter(isEndpointAnchor)).toHaveLength(
      1,
    );
    return {
      countedRequest: countedRequest!,
      anchoredRequest: anchoredRequest!,
    };
  };

  it("gives each qualifying source the same links with the step-0 anchor as without it, while reading fewer links", async () => {
    const { countedRequest, anchoredRequest } = await stepZeroReads();
    const sources = await readSources(countedRequest);
    const anchored = await readLinks(anchoredRequest);
    const reference = await readLinks(withoutEndpointAnchor(anchoredRequest));

    // The law.
    expect(contributions(sources, anchored)).toEqual(
      contributions(sources, reference),
    );

    // What the reference holds for the sources whose behaviour is settled:
    // both of the source's links in the counted web, the one to an entity in
    // another web included, but not its link stored outside that web.
    expect(contributions(sources, reference)[ids.source]).toEqual(
      [ids.sourceToTarget, ids.sourceToOutside].sort(),
    );
    const referenceLinkIds = reference.map(({ linkId }) => linkId);
    expect(referenceLinkIds).not.toContain(ids.sourceToTargetStoredOutside);
    // ... although the user can read that link.
    const outgoing = await getEntityOutgoingLinks(
      graphContext,
      authentication(),
      { entityId: ids.source as EntityId },
    );
    expect(
      outgoing.map((entity) => baseId(entity.metadata.recordId.entityId)),
    ).toContain(ids.sourceToTargetStoredOutside);

    // The anchor prunes: the other type's link is read only without it.
    const anchoredLinkIds = anchored.map(({ linkId }) => linkId);
    expect(sources.has(ids.otherSource)).toBe(false);
    expect(referenceLinkIds).toContain(ids.otherToTarget);
    expect(anchoredLinkIds).not.toContain(ids.otherToTarget);
    expect(new Set(anchoredLinkIds).size).toBeLessThan(
      new Set(referenceLinkIds).size,
    );

    // Observations, not product rules.
    logger.info(
      `Endpoint anchor observations: ${JSON.stringify({
        subtypeSourceCounted: sources.has(ids.subtypeSource),
        subtypeLinkAnchored: anchoredLinkIds.includes(ids.subtypeToTarget),
        subtypeLinkUnanchored: referenceLinkIds.includes(ids.subtypeToTarget),
        draftOnlySourceCounted: sources.has(ids.draftOnlySource),
        draftLinkRejection,
        draftLinkAnchored:
          ids.draftOnlyToTarget !== undefined &&
          anchoredLinkIds.includes(ids.draftOnlyToTarget),
        draftLinkUnanchored:
          ids.draftOnlyToTarget !== undefined &&
          referenceLinkIds.includes(ids.draftOnlyToTarget),
      })}`,
    );
  });

  it("detects an anchor on the wrong endpoint: the source loses both of its links", async () => {
    const { countedRequest, anchoredRequest } = await stepZeroReads();
    const sources = await readSources(countedRequest);
    const reference = contributions(
      sources,
      await readLinks(withoutEndpointAnchor(anchoredRequest)),
    );
    const wrongEndpoint = contributions(
      sources,
      await readLinks({
        ...anchoredRequest,
        filter: {
          all: anchoredRequest.filter.all.map(
            (clause) =>
              (isEndpointAnchor(clause)
                ? JSON.parse(
                    JSON.stringify(clause).replace(
                      '"path":["leftEntity"',
                      '"path":["rightEntity"',
                    ),
                  )
                : clause) as Filter,
          ),
        },
      }),
    );

    expect(reference[ids.source]).toHaveLength(2);
    expect(wrongEndpoint).not.toHaveProperty(ids.source);
    expect(wrongEndpoint).not.toEqual(reference);
  });

  it("leaves a link type reused at a later hop unanchored, which anchoring would break", async () => {
    const requests = await boundRequests("repeatedHop");
    const countedRequest = requests.find((request) =>
      reads(request, sourceType.schema.$id),
    )!;
    const linkRequest = requests.find((request) =>
      reads(request, repeatedLinkType.schema.$id),
    )!;
    expect(requests).toHaveLength(2);
    expect(linkRequest.filter.all.filter(isEndpointAnchor)).toEqual([]);

    const sources = await readSources(countedRequest);
    const sent = reachingInTwoHops(sources, await readLinks(linkRequest));
    expect([...sent]).toEqual([ids.source]);

    // The step-0 count's anchor clause, added to this read: the second hop
    // starts at a non-source, so its link drops out and the source with it.
    const { anchoredRequest } = await stepZeroReads();
    const anchoredAnyway = reachingInTwoHops(
      sources,
      await readLinks({
        ...linkRequest,
        filter: {
          all: [
            ...linkRequest.filter.all,
            ...anchoredRequest.filter.all.filter(isEndpointAnchor),
          ],
        },
      }),
    );
    expect([...anchoredAnyway]).toEqual([]);
  });
});
