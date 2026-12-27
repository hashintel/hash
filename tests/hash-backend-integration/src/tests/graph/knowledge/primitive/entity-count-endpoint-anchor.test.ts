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
 * The `queryEntitySubgraph` requests Brunch's count tool sends for three counts
 * by links, as `brunch-hash-graph-reads.endpoint-anchor.test.ts` in
 * `apps/hash-frontend` records them from the tool and pins them. Its web and
 * type ids are placeholders. Each count's requests start with the `limit: 0`
 * snapshot probe; each read after it, in no particular order, names the
 * snapshot the probe resolved by a marker. The fixture lives in
 * `@local/hash-isomorphic-utils`, which both packages depend on, so CI's
 * pruned checkout of either keeps it.
 */
const fixture = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../../../libs/@local/hash-isomorphic-utils/tests/fixtures/entity-count-endpoint-anchor.requests.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as {
  placeholders: Record<
    "webId" | "sourceType" | "stepLinkType" | "repeatedLinkType",
    string
  >;
  resolvedTemporalAxesMarker: string;
  counts: Record<
    "stepZero" | "incomingStepZero" | "repeatedHop",
    RecordedRequest[]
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

/** The link endpoints a request's endpoint anchors match on. */
const anchoredEndpoints = (request: RecordedRequest) =>
  [
    ...new Set(
      request.filter.all
        .filter(isEndpointAnchor)
        .flatMap((clause) =>
          [
            ...JSON.stringify(clause).matchAll(
              /"path":\["(leftEntity|rightEntity)"/g,
            ),
          ].map((match) => match[1]),
        ),
    ),
  ].sort();

/**
 * `request` with its endpoint anchor replaced by `other`'s: both are anchors
 * the count tool sent, for the two directions a step-0 link can be followed.
 */
const withEndpointAnchorOf = (
  request: RecordedRequest,
  other: RecordedRequest,
): RecordedRequest => ({
  ...request,
  filter: {
    all: [
      ...withoutEndpointAnchor(request).filter.all,
      ...other.filter.all.filter(isEndpointAnchor),
    ],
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
 * ids of the links that start at it (`outgoing`) or end at it (`incoming`),
 * sorted. A source with none is absent.
 */
const contributions = (
  sources: ReadonlySet<string>,
  links: readonly ReadLink[],
  direction: "outgoing" | "incoming",
): Record<string, string[]> => {
  const bySource = new Map<string, Set<string>>();
  for (const { linkId, left, right } of links) {
    const source = direction === "outgoing" ? left : right;
    if (sources.has(source)) {
      bySource.set(source, (bySource.get(source) ?? new Set()).add(linkId));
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
 * starting end (the endpoint anchor: its left entity for a step followed
 * outgoing, its right entity for one followed incoming) only where that can't
 * change the count. The law: at the same actor, resolved snapshot, web scope
 * and flags, the anchored link read the count tool sends and the same request
 * without the anchor give every qualifying source the same links in the
 * step's direction. The anchored
 * read may, and here must, read fewer links: an anchor that pruned nothing
 * would pass the law without being tested by it. A link read the tool sends
 * unanchored, because its type is reused at a later hop, would lose a needed
 * edge if it were anchored; and an anchor on the wrong endpoint, on
 * legitimate data, takes a qualifying source's links away: the tool's anchor
 * for the other direction, put on either step-0 read, does.
 *
 * The requests are the tool's own, recorded by the frontend test that pins
 * the fixture: nothing here builds a count request. This test only binds the
 * fixture's placeholders to the web and types it creates, and removes, swaps
 * or adds the one anchor clause the comparisons need.
 *
 * What it shows is limited to the step-0 links, outgoing and incoming, of the
 * rows the graph returns to
 * this one user in this world: it doesn't settle how every kind of edition
 * (a draft of a live entity, an archived one) or every permission arrangement
 * behaves. Whether the counted read and the anchor match an entity of a
 * subtype of the counted type is logged, not asserted: no product rule
 * settles it, and the law covers whichever way the graph answers.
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

  /**
   * The world's entities by role, with the ids the graph gave them: a draft's
   * includes its draft part. Compare them by `base`.
   */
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
    | "otherToSource"
    | "otherToDraftOnly"
    | "subtypeToTarget"
    | "draftOnlyToTarget"
    | "sourceToMiddle"
    | "middleToEnd",
    EntityId
  >;
  const base = (role: keyof typeof ids) => baseId(ids[role]);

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
  ) =>
    (
      await createEntity(graphContext, authentication(), {
        webId: webId ?? testUser.accountId,
        entityTypeIds: [type.schema.$id],
        properties: { value: {} },
        ...(draft === undefined ? {} : { draft }),
      })
    ).metadata.recordId.entityId;

  const link = async (
    type: EntityTypeWithMetadata,
    leftEntityId: EntityId,
    rightEntityId: EntityId,
    { webId, draft }: { webId?: WebId; draft?: boolean } = {},
  ) =>
    (
      await createLinkEntity(graphContext, authentication(), {
        webId: webId ?? testUser.accountId,
        entityTypeIds: [type.schema.$id],
        properties: { value: {} },
        linkData: { leftEntityId, rightEntityId },
        ...(draft === undefined ? {} : { draft }),
      })
    ).metadata.recordId.entityId;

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
    // A draft link from the draft-only source, named by its full draft id.
    ids.draftOnlyToTarget = await link(
      stepLinkType,
      ids.draftOnlySource,
      ids.target,
      { draft: true },
    );
    // A readable link from the source, stored outside the counted web.
    ids.sourceToTargetStoredOutside = await link(
      stepLinkType,
      ids.source,
      ids.target,
      { webId: testOrg.webId },
    );
    // Into the source and the draft-only source (a draft link): the incoming
    // count's links, which an anchor at their left end would take away.
    ids.otherToSource = await link(stepLinkType, ids.otherSource, ids.source);
    ids.otherToDraftOnly = await link(
      stepLinkType,
      ids.otherSource,
      ids.draftOnlySource,
      { draft: true },
    );
    // Two hops over the same link type; the second starts at a non-source.
    ids.sourceToMiddle = await link(repeatedLinkType, ids.source, ids.middle);
    ids.middleToEnd = await link(repeatedLinkType, ids.middle, ids.end);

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
      fixture.counts[countName],
      placeholderBindings,
    ) as RecordedRequest[];
    const { subgraph } = await queryEntitySubgraph(
      { graphApi },
      authentication(),
      probe as QueryEntitySubgraphRequest,
    );
    const requests = bound(
      rest,
      new Map([
        [fixture.resolvedTemporalAxesMarker, subgraph.temporalAxes.resolved],
      ]),
    ) as RecordedRequest[];
    const readOf = (type: EntityTypeWithMetadata) => {
      const request = requests.find((candidate) =>
        reads(candidate, type.schema.$id),
      );
      if (request === undefined) {
        throw new Error(
          `The fixture's ${countName} count has no read of ${type.schema.title}.`,
        );
      }
      return request;
    };
    return { readOf };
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

  const stepZeroReads = async (
    countName: "stepZero" | "incomingStepZero" = "stepZero",
  ) => {
    const { readOf } = await boundRequests(countName);
    return {
      countedRequest: readOf(sourceType),
      anchoredRequest: readOf(stepLinkType),
    };
  };

  it("gives each qualifying source the same links with the step-0 anchor as without it, while reading fewer links", async () => {
    const { countedRequest, anchoredRequest } = await stepZeroReads();
    expect(anchoredEndpoints(anchoredRequest)).toEqual(["leftEntity"]);
    const sources = await readSources(countedRequest);
    const anchored = await readLinks(anchoredRequest);
    const reference = await readLinks(withoutEndpointAnchor(anchoredRequest));
    const referenceLinks = contributions(sources, reference, "outgoing");
    const referenceLinkIds = reference.map(({ linkId }) => linkId);
    const anchoredLinkIds = anchored.map(({ linkId }) => linkId);

    // Premises: the rows the law is about are there to compare. The source
    // and the draft-only source are counted, and the unanchored read gives
    // the source both of its links in the counted web (the one to an entity
    // in another web included) and the draft-only source its draft link.
    expect(sources.has(base("source")), "premise: the source is counted").toBe(
      true,
    );
    expect(
      sources.has(base("draftOnlySource")),
      "premise: the draft-only source is counted",
    ).toBe(true);
    expect(
      referenceLinks[base("source")],
      "premise: the source's unanchored links",
    ).toEqual([base("sourceToTarget"), base("sourceToOutside")].sort());
    expect(
      referenceLinks[base("draftOnlySource")],
      "premise: the draft-only source's unanchored links",
    ).toEqual([base("draftOnlyToTarget")]);

    // The law.
    expect(contributions(sources, anchored, "outgoing")).toEqual(
      referenceLinks,
    );

    // The anchor prunes: the other type's link is read only without it.
    expect(sources.has(base("otherSource"))).toBe(false);
    expect(referenceLinkIds).toContain(base("otherToTarget"));
    expect(anchoredLinkIds).not.toContain(base("otherToTarget"));

    // The web scope applies to links too: the source's link stored outside
    // the counted web is read by neither, though the user can read it.
    expect(referenceLinkIds).not.toContain(base("sourceToTargetStoredOutside"));
    const outgoing = await getEntityOutgoingLinks(
      graphContext,
      authentication(),
      { entityId: ids.source },
    );
    expect(
      outgoing.map((entity) => baseId(entity.metadata.recordId.entityId)),
    ).toContain(base("sourceToTargetStoredOutside"));

    // An observation, not a product rule.
    logger.info(
      `Endpoint anchor subtype observation: ${JSON.stringify({
        subtypeSourceCounted: sources.has(base("subtypeSource")),
        subtypeLinkAnchored: anchoredLinkIds.includes(base("subtypeToTarget")),
        subtypeLinkUnanchored: referenceLinkIds.includes(
          base("subtypeToTarget"),
        ),
      })}`,
    );
  });

  it("gives each qualifying source the same incoming links with the step-0 anchor as without it, while reading fewer links", async () => {
    const { countedRequest, anchoredRequest } =
      await stepZeroReads("incomingStepZero");
    expect(anchoredEndpoints(anchoredRequest)).toEqual(["rightEntity"]);
    const sources = await readSources(countedRequest);
    const anchored = await readLinks(anchoredRequest);
    const reference = await readLinks(withoutEndpointAnchor(anchoredRequest));
    const referenceLinks = contributions(sources, reference, "incoming");
    const referenceLinkIds = reference.map(({ linkId }) => linkId);
    const anchoredLinkIds = anchored.map(({ linkId }) => linkId);

    // Premises: the unanchored read gives the source its link from the other
    // type and the draft-only source its draft link from it.
    expect(
      referenceLinks[base("source")],
      "premise: the source's unanchored incoming links",
    ).toEqual([base("otherToSource")]);
    expect(
      referenceLinks[base("draftOnlySource")],
      "premise: the draft-only source's unanchored incoming links",
    ).toEqual([base("otherToDraftOnly")]);

    // The law.
    expect(contributions(sources, anchored, "incoming")).toEqual(
      referenceLinks,
    );

    // The anchor prunes: links ending at a non-source, the source's own
    // outgoing ones included, are read only without it.
    for (const role of ["sourceToTarget", "otherToTarget"] as const) {
      expect(referenceLinkIds).toContain(base(role));
      expect(anchoredLinkIds).not.toContain(base(role));
    }
  });

  it("detects an anchor on the wrong endpoint: the tool's anchor for the other direction takes each source's links away", async () => {
    const outgoing = await stepZeroReads("stepZero");
    const incoming = await stepZeroReads("incomingStepZero");
    const sources = await readSources(outgoing.countedRequest);

    // The outgoing read, anchored at the right entity as the incoming one is.
    const outgoingReference = contributions(
      sources,
      await readLinks(withoutEndpointAnchor(outgoing.anchoredRequest)),
      "outgoing",
    );
    const outgoingWrong = withEndpointAnchorOf(
      outgoing.anchoredRequest,
      incoming.anchoredRequest,
    );
    expect(anchoredEndpoints(outgoingWrong)).toEqual(["rightEntity"]);
    const outgoingWrongLinks = contributions(
      sources,
      await readLinks(outgoingWrong),
      "outgoing",
    );
    expect(outgoingReference[base("source")]).toHaveLength(2);
    expect(outgoingWrongLinks[base("source")]).toBeUndefined();
    expect(outgoingWrongLinks[base("draftOnlySource")]).toBeUndefined();

    // The incoming read, anchored at the left entity as the outgoing one is.
    const incomingReference = contributions(
      sources,
      await readLinks(withoutEndpointAnchor(incoming.anchoredRequest)),
      "incoming",
    );
    const incomingWrong = withEndpointAnchorOf(
      incoming.anchoredRequest,
      outgoing.anchoredRequest,
    );
    expect(anchoredEndpoints(incomingWrong)).toEqual(["leftEntity"]);
    const incomingWrongLinks = contributions(
      sources,
      await readLinks(incomingWrong),
      "incoming",
    );
    expect(incomingReference[base("source")]).toEqual([base("otherToSource")]);
    expect(incomingWrongLinks[base("source")]).toBeUndefined();
    expect(incomingWrongLinks[base("draftOnlySource")]).toBeUndefined();
  });

  it("leaves a link type reused at a later hop unanchored, which anchoring would break", async () => {
    const { readOf } = await boundRequests("repeatedHop");
    const linkRequest = readOf(repeatedLinkType);
    expect(linkRequest.filter.all.filter(isEndpointAnchor)).toEqual([]);

    const sources = await readSources(readOf(sourceType));
    const sent = reachingInTwoHops(sources, await readLinks(linkRequest));
    expect([...sent]).toEqual([base("source")]);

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
