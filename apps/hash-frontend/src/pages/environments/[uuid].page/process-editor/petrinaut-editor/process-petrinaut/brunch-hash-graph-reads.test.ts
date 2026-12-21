import { isDeepStrictEqual } from "node:util";

import { expect, test, vi } from "vitest";

import {
  type HashEntityCountInput,
  type HashEntityReadInput,
  type HashEntityReadResult,
  type HashEntityTypeReadInput,
  type HashEntityTypeReadResult,
  hashEntityCountMaxJoinLinkTypes,
  hashEntityCountMaxJoinRequests,
  hashEntityReadDefaultLimit,
  hashEntityReadInputSchema,
  hashEntityReadMaxPayloadBytes,
  hashEntityReadMaxTraversalDepth,
  hashEntityReadPageFields,
  hashEntityTypeReadDefaultLimit,
  hashEntityTypeReadInputSchema,
  hashEntityTypeReadPageFields,
} from "@hashintel/brunch-agent";

import {
  createHashEntityCountTool,
  createHashEntityReadTool,
  createHashEntityTypeReadTool,
  createHashWebReadTool,
  hashEntityCountRequest,
  hashReadMaxCursors,
  hashEntityReadRequest,
  hashEntityReadWebIds,
  hashEntityTypeReadRequest,
  hashReadWebScope,
  type HashWebReadUser,
  type QueryEntitySubgraph,
  type QueryEntityTypes,
  type SummarizeEntities,
} from "./brunch-hash-graph-reads";

import type {
  QueryEntitySubgraphQuery,
  QueryEntityTypesQuery,
  SummarizeEntitiesQuery,
} from "../../../../../../graphql/api-types.gen";
import type { QueryTemporalAxes } from "@blockprotocol/graph";
import type { Timestamp, VersionedUrl } from "@blockprotocol/type-system";
import type {
  PetrinautAiAutomaticTool,
  PetrinautAiAutomaticToolExecuteParams,
} from "@hashintel/brunch-agent/ui";
import type { EntityQueryCursor } from "@local/hash-graph-client";

/** Synthetic web ids and entity uuids: ids are `webId~entityUuid[~draftId]`, each part a UUID. */
const aliceWebId = "00000000-0000-4000-8000-000000000001";
const orgWebId = "00000000-0000-4000-8000-000000000002";
const hashWebId = "00000000-0000-4000-8000-000000000003";
const strangerWebId = "00000000-0000-4000-8000-000000000004";
const hWebId = "00000000-0000-4000-8000-000000000005";
const acmeWebId = "00000000-0000-4000-8000-000000000007";
const partnerWebId = "00000000-0000-4000-8000-000000000008";
/** A web id with hex letters, so its upper-case spelling differs. */
const carolWebId = "00000000-0000-4000-8000-00000000000a";
const supplierUuid = "00000000-0000-4000-9000-000000000001";
const draft1Uuid = "00000000-0000-4000-9000-000000000002";
const productUuid = "00000000-0000-4000-9000-000000000003";
const linkUuid = "00000000-0000-4000-9000-000000000004";
const otherUuid = "00000000-0000-4000-9000-000000000005";
const pageUuid = "00000000-0000-4000-9000-000000000006";
const livePageUuid = "00000000-0000-4000-9000-000000000007";
const rivalUuid = "00000000-0000-4000-9000-000000000008";
const toProductUuid = "00000000-0000-4000-9000-000000000009";
const draft2Uuid = "00000000-0000-4000-9000-00000000000a";
const toRivalUuid = "00000000-0000-4000-9000-00000000000b";
const draftAbUuid = "00000000-0000-4000-9000-00000000000c";
const draftAcUuid = "00000000-0000-4000-9000-00000000000d";
const fromProductUuid = "00000000-0000-4000-9000-00000000000e";
const draftCaUuid = "00000000-0000-4000-9000-00000000000f";
const unrelatedUuid = "00000000-0000-4000-9000-000000000010";
const draftBcUuid = "00000000-0000-4000-9000-000000000011";
const linkToLinkUuid = "00000000-0000-4000-9000-000000000012";
const draftLinkUuid = "00000000-0000-4000-9000-000000000013";
const archivedMetaUuid = "00000000-0000-4000-9000-000000000014";
const archivedPropUuid = "00000000-0000-4000-9000-000000000015";
const sharedLinkUuid = "00000000-0000-4000-9000-000000000016";
const ownUuid = "00000000-0000-4000-9000-000000000017";
const orgUuid = "00000000-0000-4000-9000-000000000018";
const namedUuid = "00000000-0000-4000-9000-000000000019";
const reachedUuid = "00000000-0000-4000-9000-00000000001a";

const archivedUrl = "https://hash.ai/@h/types/property-type/archived/";
/** Neither archived by the metadata flag, nor, as pages are, by the `archived` property. */
const notArchived = [
  { equal: [{ path: ["archived"] }, { parameter: false }] },
  {
    any: [
      { not: { exists: { path: ["properties", archivedUrl] } } },
      { equal: [{ path: ["properties", archivedUrl] }, { parameter: false }] },
    ],
  },
];

/** Along a link from the entity it points from, to the entity it points to. */
const forward = [
  { kind: "has-left-entity", direction: "incoming" },
  { kind: "has-right-entity", direction: "outgoing" },
];
/** Along a link from the entity it points to, back to the entity it points from. */
const backward = [
  { kind: "has-right-entity", direction: "incoming" },
  { kind: "has-left-entity", direction: "outgoing" },
];
/** From a matched link entity to each of its endpoints. */
const linkEndpoints = [
  { edges: [{ kind: "has-left-entity", direction: "outgoing" }] },
  { edges: [{ kind: "has-right-entity", direction: "outgoing" }] },
];

const oneLinkDeep = [{ edges: forward }, { edges: backward }, ...linkEndpoints];

/** The reader's own web and their org's: the entity read's default scope. */
const readerWebs = [aliceWebId, orgWebId];
const inWebs = (webIds: readonly string[]) => ({
  any: webIds.map((webId) => ({
    equal: [{ path: ["webId"] }, { parameter: webId }],
  })),
});

test("a read with no filters asks for every visible, unarchived entity in the webs given, one link deep, without drafts, with its types resolved", () => {
  expect(hashEntityReadRequest({}, readerWebs)).toMatchObject({
    filter: { all: [inWebs(readerWebs), ...notArchived] },
    traversalPaths: oneLinkDeep,
    includeDrafts: false,
    includePermissions: false,
    includeEntityTypes: "resolved",
  });
});

test("each given filter must match, and within one any listed value matches", () => {
  const typeBaseUrl = "https://hash.ai/@alice/types/entity-type/supplier/";
  const typeUrl = "https://hash.ai/@alice/types/entity-type/supplier/v/1";
  const input = {
    entityTypes: ["Supplier", typeBaseUrl, typeUrl],
    entityIds: [`${aliceWebId}~${supplierUuid}`],
    webIds: [aliceWebId, orgWebId],
    includeDrafts: true,
  };
  const request = hashEntityReadRequest(input, input.webIds);
  expect(request.filter).toEqual({
    all: [
      {
        any: [
          {
            equal: [{ path: ["type", "title"] }, { parameter: "Supplier" }],
          },
          {
            equal: [{ path: ["type", "baseUrl"] }, { parameter: typeBaseUrl }],
          },
          {
            equal: [{ path: ["type", "versionedUrl"] }, { parameter: typeUrl }],
          },
        ],
      },
      {
        any: [
          {
            all: [
              { equal: [{ path: ["uuid"] }, { parameter: supplierUuid }] },
              { equal: [{ path: ["webId"] }, { parameter: aliceWebId }] },
            ],
          },
        ],
      },
      {
        any: [
          { equal: [{ path: ["webId"] }, { parameter: aliceWebId }] },
          { equal: [{ path: ["webId"] }, { parameter: orgWebId }] },
        ],
      },
      ...notArchived,
    ],
  });
  expect(request.includeDrafts).toBe(true);
});

test("an entity id that names a draft reads that draft, even when drafts weren't asked for", () => {
  const request = hashEntityReadRequest(
    { entityIds: [`${aliceWebId}~${supplierUuid}~${draft1Uuid}`] },
    undefined,
  );
  expect(request.filter).toEqual({
    all: [
      {
        any: [
          {
            all: [
              { equal: [{ path: ["uuid"] }, { parameter: supplierUuid }] },
              { equal: [{ path: ["webId"] }, { parameter: aliceWebId }] },
              { equal: [{ path: ["draftId"] }, { parameter: draft1Uuid }] },
            ],
          },
        ],
      },
      ...notArchived,
    ],
  });
  expect(request.includeDrafts).toBe(true);
});

test("an id without a draft part, read beside a draft id, still reads only the live entity", () => {
  const request = hashEntityReadRequest(
    {
      entityIds: [
        `${aliceWebId}~${supplierUuid}~${draft1Uuid}`,
        `${aliceWebId}~${productUuid}`,
      ],
    },
    undefined,
  );
  expect(request.filter).toEqual({
    all: [
      {
        any: [
          {
            all: [
              { equal: [{ path: ["uuid"] }, { parameter: supplierUuid }] },
              { equal: [{ path: ["webId"] }, { parameter: aliceWebId }] },
              { equal: [{ path: ["draftId"] }, { parameter: draft1Uuid }] },
            ],
          },
          {
            all: [
              { equal: [{ path: ["uuid"] }, { parameter: productUuid }] },
              { equal: [{ path: ["webId"] }, { parameter: aliceWebId }] },
              { not: { exists: { path: ["draftId"] } } },
            ],
          },
        ],
      },
      ...notArchived,
    ],
  });
  expect(request.includeDrafts).toBe(true);
});

test("traversal follows every chain of links as deep as asked, each link in either direction, and a matched link's endpoints", () => {
  const pathsAt = (traversalDepth: number) =>
    hashEntityReadRequest({ traversalDepth }, readerWebs).traversalPaths;

  expect(pathsAt(0)).toEqual([]);
  expect(pathsAt(1)).toEqual(oneLinkDeep);
  expect(pathsAt(2)).toEqual([
    { edges: [...forward, ...forward] },
    { edges: [...forward, ...backward] },
    { edges: [...backward, ...forward] },
    { edges: [...backward, ...backward] },
    ...linkEndpoints,
  ]);

  const depthThree = pathsAt(3);
  expect(depthThree).toHaveLength(10);
  expect(depthThree).toEqual(
    expect.arrayContaining([
      { edges: [...forward, ...backward, ...forward] },
      { edges: [...backward, ...backward, ...backward] },
      ...linkEndpoints,
    ]),
  );
  const chains = depthThree.filter(({ edges }) => edges.length === 6);
  expect(new Set(chains.map(({ edges }) => JSON.stringify(edges))).size).toBe(
    8,
  );
});

test("traversal at its deepest stays within the graph's limits of 10 paths of 10 edges", () => {
  const paths = hashEntityReadRequest(
    { traversalDepth: hashEntityReadMaxTraversalDepth },
    readerWebs,
  ).traversalPaths;
  expect(paths.length).toBeLessThanOrEqual(10);
  for (const { edges } of paths) {
    expect(edges.length).toBeLessThanOrEqual(10);
  }
});

test("from A, a chain A → B ← C reaches C at depth 2, and a link read reaches both its endpoints", () => {
  // The graph follows a path's edges one per step, so C is reached only by a
  // path whose edges are A's link forward then C's link backward.
  expect(
    hashEntityReadRequest({ traversalDepth: 2 }, readerWebs).traversalPaths,
  ).toContainEqual({ edges: [...forward, ...backward] });
  for (const traversalDepth of [1, 2, 3]) {
    expect(
      hashEntityReadRequest({ traversalDepth }, readerWebs).traversalPaths,
    ).toEqual(expect.arrayContaining(linkEndpoints));
  }
});

const entity = ({
  entityId,
  editionId,
  properties,
  linkData,
}: {
  entityId: string;
  editionId: string;
  properties: Record<string, unknown>;
  linkData?: { leftEntityId: string; rightEntityId: string };
}) => ({
  kind: "entity",
  inner: {
    metadata: {
      recordId: { entityId, editionId },
      entityTypeIds: [
        linkData
          ? "https://hash.ai/@h/types/entity-type/has/v/1"
          : "https://hash.ai/@alice/types/entity-type/supplier/v/1",
      ],
    },
    properties,
    ...(linkData ? { linkData } : {}),
  },
});

const nameUrl = "https://hash.ai/@alice/types/property-type/name/";
const supplierTypeId = "https://hash.ai/@alice/types/entity-type/supplier/v/1";
const hasTypeId = "https://hash.ai/@h/types/entity-type/has/v/1";
const closedType = ($id: string, title: string, labelProperty?: string) => ({
  schema: {
    properties: {},
    allOf: [{ $id, title, allOf: [{ $id, depth: 0, labelProperty }] }],
  },
});
const propertyType = ($id: string, title: string, description?: string) => ({
  $id,
  title,
  ...(description === undefined ? {} : { description }),
});
const closedTypes = {
  [supplierTypeId]: closedType(supplierTypeId, "Supplier", nameUrl),
  [hasTypeId]: closedType(hasTypeId, "Has"),
};
/**
 * Alice's supplier, matched, and the link the traversal reached from it,
 * with the closed types given.
 */
const responseWith = (closedMultiEntityTypes: object) =>
  ({
    queryEntitySubgraph: {
      closedMultiEntityTypes,
      definitions: {
        dataTypes: {},
        entityTypes: {},
        propertyTypes: {
          [`${nameUrl}v/1`]: propertyType(`${nameUrl}v/1`, "Old name"),
          [`${nameUrl}v/2`]: propertyType(
            `${nameUrl}v/2`,
            "Name",
            "What it's called.",
          ),
          // A property no returned entity carries is left out.
          "https://hash.ai/@alice/types/property-type/unused/v/1": propertyType(
            "https://hash.ai/@alice/types/property-type/unused/v/1",
            "Unused",
          ),
        },
      },
      subgraph: {
        roots: [
          {
            baseId: `${aliceWebId}~${supplierUuid}`,
            revisionId: "2026-10-26T00:00:00Z",
          },
        ],
        vertices: {
          [`${aliceWebId}~${supplierUuid}`]: {
            "2026-10-26T00:00:00Z": entity({
              entityId: `${aliceWebId}~${supplierUuid}`,
              editionId: "edition-2",
              properties: { [nameUrl]: "Acme Parts" },
            }),
          },
          [`${aliceWebId}~${linkUuid}`]: {
            "2026-10-25T00:00:00Z": entity({
              entityId: `${aliceWebId}~${linkUuid}`,
              editionId: "edition-7",
              properties: {},
              linkData: {
                leftEntityId: `${aliceWebId}~${supplierUuid}`,
                rightEntityId: `${aliceWebId}~${productUuid}`,
              },
            }),
          },
        },
        edges: {},
        temporalAxes: {},
      },
    },
  }) as unknown as QueryEntitySubgraphQuery;
const response = responseWith(closedTypes);

const runTool = (
  tool: PetrinautAiAutomaticTool,
  input: unknown,
  signal = new AbortController().signal,
) =>
  // The panel awaits a host tool, so a synchronous throw is a rejection too.
  Promise.resolve().then(() =>
    tool.execute({
      input,
      toolCallId: "read",
      signal,
    } as PetrinautAiAutomaticToolExecuteParams),
  );
/** The user reading: their own web, alice-web, and their org's, org-web. */
const reader: HashWebReadUser = {
  accountId: aliceWebId as HashWebReadUser["accountId"],
  memberOf: [
    {
      org: {
        webId: orgWebId as HashWebReadUser["memberOf"][number]["org"]["webId"],
        shortname: "org",
        name: "Org",
      },
    },
  ],
};
const run = (
  query: QueryEntitySubgraph,
  input: unknown,
  { signedIn = true }: { signedIn?: boolean } = {},
) =>
  runTool(
    createHashEntityReadTool(query, () => (signedIn ? reader : undefined)),
    input,
  );

test("the read runs the request it built and returns each entity from its own edition", async () => {
  const query = vi.fn<QueryEntitySubgraph>(() => Promise.resolve(response));
  const input = { entityTypes: ["Supplier"], traversalDepth: 1 };

  const output = await run(query, input);

  expect(query).toHaveBeenCalledWith(
    hashEntityReadRequest(input, readerWebs),
    expect.any(AbortSignal),
  );
  expect(output).toEqual({
    propertyTypes: [
      { baseUrl: nameUrl, propertyTypeId: `${nameUrl}v/1`, title: "Old name" },
      {
        baseUrl: nameUrl,
        propertyTypeId: `${nameUrl}v/2`,
        title: "Name",
        description: "What it's called.",
      },
    ],
    entityTypes: [
      { entityTypeId: supplierTypeId, title: "Supplier" },
      { entityTypeId: hasTypeId, title: "Has" },
    ],
    entities: [
      {
        entityId: `${aliceWebId}~${supplierUuid}`,
        editionId: "edition-2",
        webId: aliceWebId,
        entityTypeIds: [
          "https://hash.ai/@alice/types/entity-type/supplier/v/1",
        ],
        label: "Acme Parts",
        properties: { [nameUrl]: "Acme Parts" },
        draft: false,
        matched: true,
      },
      {
        entityId: `${aliceWebId}~${linkUuid}`,
        editionId: "edition-7",
        webId: aliceWebId,
        entityTypeIds: ["https://hash.ai/@h/types/entity-type/has/v/1"],
        // A link with no label property is labelled by its type and uuid.
        label: `Has-${linkUuid.slice(0, 3)}`,
        properties: {},
        draft: false,
        matched: false,
        linkData: {
          leftEntityId: `${aliceWebId}~${supplierUuid}`,
          rightEntityId: `${aliceWebId}~${productUuid}`,
        },
      },
    ],
  });
});

/**
 * Two matched suppliers, in page order `other` then `supplier`, and the link
 * and product the traversal reached, with the vertices and property
 * definitions in the order given, as the graph's hash maps deliver them.
 */
const deliveredInOrder = (
  vertexOrder: readonly string[],
  propertyTypeOrder: readonly string[],
) => {
  const vertices = Object.fromEntries(
    [
      entity({
        entityId: `${aliceWebId}~${supplierUuid}`,
        editionId: "edition-supplier",
        properties: { [nameUrl]: "Acme Parts" },
      }),
      entity({
        entityId: `${aliceWebId}~${otherUuid}`,
        editionId: "edition-other",
        properties: { [nameUrl]: "Globex" },
      }),
      entity({
        entityId: `${aliceWebId}~${productUuid}`,
        editionId: "edition-product",
        properties: { [nameUrl]: "Widget" },
      }),
      entity({
        entityId: `${aliceWebId}~${linkUuid}`,
        editionId: "edition-link",
        properties: {},
        linkData: {
          leftEntityId: `${aliceWebId}~${supplierUuid}`,
          rightEntityId: `${aliceWebId}~${productUuid}`,
        },
      }),
    ].map((vertex) => [
      vertex.inner.metadata.recordId.entityId,
      { "2026-10-26T00:00:00Z": vertex },
    ]),
  );
  const { propertyTypes = {} } = response.queryEntitySubgraph.definitions ?? {};
  return {
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      definitions: {
        ...response.queryEntitySubgraph.definitions,
        propertyTypes: Object.fromEntries(
          propertyTypeOrder.map((id) => [
            id,
            propertyTypes[id as keyof typeof propertyTypes],
          ]),
        ),
      },
      subgraph: {
        ...response.queryEntitySubgraph.subgraph,
        roots: [otherUuid, supplierUuid].map((uuid) => ({
          baseId: `${aliceWebId}~${uuid}`,
          revisionId: "2026-10-26T00:00:00Z",
        })),
        vertices: Object.fromEntries(
          vertexOrder.map((uuid) => [
            `${aliceWebId}~${uuid}`,
            vertices[`${aliceWebId}~${uuid}`],
          ]),
        ),
      },
    },
  } as unknown as QueryEntitySubgraphQuery;
};

test("identical reads give identical results whatever order the graph delivers vertices and definitions in: matched entities in page order, then the rest by entity id", async () => {
  const input = { entityTypes: ["Supplier"], traversalDepth: 1 };
  const first = await run(
    () =>
      Promise.resolve(
        deliveredInOrder(
          [linkUuid, supplierUuid, productUuid, otherUuid],
          [`${nameUrl}v/2`, `${nameUrl}v/1`],
        ),
      ),
    input,
  );
  const second = await run(
    () =>
      Promise.resolve(
        deliveredInOrder(
          [productUuid, otherUuid, linkUuid, supplierUuid],
          [`${nameUrl}v/1`, `${nameUrl}v/2`],
        ),
      ),
    input,
  );

  expect(second).toEqual(first);
  const read = first as HashEntityReadResult;
  expect(
    read.entities.map(({ entityId, matched }) => [entityId, matched]),
  ).toEqual([
    [`${aliceWebId}~${otherUuid}`, true],
    [`${aliceWebId}~${supplierUuid}`, true],
    [`${aliceWebId}~${productUuid}`, false],
    [`${aliceWebId}~${linkUuid}`, false],
  ]);
  expect(
    read.propertyTypes.map(({ propertyTypeId }) => propertyTypeId),
  ).toEqual([`${nameUrl}v/1`, `${nameUrl}v/2`]);
  expect(read.entityTypes.map(({ entityTypeId }) => entityTypeId)).toEqual([
    supplierTypeId,
    hasTypeId,
  ]);
});

test("the host preserves both returned property versions with their distinct units", async () => {
  const durationUrl = "https://hash.ai/@alice/types/property-type/duration/";
  const mixedResponse = {
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      definitions: {
        ...response.queryEntitySubgraph.definitions,
        propertyTypes: {
          [`${durationUrl}v/1`]: propertyType(
            `${durationUrl}v/1`,
            "Duration",
            "Elapsed time in days.",
          ),
          [`${durationUrl}v/2`]: propertyType(
            `${durationUrl}v/2`,
            "Duration",
            "Elapsed time in hours.",
          ),
        },
      },
      subgraph: {
        ...response.queryEntitySubgraph.subgraph,
        vertices: {
          [`${aliceWebId}~${supplierUuid}`]: {
            "2026-10-26T00:00:00Z": entity({
              entityId: `${aliceWebId}~${supplierUuid}`,
              editionId: "edition-2",
              properties: { [durationUrl]: 5 },
            }),
          },
          [`${aliceWebId}~${otherUuid}`]: {
            "2026-10-26T00:00:00Z": entity({
              entityId: `${aliceWebId}~${otherUuid}`,
              editionId: "edition-other",
              properties: { [durationUrl]: 120 },
            }),
          },
        },
      },
    },
  } as unknown as QueryEntitySubgraphQuery;
  expect(await run(() => Promise.resolve(mixedResponse), {})).toMatchObject({
    propertyTypes: [
      {
        baseUrl: durationUrl,
        propertyTypeId: `${durationUrl}v/1`,
        title: "Duration",
        description: "Elapsed time in days.",
      },
      {
        baseUrl: durationUrl,
        propertyTypeId: `${durationUrl}v/2`,
        title: "Duration",
        description: "Elapsed time in hours.",
      },
    ],
    entities: [
      { properties: { [durationUrl]: 5 } },
      { properties: { [durationUrl]: 120 } },
    ],
  });
});

test("nested property definitions retain units through arrays without defining opaque JSON keys", async () => {
  const durationUrl = "https://hash.ai/@alice/types/property-type/duration/";
  const properties = {
    [nameUrl]: "Acme Parts",
    "https://hash.ai/@alice/types/property-type/order/": {
      items: [{ [durationUrl]: 5, note: "opaque", duration: 1 }],
    },
  };
  const nestedResponse = {
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      definitions: {
        ...response.queryEntitySubgraph.definitions,
        propertyTypes: {
          ...response.queryEntitySubgraph.definitions?.propertyTypes,
          [`${durationUrl}v/1`]: propertyType(
            `${durationUrl}v/1`,
            "Duration",
            "Elapsed time in days.",
          ),
        },
      },
      subgraph: {
        ...response.queryEntitySubgraph.subgraph,
        vertices: {
          [`${aliceWebId}~${supplierUuid}`]: {
            "2026-10-26T00:00:00Z": entity({
              entityId: `${aliceWebId}~${supplierUuid}`,
              editionId: "edition-2",
              properties,
            }),
          },
        },
      },
    },
  } as unknown as QueryEntitySubgraphQuery;
  const output = await run(() => Promise.resolve(nestedResponse), {});
  expect(output).toMatchObject({
    propertyTypes: [
      {
        baseUrl: durationUrl,
        title: "Duration",
        description: "Elapsed time in days.",
      },
      { baseUrl: nameUrl, propertyTypeId: `${nameUrl}v/1`, title: "Old name" },
      {
        baseUrl: nameUrl,
        propertyTypeId: `${nameUrl}v/2`,
        title: "Name",
        description: "What it's called.",
      },
    ],
    entities: [{ properties }],
  });
});

test("an entity reached by following links is left out when archived by its property, as pages are", async () => {
  const { subgraph } = response.queryEntitySubgraph;
  const withArchivedPage = {
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      subgraph: {
        ...subgraph,
        vertices: {
          ...subgraph.vertices,
          [`${aliceWebId}~${pageUuid}`]: {
            "2026-10-24T00:00:00Z": entity({
              entityId: `${aliceWebId}~${pageUuid}`,
              editionId: "edition-3",
              properties: { [archivedUrl]: true },
            }),
          },
          [`${aliceWebId}~${livePageUuid}`]: {
            "2026-10-24T00:00:00Z": entity({
              entityId: `${aliceWebId}~${livePageUuid}`,
              editionId: "edition-4",
              properties: { [archivedUrl]: false },
            }),
          },
        },
      },
    },
  } as unknown as QueryEntitySubgraphQuery;

  const output = await run(() => Promise.resolve(withArchivedPage), {});

  expect(
    (output as { entities: { entityId: string }[] }).entities.map(
      ({ entityId }) => entityId,
    ),
  ).toEqual([
    `${aliceWebId}~${supplierUuid}`,
    `${aliceWebId}~${linkUuid}`,
    `${aliceWebId}~${livePageUuid}`,
  ]);
});

/**
 * Draft links, as the graph returns them: entity ids carry `~draftId`, while
 * `linkData` endpoints always name entities by their base (live) id.
 */
const supplierBaseId = `${aliceWebId}~${supplierUuid}`;
const otherBaseId = `${aliceWebId}~${rivalUuid}`;
const toProductBaseId = `${aliceWebId}~${toProductUuid}`;
const draftSupplierId = `${supplierBaseId}~${draft1Uuid}`;
const otherDraftId = `${otherBaseId}~${draft2Uuid}`;
const liveProductId = `${aliceWebId}~${productUuid}`;
const toRivalId = `${aliceWebId}~${toRivalUuid}~${draftAbUuid}`;
const toProductId = `${toProductBaseId}~${draftAcUuid}`;
const fromProductId = `${aliceWebId}~${fromProductUuid}~${draftCaUuid}`;
const unrelatedLinkId = `${aliceWebId}~${unrelatedUuid}~${draftBcUuid}`;
const linkToLinkId = `${aliceWebId}~${linkToLinkUuid}~${draftLinkUuid}`;
const withLinkedDrafts = {
  queryEntitySubgraph: {
    ...response.queryEntitySubgraph,
    subgraph: {
      roots: [{ baseId: draftSupplierId, revisionId: "2026-10-26T00:00:00Z" }],
      vertices: Object.fromEntries(
        [
          entity({
            entityId: draftSupplierId,
            editionId: "edition-a",
            properties: {},
          }),
          entity({
            entityId: otherDraftId,
            editionId: "edition-b",
            properties: {},
          }),
          entity({
            entityId: liveProductId,
            editionId: "edition-c",
            properties: {},
          }),
          entity({
            entityId: toRivalId,
            editionId: "edition-ab",
            properties: {},
            linkData: {
              leftEntityId: supplierBaseId,
              rightEntityId: otherBaseId,
            },
          }),
          entity({
            entityId: toProductId,
            editionId: "edition-ac",
            properties: {},
            linkData: {
              leftEntityId: supplierBaseId,
              rightEntityId: liveProductId,
            },
          }),
          entity({
            entityId: fromProductId,
            editionId: "edition-ca",
            properties: {},
            linkData: {
              leftEntityId: liveProductId,
              rightEntityId: supplierBaseId,
            },
          }),
          entity({
            entityId: unrelatedLinkId,
            editionId: "edition-bc",
            properties: {},
            linkData: {
              leftEntityId: otherBaseId,
              rightEntityId: liveProductId,
            },
          }),
          entity({
            entityId: linkToLinkId,
            editionId: "edition-link",
            properties: {},
            linkData: {
              leftEntityId: toProductBaseId,
              rightEntityId: liveProductId,
            },
          }),
        ].map((vertex) => [
          vertex.inner.metadata.recordId.entityId,
          { "2026-10-26T00:00:00Z": vertex },
        ]),
      ),
      edges: {},
      temporalAxes: {},
    },
  },
} as unknown as QueryEntitySubgraphQuery;
const entityIdsRead = async (input: unknown) =>
  (
    (await run(() => Promise.resolve(withLinkedDrafts), input)) as {
      entities: { entityId: string }[];
    }
  ).entities.map(({ entityId }) => entityId);

test.each([undefined, false])(
  "a read that names a draft with includeDrafts %s retains its draft links (whose endpoints carry base ids) without widening to other drafts or links",
  async (includeDrafts) => {
    const query = vi.fn<QueryEntitySubgraph>(() =>
      Promise.resolve(withLinkedDrafts),
    );
    const output = await run(query, {
      entityIds: [draftSupplierId],
      includeDrafts,
    });
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        includeDrafts: true,
        traversalPaths: oneLinkDeep,
      }),
      expect.any(AbortSignal),
    );
    expect(output).toMatchObject({
      entities: [
        { entityId: draftSupplierId, draft: true, matched: true },
        { entityId: liveProductId, draft: false, matched: false },
        {
          entityId: toProductId,
          draft: true,
          linkData: {
            leftEntityId: supplierBaseId,
            rightEntityId: liveProductId,
          },
        },
        {
          entityId: toRivalId,
          draft: true,
          linkData: {
            leftEntityId: supplierBaseId,
            rightEntityId: otherBaseId,
          },
        },
        {
          entityId: fromProductId,
          draft: true,
          linkData: {
            leftEntityId: liveProductId,
            rightEntityId: supplierBaseId,
          },
        },
      ],
    });
  },
);

test("an explicitly named draft link is retained without retaining its unnamed draft endpoint", async () => {
  expect(await entityIdsRead({ entityIds: [unrelatedLinkId] })).toEqual([
    liveProductId,
    unrelatedLinkId,
  ]);
});

test("a read that asks for drafts returns every draft reached by following links", async () => {
  const everyEntity = [
    draftSupplierId,
    liveProductId,
    otherDraftId,
    toProductId,
    toRivalId,
    fromProductId,
    unrelatedLinkId,
    linkToLinkId,
  ];
  expect(
    await entityIdsRead({ entityIds: [draftSupplierId], includeDrafts: true }),
  ).toEqual(everyEntity);
  expect(await entityIdsRead({ includeDrafts: true })).toEqual(everyEntity);
});

test("a read that names no draft returns whatever the graph returns", async () => {
  expect(await entityIdsRead({ entityIds: [liveProductId] })).toContain(
    otherDraftId,
  );
  expect(await entityIdsRead({})).toHaveLength(8);
});

/**
 * A cursor as the graph sends one: the last match's sort values, which the
 * graph's client types as objects.
 */
const graphCursor = [
  "2026-10-26T00:00:00Z",
  "supplier",
  aliceWebId,
] as unknown as EntityQueryCursor;

const resolvedTimestamp = "2026-10-26T12:00:00Z" as Timestamp;
const resolvedTemporalAxes: QueryTemporalAxes = {
  variable: {
    axis: "decisionTime",
    interval: {
      start: { kind: "inclusive", limit: resolvedTimestamp },
      end: { kind: "inclusive", limit: resolvedTimestamp },
    },
  },
  pinned: {
    axis: "transactionTime",
    timestamp: resolvedTimestamp,
  },
};

test("a read asks for a page of the default size, or of the limit given, from the cursor and pinned temporalAxes given", () => {
  expect(hashEntityReadRequest({}, readerWebs)).toMatchObject({
    limit: hashEntityReadDefaultLimit,
  });
  expect(hashEntityReadRequest({}, readerWebs)).not.toHaveProperty("cursor");
  expect(
    hashEntityReadRequest({ limit: 25 }, readerWebs, {
      cursor: graphCursor,
      temporalAxes: resolvedTemporalAxes,
    }),
  ).toMatchObject({
    limit: 25,
    cursor: graphCursor,
    temporalAxes: resolvedTemporalAxes,
  });
});

const malformedCursor = {
  error:
    "The cursor is expired or wasn't issued by this read. Repeat the read without a cursor to start from the first page.",
};

/** A response like `response`, ending its page with `cursor` and page 1's resolved temporalAxes. */
const pageEndingAt = (cursor: unknown) =>
  ({
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      subgraph: {
        ...response.queryEntitySubgraph.subgraph,
        temporalAxes: {
          initial: hashEntityReadRequest({}, readerWebs).temporalAxes,
          resolved: resolvedTemporalAxes,
        },
      },
      cursor,
    },
  }) as unknown as QueryEntitySubgraphQuery;

const readTool = (query: QueryEntitySubgraph) =>
  createHashEntityReadTool(query, () => reader);

test("a response with a cursor gives an opaque token, never the graph's cursor or its snapshot time", async () => {
  const output = (await run(
    () => Promise.resolve(pageEndingAt(graphCursor)),
    {},
  )) as HashEntityReadResult;
  expect(output.cursor).toMatch(/^c_[0-9a-f-]{36}$/u);
  expect(output.cursor).not.toContain(resolvedTimestamp);
  expect(JSON.stringify(output)).not.toContain(resolvedTimestamp);
  await expect(
    run(() => Promise.resolve(pageEndingAt(null)), {}),
  ).resolves.not.toHaveProperty("cursor");
  await expect(
    run(() => Promise.resolve(response), {}),
  ).resolves.not.toHaveProperty("cursor");
});

test("a read given a cursor its tool issued passes page 1's graph cursor and pinned temporalAxes to the graph, page after page", async () => {
  const secondCursor = ["second"] as unknown as EntityQueryCursor;
  const query = vi
    .fn<QueryEntitySubgraph>()
    .mockResolvedValueOnce(pageEndingAt(graphCursor))
    .mockResolvedValueOnce(pageEndingAt(secondCursor))
    .mockResolvedValueOnce(response);
  const tool = readTool(query);
  const input = { entityTypes: ["Supplier"], limit: 50 };

  const page1 = (await runTool(tool, input)) as HashEntityReadResult;
  const page2 = (await runTool(tool, {
    ...input,
    cursor: page1.cursor,
  })) as HashEntityReadResult;
  expect(page2.cursor).toBeDefined();
  expect(page2.cursor).not.toBe(page1.cursor);
  const page3 = (await runTool(tool, {
    ...input,
    cursor: page2.cursor,
  })) as HashEntityReadResult;
  expect(page3).not.toHaveProperty("cursor");

  expect(query).toHaveBeenNthCalledWith(
    2,
    hashEntityReadRequest(input, readerWebs, {
      cursor: graphCursor,
      temporalAxes: resolvedTemporalAxes,
    }),
    expect.any(AbortSignal),
  );
  expect(query).toHaveBeenNthCalledWith(
    3,
    hashEntityReadRequest(input, readerWebs, {
      cursor: secondCursor,
      temporalAxes: resolvedTemporalAxes,
    }),
    expect.any(AbortSignal),
  );
});

const cursorFromAnotherRead = {
  error:
    "The cursor belongs to a different read: its filters changed, or, for a read without webIds or entityIds, the user's webs it covers did. Only limit, properties, fullValuesFor, traversalDepth and maxTokens may change between pages. Repeat the read without a cursor to start from the first page.",
};

test.each([
  {
    change: "entityTypes",
    page1: { entityTypes: ["Supplier"] },
    page2: { entityTypes: ["Customer"] },
  },
  {
    change: "propertyEquals",
    page1: {
      entityTypes: ["Supplier"],
      propertyEquals: [
        {
          property: "https://hash.ai/@alice/types/property-type/status/",
          value: "open",
        },
      ],
    },
    page2: {
      entityTypes: ["Supplier"],
      propertyEquals: [
        {
          property: "https://hash.ai/@alice/types/property-type/status/",
          value: "closed",
        },
      ],
    },
  },
  {
    change: "includeDrafts",
    page1: { entityTypes: ["Supplier"] },
    page2: { entityTypes: ["Supplier"], includeDrafts: true },
  },
  {
    change: "webIds",
    page1: { entityTypes: ["Supplier"] },
    page2: { entityTypes: ["Supplier"], webIds: [aliceWebId] },
  },
])(
  "a cursor given with a changed $change belongs to another read and settles an error without querying",
  async ({ page1: page1Input, page2: page2Input }) => {
    const query = vi
      .fn<QueryEntitySubgraph>()
      .mockResolvedValueOnce(pageEndingAt(graphCursor));
    const tool = readTool(query);
    const page1 = (await runTool(tool, page1Input)) as HashEntityReadResult;
    query.mockClear();
    await expect(
      runTool(tool, { ...page2Input, cursor: page1.cursor }),
    ).resolves.toEqual(cursorFromAnotherRead);
    expect(query).not.toHaveBeenCalled();
    // The cursor is still good for the read that issued it.
    query.mockResolvedValueOnce(response);
    await expect(
      runTool(tool, { ...page1Input, cursor: page1.cursor }),
    ).resolves.not.toHaveProperty("error");
  },
);

/** A second value for each entity-read field that picks which entities match, to change between pages. */
const changedEntityReadMatchFields: Record<
  Exclude<
    keyof HashEntityReadInput,
    (typeof hashEntityReadPageFields)[number] | "cursor"
  >,
  unknown
> = {
  entityTypes: ["Customer"],
  webIds: [aliceWebId],
  entityIds: [`${aliceWebId}~${supplierUuid}`],
  propertyEquals: [
    {
      property: "https://hash.ai/@alice/types/property-type/status/",
      value: "open",
    },
  ],
  includeDrafts: true,
  includeArchived: true,
};

/** A second value for each entity-read field that only shapes a page. */
const changedEntityReadPageFields: Record<
  (typeof hashEntityReadPageFields)[number],
  unknown
> = {
  limit: 10,
  properties: ["https://hash.ai/@alice/types/property-type/status/"],
  fullValuesFor: [`${aliceWebId}~${supplierUuid}`],
  traversalDepth: 0,
  maxTokens: 5_000,
};

test("every entity-read input field outside the page-shaping set is covered by the cursor's read check", () => {
  expect(
    new Set([
      ...Object.keys(changedEntityReadMatchFields),
      ...hashEntityReadPageFields,
      "cursor",
    ]),
  ).toEqual(new Set(Object.keys(hashEntityReadInputSchema.entries)));
});

test.each(
  Object.keys(hashEntityReadInputSchema.entries).filter(
    (field) =>
      field !== "cursor" &&
      !(hashEntityReadPageFields as readonly string[]).includes(field),
  ),
)(
  "an entity-read cursor carried to a read with %s changed is refused without querying",
  async (field) => {
    const query = vi
      .fn<QueryEntitySubgraph>()
      .mockResolvedValueOnce(pageEndingAt(graphCursor));
    const tool = readTool(query);
    const page1Input = { entityTypes: ["Supplier"] };
    const page1 = (await runTool(tool, page1Input)) as HashEntityReadResult;
    query.mockClear();
    await expect(
      runTool(tool, {
        ...page1Input,
        [field]:
          changedEntityReadMatchFields[
            field as keyof typeof changedEntityReadMatchFields
          ],
        cursor: page1.cursor,
      }),
    ).resolves.toEqual(cursorFromAnotherRead);
    expect(query).not.toHaveBeenCalled();
  },
);

test.each([...hashEntityReadPageFields])(
  "an entity-read cursor carried to the same read with %s changed keeps paging",
  async (field) => {
    const query = vi
      .fn<QueryEntitySubgraph>()
      .mockResolvedValue(pageEndingAt(graphCursor));
    const tool = readTool(query);
    const page1Input = { entityTypes: ["Supplier"] };
    const page1 = (await runTool(tool, page1Input)) as HashEntityReadResult;
    await expect(
      runTool(tool, {
        ...page1Input,
        [field]: changedEntityReadPageFields[field],
        cursor: page1.cursor,
      }),
    ).resolves.not.toHaveProperty("error");
  },
);

test("an unchanged read without webIds is refused once the user's webs change between pages, and the error names that cause", async () => {
  let user: HashWebReadUser = reader;
  const query = vi
    .fn<QueryEntitySubgraph>()
    .mockResolvedValueOnce(pageEndingAt(graphCursor));
  const tool = createHashEntityReadTool(query, () => user);
  const input = { entityTypes: ["Supplier"] };
  const page1 = (await runTool(tool, input)) as HashEntityReadResult;
  user = { ...reader, memberOf: [] };
  query.mockClear();
  await expect(
    runTool(tool, { ...input, cursor: page1.cursor }),
  ).resolves.toEqual(cursorFromAnotherRead);
  expect(cursorFromAnotherRead.error).toMatch(
    /its filters changed, or, for a read without webIds or entityIds, the user's webs it covers did\..*Repeat the read without a cursor/u,
  );
  expect(query).not.toHaveBeenCalled();
});

test("a read by entityIds alone keeps paging when the user's webs change between pages, since it has no web scope", async () => {
  let user: HashWebReadUser = reader;
  const query = vi
    .fn<QueryEntitySubgraph>()
    .mockResolvedValue(pageEndingAt(graphCursor));
  const tool = createHashEntityReadTool(query, () => user);
  const input = { entityIds: [`${aliceWebId}~${supplierUuid}`] };
  const page1 = (await runTool(tool, input)) as HashEntityReadResult;
  user = { ...reader, memberOf: [] };
  await expect(
    runTool(tool, { ...input, cursor: page1.cursor }),
  ).resolves.not.toHaveProperty("error");
  expect(query).toHaveBeenCalledTimes(2);
});

test("the same read restated, or with only its page shape changed, keeps paging", async () => {
  const status = "https://hash.ai/@alice/types/property-type/status/";
  const region = "https://hash.ai/@alice/types/property-type/region/";
  const query = vi
    .fn<QueryEntitySubgraph>()
    .mockResolvedValue(pageEndingAt(graphCursor));
  const tool = readTool(query);
  const page1 = (await runTool(tool, {
    entityTypes: ["Supplier", "Customer"],
    propertyEquals: [
      { property: status, value: "open" },
      { property: region, value: "EU" },
    ],
  })) as HashEntityReadResult;

  const page2 = (await runTool(tool, {
    entityTypes: ["Customer", "Supplier"],
    propertyEquals: [
      { property: `${region}v/1`, value: "EU" },
      { property: status, value: "open" },
    ],
    webIds: [orgWebId, aliceWebId],
    includeDrafts: false,
    includeArchived: false,
    limit: 10,
    properties: [status],
    traversalDepth: 0,
    cursor: page1.cursor,
  })) as HashEntityReadResult;
  expect(page2).not.toHaveProperty("error");
  expect(page2.cursor).toBeDefined();
  expect(query).toHaveBeenLastCalledWith(
    expect.objectContaining({ cursor: graphCursor, limit: 10 }),
    expect.any(AbortSignal),
  );
});

test("a tampered, forged or self-encoded cursor settles malformedCursor without querying", async () => {
  const query = vi
    .fn<QueryEntitySubgraph>()
    .mockResolvedValueOnce(pageEndingAt(graphCursor));
  const tool = readTool(query);
  const page1 = (await runTool(tool, {})) as HashEntityReadResult;
  const issued = page1.cursor!;
  query.mockClear();

  const base64url = (value: unknown) =>
    btoa(JSON.stringify(value))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/u, "");
  for (const notACursor of [
    "not a cursor",
    "!!!",
    `${issued}x`,
    issued.slice(0, -1),
    issued.toUpperCase(),
    `c_${crypto.randomUUID()}`,
    base64url({ cursor: graphCursor }),
    base64url({
      cursor: graphCursor,
      temporalAxes: {
        ...resolvedTemporalAxes,
        pinned: { axis: "transactionTime", timestamp: "2001-01-01T00:00:00Z" },
      },
    }),
    "__proto__",
    "constructor",
  ]) {
    await expect(runTool(tool, { cursor: notACursor })).resolves.toEqual(
      malformedCursor,
    );
  }
  expect(query).not.toHaveBeenCalled();
});

test("a cursor one read tool issued isn't accepted by another", async () => {
  const query = vi.fn<QueryEntitySubgraph>(() =>
    Promise.resolve(pageEndingAt(graphCursor)),
  );
  const page1 = (await runTool(readTool(query), {})) as HashEntityReadResult;
  query.mockClear();
  await expect(
    runTool(readTool(query), { cursor: page1.cursor }),
  ).resolves.toEqual(malformedCursor);
  expect(query).not.toHaveBeenCalled();
});

test(`a read tool remembers only its last ${hashReadMaxCursors} cursors, forgetting the oldest first`, async () => {
  const query = vi.fn<QueryEntitySubgraph>(() =>
    Promise.resolve(pageEndingAt(graphCursor)),
  );
  const tool = readTool(query);
  const issued: string[] = [];
  for (let index = 0; index <= hashReadMaxCursors; index++) {
    issued.push(((await runTool(tool, {})) as HashEntityReadResult).cursor!);
  }
  expect(new Set(issued).size).toBe(hashReadMaxCursors + 1);
  query.mockClear();

  await expect(runTool(tool, { cursor: issued[0] })).resolves.toEqual(
    malformedCursor,
  );
  expect(query).not.toHaveBeenCalled();
  // Reading with a remembered cursor issues one more, forgetting issued[1].
  await expect(runTool(tool, { cursor: issued[2] })).resolves.toHaveProperty(
    "cursor",
  );
  await expect(
    runTool(tool, { cursor: issued.at(-1) }),
  ).resolves.toHaveProperty("cursor");
  expect(query).toHaveBeenCalledTimes(2);
  await expect(runTool(tool, { cursor: issued[1] })).resolves.toEqual(
    malformedCursor,
  );
});

test("includeArchived controls both the request filter and traversed metadata/property archived entities", async () => {
  expect(hashEntityReadRequest({ includeArchived: true }, readerWebs)).toEqual(
    expect.objectContaining({
      filter: { all: [inWebs(readerWebs)] },
    }),
  );
  const archivedTraversed = {
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      subgraph: {
        ...response.queryEntitySubgraph.subgraph,
        vertices: {
          ...response.queryEntitySubgraph.subgraph.vertices,
          [`${aliceWebId}~${archivedMetaUuid}`]: {
            "2026-10-26T00:00:00Z": {
              kind: "entity",
              inner: {
                metadata: {
                  recordId: {
                    entityId: `${aliceWebId}~${archivedMetaUuid}`,
                    editionId: "edition-arch-meta",
                  },
                  entityTypeIds: [supplierTypeId],
                  archived: true,
                },
                properties: { [nameUrl]: "Retired Meta" },
              },
            },
          },
          [`${aliceWebId}~${archivedPropUuid}`]: {
            "2026-10-26T00:00:00Z": entity({
              entityId: `${aliceWebId}~${archivedPropUuid}`,
              editionId: "edition-arch-prop",
              properties: { [nameUrl]: "Retired Prop", [archivedUrl]: true },
            }),
          },
        },
      },
    },
  } as unknown as QueryEntitySubgraphQuery;

  const defaultRead = (await run(
    () => Promise.resolve(archivedTraversed),
    {},
  )) as HashEntityReadResult;
  expect(defaultRead.entities.map(({ entityId }) => entityId)).toEqual([
    `${aliceWebId}~${supplierUuid}`,
    `${aliceWebId}~${linkUuid}`,
  ]);

  const withArchived = (await run(() => Promise.resolve(archivedTraversed), {
    includeArchived: true,
  })) as HashEntityReadResult;
  expect(withArchived.entities.map(({ entityId }) => entityId)).toEqual(
    expect.arrayContaining([
      `${aliceWebId}~${supplierUuid}`,
      `${aliceWebId}~${linkUuid}`,
      `${aliceWebId}~${archivedMetaUuid}`,
      `${aliceWebId}~${archivedPropUuid}`,
    ]),
  );
});

test("browser-side properties projection drops unselected properties and their propertyTypes while preserving label and fullValuesFor targets", async () => {
  const notesUrl = "https://hash.ai/@alice/types/property-type/notes/";
  const codeUrl = "https://hash.ai/@alice/types/property-type/code/";
  const multiPropResponse = {
    queryEntitySubgraph: {
      closedMultiEntityTypes: closedTypes,
      definitions: {
        dataTypes: {},
        entityTypes: {},
        propertyTypes: {
          [`${nameUrl}v/2`]: propertyType(`${nameUrl}v/2`, "Name"),
          [`${notesUrl}v/1`]: propertyType(`${notesUrl}v/1`, "Notes"),
          [`${codeUrl}v/1`]: propertyType(`${codeUrl}v/1`, "Code"),
        },
      },
      subgraph: {
        roots: [
          {
            baseId: `${aliceWebId}~${supplierUuid}`,
            revisionId: "2026-10-26T00:00:00Z",
          },
        ],
        vertices: {
          [`${aliceWebId}~${supplierUuid}`]: {
            "2026-10-26T00:00:00Z": entity({
              entityId: `${aliceWebId}~${supplierUuid}`,
              editionId: "e1",
              properties: {
                [nameUrl]: "Acme Parts",
                [notesUrl]: "Big description",
                [codeUrl]: "ACME-01",
              },
            }),
          },
          [`${aliceWebId}~${otherUuid}`]: {
            "2026-10-26T00:00:00Z": entity({
              entityId: `${aliceWebId}~${otherUuid}`,
              editionId: "e2",
              properties: {
                [nameUrl]: "Beta Parts",
                [notesUrl]: "Other notes",
                [codeUrl]: "BETA-02",
              },
            }),
          },
        },
        edges: {},
        temporalAxes: {},
      },
    },
  } as unknown as QueryEntitySubgraphQuery;

  const projected = (await run(() => Promise.resolve(multiPropResponse), {
    properties: [codeUrl],
    fullValuesFor: [
      { entityId: `${aliceWebId}~${supplierUuid}`, path: ["notes"] },
    ],
  })) as HashEntityReadResult;

  const supplier = projected.entities.find(
    ({ entityId }) => entityId === `${aliceWebId}~${supplierUuid}`,
  );
  const other = projected.entities.find(
    ({ entityId }) => entityId === `${aliceWebId}~${otherUuid}`,
  );
  // Label still derives from `name` even though `name` was not selected.
  expect(supplier?.label).toBe("Acme Parts");
  expect(Object.keys(supplier?.properties ?? {}).toSorted()).toEqual(
    [codeUrl, notesUrl].toSorted(),
  );
  expect(other?.label).toBe("Beta Parts");
  expect(Object.keys(other?.properties ?? {})).toEqual([codeUrl]);
  // Unused `name` definition is dropped from wire payload.
  expect(
    projected.propertyTypes.map(({ baseUrl }) => baseUrl).toSorted(),
  ).toEqual([codeUrl, notesUrl].toSorted());

  const wholeEntity = (await run(() => Promise.resolve(multiPropResponse), {
    properties: [codeUrl],
    fullValuesFor: [`${aliceWebId}~${supplierUuid}`],
  })) as HashEntityReadResult;
  expect(
    Object.keys(
      wholeEntity.entities.find(
        ({ entityId }) => entityId === `${aliceWebId}~${supplierUuid}`,
      )?.properties ?? {},
    ).toSorted(),
  ).toEqual([codeUrl, nameUrl, notesUrl].toSorted());
});

test("an entity read whose wire payload exceeds 12 MiB returns an oversized refusal instead of posting past Brunch's body limit", async () => {
  const notesUrl = "https://hash.ai/@alice/types/property-type/notes/";
  const hugeResponse = {
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      subgraph: {
        ...response.queryEntitySubgraph.subgraph,
        vertices: {
          ...response.queryEntitySubgraph.subgraph.vertices,
          [`${aliceWebId}~${supplierUuid}`]: {
            "2026-10-26T00:00:00Z": entity({
              entityId: `${aliceWebId}~${supplierUuid}`,
              editionId: "e-huge",
              properties: { [notesUrl]: "x".repeat(12 * 1024 * 1024 + 1024) },
            }),
          },
        },
      },
    },
  } as unknown as QueryEntitySubgraphQuery;

  const output = await run(() => Promise.resolve(hugeResponse), {});
  expect(output).toEqual({
    refused: true,
    payloadBytes: expect.any(Number),
    matched: 1,
    linked: 1,
  });
  expect((output as { payloadBytes: number }).payloadBytes).toBeGreaterThan(
    12 * 1024 * 1024,
  );
});

/** The UTF-8 bytes the platform's JSON serializer gives `value`. */
const wireBytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

test.each([
  // Each zero is one byte on the wire.
  ["small numbers", [0, 0, 0, 0]],
  // Escapes and lone surrogates take more bytes than their characters encode to.
  [
    "escaped and multibyte text",
    'He said "hi"\n\t\\ \u0007 — naïve 日本 😀 \ud800',
  ],
  [
    "nested lists, objects and tiny primitives",
    { a: [0, 1, -0, true, false, null, [], {}], ключ: { é: -0.5 } },
  ],
])(
  "an entity read carrying %s is returned at and one byte under the 12 MiB wire limit, and refused one byte over it",
  async (_name, samples) => {
    const samplesUrl = "https://hash.ai/@alice/types/property-type/samples/";
    const notesUrl = "https://hash.ai/@alice/types/property-type/notes/";
    const read = (notes: string) =>
      run(
        () =>
          Promise.resolve({
            queryEntitySubgraph: {
              ...response.queryEntitySubgraph,
              subgraph: {
                ...response.queryEntitySubgraph.subgraph,
                vertices: {
                  ...response.queryEntitySubgraph.subgraph.vertices,
                  [`${aliceWebId}~${supplierUuid}`]: {
                    "2026-10-26T00:00:00Z": entity({
                      entityId: `${aliceWebId}~${supplierUuid}`,
                      editionId: "edition-2",
                      properties: {
                        [nameUrl]: "Acme Parts",
                        [samplesUrl]: samples,
                        [notesUrl]: notes,
                      },
                    }),
                  },
                },
              },
            },
          } as unknown as QueryEntitySubgraphQuery),
        {},
      );

    // The read has no cursor, so its wire size is fixed but for the ASCII
    // notes, each character of which is one byte.
    const unpadded = (await read("")) as HashEntityReadResult;
    expect(unpadded.cursor).toBeUndefined();
    const padTo = (bytes: number) => "n".repeat(bytes - wireBytes(unpadded));

    for (const bytes of [
      hashEntityReadMaxPayloadBytes - 1,
      hashEntityReadMaxPayloadBytes,
    ]) {
      const output = await read(padTo(bytes));
      expect(output).not.toHaveProperty("refused");
      expect(wireBytes(output)).toBe(bytes);
    }

    const over = await read(padTo(hashEntityReadMaxPayloadBytes + 1));
    expect(over).toEqual({
      refused: true,
      payloadBytes: expect.any(Number),
      matched: 1,
      linked: 1,
    });
    expect((over as { payloadBytes: number }).payloadBytes).toBeGreaterThan(
      hashEntityReadMaxPayloadBytes,
    );
  },
);

test("browser property projection preserves own __proto__ keys without mutating the object prototype", async () => {
  const codeUrl = "https://hash.ai/@alice/types/property-type/code/";
  const protoProps = JSON.parse(
    `{"__proto__":{"polluted":true},${JSON.stringify(codeUrl)}:"A1"}`,
  ) as Record<string, unknown>;
  const protoResponse = {
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      subgraph: {
        ...response.queryEntitySubgraph.subgraph,
        vertices: {
          [`${aliceWebId}~${supplierUuid}`]: {
            "2026-10-26T00:00:00Z": entity({
              entityId: `${aliceWebId}~${supplierUuid}`,
              editionId: "e-proto",
              properties: protoProps,
            }),
          },
        },
      },
    },
  } as unknown as QueryEntitySubgraphQuery;

  const output = (await run(() => Promise.resolve(protoResponse), {
    properties: [codeUrl],
    fullValuesFor: [
      { entityId: `${aliceWebId}~${supplierUuid}`, path: ["__proto__"] },
    ],
  })) as HashEntityReadResult;
  const projected = output.entities[0]?.properties;
  expect(projected).toBeDefined();
  expect(Object.getPrototypeOf(projected)).toBe(Object.prototype);
  expect(Object.hasOwn(projected ?? {}, "__proto__")).toBe(true);
  expect(
    (projected as Record<string, unknown> & { polluted?: boolean }).polluted,
  ).toBeUndefined();
});

test("a read given a cursor it didn't give settles with an error saying to start again, without querying", async () => {
  const query = vi.fn<QueryEntitySubgraph>(() => Promise.resolve(response));
  await expect(run(query, { cursor: "not-a-cursor" })).resolves.toEqual({
    error:
      "The cursor is expired or wasn't issued by this read. Repeat the read without a cursor to start from the first page.",
  });
  expect(query).not.toHaveBeenCalled();
});

test.each([
  [7, 3],
  [9, 3],
  [2, 1000],
  [1, 1],
])(
  "following each cursor until none comes back reads each of %s matches once, %s to a page",
  async (matches, limit) => {
    const ids = Array.from(
      { length: matches },
      (_, index) => `${aliceWebId}~supplier-${String(index).padStart(3, "0")}`,
    );
    const linkId = `${aliceWebId}~${sharedLinkUuid}`;
    /**
     * A graph over `ids` in a fixed order, cursoring by the last match a
     * page holds and giving a cursor whenever a page holds its limit, as the
     * graph does, so the last page may be empty. Each page also reaches the
     * same link, as traversal may.
     */
    const query = vi.fn<QueryEntitySubgraph>((request) => {
      const after = request.cursor?.[0] as string | undefined;
      const start = after === undefined ? 0 : ids.indexOf(after) + 1;
      const page = ids.slice(start, start + (request.limit ?? 1000));
      return Promise.resolve({
        queryEntitySubgraph: {
          ...response.queryEntitySubgraph,
          cursor: page.length === request.limit ? [page.at(-1)] : null,
          subgraph: {
            ...response.queryEntitySubgraph.subgraph,
            roots: page.map((baseId) => ({
              baseId,
              revisionId: "2026-10-26T00:00:00Z",
            })),
            vertices: Object.fromEntries([
              ...page.map((entityId) => [
                entityId,
                {
                  "2026-10-26T00:00:00Z": entity({
                    entityId,
                    editionId: `${entityId}-edition`,
                    properties: {},
                  }),
                },
              ]),
              [
                linkId,
                {
                  "2026-10-25T00:00:00Z": entity({
                    entityId: linkId,
                    editionId: "link-edition",
                    properties: {},
                    linkData: {
                      leftEntityId: ids[0]!,
                      rightEntityId: `${aliceWebId}~${productUuid}`,
                    },
                  }),
                },
              ],
            ]),
          },
        },
      } as unknown as QueryEntitySubgraphQuery);
    });

    const matched: string[] = [];
    let cursor: string | undefined;
    const tool = createHashEntityReadTool(query, () => reader);
    for (let pages = 0; pages <= matches + 1; pages++) {
      const output = (await runTool(tool, {
        entityTypes: ["Supplier"],
        traversalDepth: 1,
        limit,
        ...(cursor === undefined ? {} : { cursor }),
      })) as HashEntityReadResult;
      matched.push(
        ...output.entities
          .filter((read) => read.matched)
          .map(({ entityId }) => entityId),
      );
      cursor = output.cursor;
      if (cursor === undefined) {
        break;
      }
    }

    expect(cursor).toBeUndefined();
    expect(matched).toEqual(ids);
    expect(new Set(matched).size).toBe(matches);
    expect(query).toHaveBeenCalledTimes(Math.floor(matches / limit) + 1);
  },
);

test("a failed query settles the read with its message, so the agent can tell the model why", async () => {
  const graphQlError = new Error("Response not successful: GraphQL error");
  await expect(run(() => Promise.reject(graphQlError), {})).resolves.toEqual({
    error: "Response not successful: GraphQL error",
  });
});

test("a query that fails because the call was cancelled still rejects", async () => {
  const controller = new AbortController();
  const aborted = new Error("aborted");
  const tool = createHashEntityReadTool(
    () => {
      controller.abort();
      return Promise.reject(aborted);
    },
    () => reader,
  );
  await expect(runTool(tool, {}, controller.signal)).rejects.toBe(aborted);
});

test("each entity is labelled from its closed type, and an entity whose closed type the response lacks has no label", async () => {
  const onlySupplierClosed = responseWith({
    [supplierTypeId]: closedTypes[supplierTypeId],
  });
  const output = await run(() => Promise.resolve(onlySupplierClosed), {});
  expect(output).toMatchObject({
    entityTypes: [{ entityTypeId: supplierTypeId, title: "Supplier" }],
    entities: [
      { entityId: `${aliceWebId}~${supplierUuid}`, label: "Acme Parts" },
      { entityId: `${aliceWebId}~${linkUuid}` },
    ],
  });
  expect(output).not.toHaveProperty(["entities", 1, "label"]);
});

test("the agent's own keys, such as which values it shows in full, are accepted and don't change what is read", async () => {
  const query = vi.fn<QueryEntitySubgraph>(() => Promise.resolve(response));
  const input = { entityIds: [`${aliceWebId}~${supplierUuid}`] };
  const output = await run(query, {
    ...input,
    fullValuesFor: [`${aliceWebId}~${supplierUuid}`],
  });
  expect(query).toHaveBeenCalledWith(
    hashEntityReadRequest(input, undefined),
    expect.any(AbortSignal),
  );
  expect(output).toEqual(await run(query, input));
});

const orderNumberUrl =
  "https://hash.ai/@h/types/property-type/sales-order-number/";
const isPaidUrl = "https://hash.ai/@h/types/property-type/is-paid/";
const orderNumberIs = (
  value: string | number | boolean,
  url = orderNumberUrl,
) => ({
  equal: [{ path: ["properties", url] }, { parameter: value }],
});

test("a read by property values adds one equal condition per value on its base URL, all of which must match beside the other filters", () => {
  const input = {
    entityTypes: ["Sales Order"],
    propertyEquals: [
      // A versioned id is reduced to its base URL, the key entities use.
      { property: `${orderNumberUrl}v/2`, value: "1000000283" },
      { property: isPaidUrl, value: false },
    ],
  };
  expect(hashEntityReadRequest(input, readerWebs).filter).toEqual({
    all: [
      {
        any: [
          {
            equal: [{ path: ["type", "title"] }, { parameter: "Sales Order" }],
          },
        ],
      },
      orderNumberIs("1000000283"),
      orderNumberIs(false, isPaidUrl),
      inWebs(readerWebs),
      ...notArchived,
    ],
  });
  // A number stays a number: it isn't coerced to the string a property may hold.
  expect(
    hashEntityReadRequest(
      { propertyEquals: [{ property: orderNumberUrl, value: 283 }] },
      readerWebs,
    ).filter,
  ).toEqual({ all: [orderNumberIs(283), inWebs(readerWebs), ...notArchived] });
});

test("properties does not change the graph request, but projects the returned entity properties and propertyTypes", async () => {
  const query = vi.fn<QueryEntitySubgraph>(() => Promise.resolve(response));
  const input = { entityIds: [`${aliceWebId}~${supplierUuid}`] };
  const output = (await run(query, {
    ...input,
    properties: [orderNumberUrl],
  })) as HashEntityReadResult;
  expect(query).toHaveBeenCalledWith(
    hashEntityReadRequest(input, undefined),
    expect.any(AbortSignal),
  );
  expect(output.propertyTypes).toEqual([]);
  expect(output.entities[0]?.properties).toEqual({});
  expect(output.entities[0]?.label).toBe("Acme Parts");
});

test("an input the agent's contract doesn't allow is refused before any query", async () => {
  const query = vi.fn<QueryEntitySubgraph>(() => Promise.resolve(response));
  await expect(
    run(query, {
      propertyEquals: [{ property: "sales_order_number", value: "1" }],
    }),
  ).rejects.toThrow(/base URL/u);
  await expect(run(query, { entityTypes: "Supplier" })).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
});

/** The filter of the request the read ran. */
const filterRead = async (input: unknown) => {
  const query = vi.fn<QueryEntitySubgraph>(() => Promise.resolve(response));
  await run(query, input);
  return query.mock.calls[0]?.[0].filter;
};
const supplierIdFilter = {
  any: [
    {
      all: [
        { equal: [{ path: ["uuid"] }, { parameter: supplierUuid }] },
        { equal: [{ path: ["webId"] }, { parameter: hashWebId }] },
        { not: { exists: { path: ["draftId"] } } },
      ],
    },
  ],
};

test("a read naming no webs or entities reads only the user's own web and each org web, never every web they can see", async () => {
  expect(await filterRead({})).toEqual({
    all: [inWebs([aliceWebId, orgWebId]), ...notArchived],
  });
  expect(await filterRead({ entityTypes: ["Supplier"] })).toEqual({
    all: [
      {
        any: [
          { equal: [{ path: ["type", "title"] }, { parameter: "Supplier" }] },
        ],
      },
      inWebs([aliceWebId, orgWebId]),
      ...notArchived,
    ],
  });
});

test("a read naming webs reads exactly those, wherever they are", async () => {
  expect(await filterRead({ webIds: [hashWebId, hashWebId] })).toEqual({
    all: [inWebs([hashWebId]), ...notArchived],
  });
});

test("a read by entity ids alone adds no web filter, since each id names its web; with webIds too, both filters must match", async () => {
  expect(
    await filterRead({ entityIds: [`${hashWebId}~${supplierUuid}`] }),
  ).toEqual({
    all: [supplierIdFilter, ...notArchived],
  });
  expect(
    await filterRead({
      entityIds: [`${hashWebId}~${supplierUuid}`],
      webIds: [orgWebId],
    }),
  ).toEqual({
    all: [supplierIdFilter, inWebs([orgWebId]), ...notArchived],
  });
});

test("with no user signed in, a read naming neither webs nor entities settles { error } without a query, and one naming them still runs", async () => {
  const query = vi.fn<QueryEntitySubgraph>(() => Promise.resolve(response));
  await expect(run(query, {}, { signedIn: false })).resolves.toEqual({
    error: "No user is signed in to HASH.",
  });
  await expect(
    run(query, { entityTypes: ["Supplier"] }, { signedIn: false }),
  ).resolves.toEqual({ error: "No user is signed in to HASH." });
  expect(query).not.toHaveBeenCalled();

  expect(hashEntityReadWebIds({ webIds: [hashWebId] }, undefined)).toEqual({
    webIds: [hashWebId],
  });
  expect(
    hashEntityReadWebIds(
      { entityIds: [`${hashWebId}~${supplierUuid}`] },
      undefined,
    ),
  ).toEqual({});
});

test("an entity read never runs with an empty web scope, which would filter by no web", () => {
  expect(() => hashEntityReadRequest({}, [])).toThrow(/can't be empty/u);
});

/** `entries` as an object whose keys come in the order given. */
const inKeyOrder = (entries: readonly (readonly [string, unknown])[]) =>
  Object.fromEntries(entries);

/** Equal values with equal key order at every depth, as they serialise. */
const expectIdentical = (left: unknown, right: unknown) => {
  expect(right).toEqual(left);
  expect(JSON.stringify(right)).toBe(JSON.stringify(left));
};

const ratingUrl = "https://hash.ai/@alice/types/property-type/rating/";
const addressUrl = "https://hash.ai/@alice/types/property-type/address/";
const streetUrl = "https://hash.ai/@alice/types/property-type/street/";
const cityUrl = "https://hash.ai/@alice/types/property-type/city/";
const definitionUrl = "https://hash.ai/@alice/types/property-type/definition/";

test("identical reads give identical results whatever order the graph delivers an entity's properties, nested property objects, object values and types in: each sorted by key, arrays in their own order", async () => {
  const deliveredWith = (reversed: boolean) => {
    const order = (entries: (readonly [string, unknown])[]) =>
      inKeyOrder(reversed ? [...entries].reverse() : entries);
    const supplier = entity({
      entityId: `${aliceWebId}~${supplierUuid}`,
      editionId: "edition-2",
      properties: order([
        [nameUrl, "Acme Parts"],
        [ratingUrl, [3, 1, 2]],
        [
          addressUrl,
          order([
            [streetUrl, "1 Main St"],
            [cityUrl, "Springfield"],
          ]),
        ],
        [
          definitionUrl,
          order([
            [
              "places",
              [
                order([
                  ["name", "p1"],
                  ["id", "a"],
                ]),
              ],
            ],
            ["arcs", []],
          ]),
        ],
      ]),
    });
    supplier.inner.metadata.entityTypeIds = reversed
      ? [supplierTypeId, hasTypeId]
      : [hasTypeId, supplierTypeId];
    return {
      queryEntitySubgraph: {
        ...response.queryEntitySubgraph,
        subgraph: {
          ...response.queryEntitySubgraph.subgraph,
          vertices: {
            [`${aliceWebId}~${supplierUuid}`]: {
              "2026-10-26T00:00:00Z": supplier,
            },
          },
        },
      },
    } as unknown as QueryEntitySubgraphQuery;
  };
  const read = async (reversed: boolean) =>
    (await run(() => Promise.resolve(deliveredWith(reversed)), {
      entityTypes: ["Supplier"],
    })) as HashEntityReadResult;

  const first = await read(false);
  expectIdentical(first, await read(true));
  const [supplier] = first.entities;
  expect(supplier?.entityTypeIds).toEqual([supplierTypeId, hasTypeId]);
  expect(JSON.stringify(supplier?.properties)).toBe(
    JSON.stringify({
      [addressUrl]: { [cityUrl]: "Springfield", [streetUrl]: "1 Main St" },
      [definitionUrl]: { arcs: [], places: [{ id: "a", name: "p1" }] },
      [nameUrl]: "Acme Parts",
      [ratingUrl]: [3, 1, 2],
    }),
  );
});

test("with properties chosen, an entity id without a draft part in fullValuesFor keeps every property of each edition of that entity, and a draft's id only of that draft", async () => {
  const liveId = `${aliceWebId}~${supplierUuid}`;
  const draftId = `${liveId}~${draft1Uuid}`;
  const editions = {
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      subgraph: {
        roots: [liveId, draftId].map((baseId) => ({
          baseId,
          revisionId: "2026-10-26T00:00:00Z",
        })),
        vertices: Object.fromEntries(
          [liveId, draftId].map((entityId) => [
            entityId,
            {
              "2026-10-26T00:00:00Z": entity({
                entityId,
                editionId: `edition-${entityId}`,
                properties: { [nameUrl]: "Acme Parts", [ratingUrl]: 4 },
              }),
            },
          ]),
        ),
        edges: {},
        temporalAxes: {},
      },
    },
  } as unknown as QueryEntitySubgraphQuery;
  const propertiesWith = async (fullValuesFor: readonly string[]) =>
    (
      (await run(() => Promise.resolve(editions), {
        entityIds: [liveId],
        includeDrafts: true,
        properties: [nameUrl],
        fullValuesFor,
      })) as HashEntityReadResult
    ).entities.map(({ entityId, properties }) => [entityId, properties]);

  const everyProperty = { [nameUrl]: "Acme Parts", [ratingUrl]: 4 };
  expect(await propertiesWith([liveId])).toEqual([
    [liveId, everyProperty],
    [draftId, everyProperty],
  ]);
  expect(await propertiesWith([draftId])).toEqual([
    [liveId, { [nameUrl]: "Acme Parts" }],
    [draftId, everyProperty],
  ]);
});

/** One matched entity in each of four webs, and links reaching others. */
const acrossWebs = {
  queryEntitySubgraph: {
    ...response.queryEntitySubgraph,
    subgraph: {
      roots: [
        `${aliceWebId}~${ownUuid}`,
        `${orgWebId}~${orgUuid}`,
        `${hashWebId}~${namedUuid}`,
      ].map((baseId) => ({ baseId, revisionId: "2026-10-26T00:00:00Z" })),
      vertices: Object.fromEntries(
        [
          entity({
            entityId: `${aliceWebId}~${ownUuid}`,
            editionId: "e1",
            properties: {},
          }),
          entity({
            entityId: `${orgWebId}~${orgUuid}`,
            editionId: "e2",
            properties: {},
          }),
          entity({
            entityId: `${hashWebId}~${namedUuid}`,
            editionId: "e3",
            properties: {},
          }),
          entity({
            entityId: `${strangerWebId}~${reachedUuid}`,
            editionId: "e4",
            properties: {},
          }),
          entity({
            entityId: `${strangerWebId}~${linkUuid}`,
            editionId: "e5",
            properties: {},
            linkData: {
              leftEntityId: `${aliceWebId}~${ownUuid}`,
              rightEntityId: `${strangerWebId}~${reachedUuid}`,
            },
          }),
        ].map((vertex) => [
          vertex.inner.metadata.recordId.entityId,
          { "2026-10-26T00:00:00Z": vertex },
        ]),
      ),
      edges: {},
      temporalAxes: {},
    },
  },
} as unknown as QueryEntitySubgraphQuery;

const externality = async (input: unknown, signedIn = true) =>
  (
    (await run(() => Promise.resolve(acrossWebs), input, {
      signedIn,
    })) as HashEntityReadResult
  ).entities.map(({ entityId, matched, external }) => ({
    entityId,
    matched,
    external,
  }));

test("every entity outside the user's own and org webs is marked external, whether named, matched in a named web, or reached by links", async () => {
  const marked = [
    {
      entityId: `${aliceWebId}~${ownUuid}`,
      matched: true,
      external: undefined,
    },
    { entityId: `${orgWebId}~${orgUuid}`, matched: true, external: undefined },
    { entityId: `${hashWebId}~${namedUuid}`, matched: true, external: true },
    {
      entityId: `${strangerWebId}~${linkUuid}`,
      matched: false,
      external: true,
    },
    {
      entityId: `${strangerWebId}~${reachedUuid}`,
      matched: false,
      external: true,
    },
  ];
  expect(
    await externality({
      entityIds: [`${aliceWebId}~${ownUuid}`, `${hashWebId}~${namedUuid}`],
    }),
  ).toEqual(marked);
  expect(
    await externality({ webIds: [aliceWebId, orgWebId, hashWebId] }),
  ).toEqual(marked);

  const output = await run(() => Promise.resolve(acrossWebs), {});
  expect(output).not.toHaveProperty(["entities", 0, "external"]);
  expect(output).toHaveProperty(["entities", 2, "external"], true);
});

test("with no user signed in, every entity read by id is external, since none is known to be the user's", async () => {
  expect(
    (
      await externality({ entityIds: [`${aliceWebId}~${ownUuid}`] }, false)
    ).every(({ external }) => external === true),
  ).toBe(true);
});

test("a link's endpoint that wasn't returned is marked external when its id names a web outside the user's own and org webs", async () => {
  const linkTo = (rightEntityId: string, linkId: string) =>
    entity({
      entityId: linkId,
      editionId: `edition-${linkId}`,
      properties: {},
      linkData: { leftEntityId: `${aliceWebId}~${ownUuid}`, rightEntityId },
    });
  const strangerEndpoint = `${strangerWebId}~${reachedUuid}`;
  const ownEndpoint = `${orgWebId}~${orgUuid}`;
  const returnedEndpoint = `${hashWebId}~${namedUuid}`;
  const links = [
    linkTo(strangerEndpoint, `${aliceWebId}~${linkUuid}`),
    linkTo(ownEndpoint, `${aliceWebId}~${sharedLinkUuid}`),
    linkTo(returnedEndpoint, `${aliceWebId}~${linkToLinkUuid}`),
  ];
  const linksResponse = {
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      subgraph: {
        roots: [
          {
            baseId: `${aliceWebId}~${ownUuid}`,
            revisionId: "2026-10-26T00:00:00Z",
          },
        ],
        vertices: Object.fromEntries(
          [
            entity({
              entityId: `${aliceWebId}~${ownUuid}`,
              editionId: "e1",
              properties: {},
            }),
            entity({
              entityId: returnedEndpoint,
              editionId: "e3",
              properties: {},
            }),
            ...links,
          ].map((vertex) => [
            vertex.inner.metadata.recordId.entityId,
            { "2026-10-26T00:00:00Z": vertex },
          ]),
        ),
        edges: {},
        temporalAxes: {},
      },
    },
  } as unknown as QueryEntitySubgraphQuery;

  const output = (await run(() => Promise.resolve(linksResponse), {
    entityIds: [`${aliceWebId}~${ownUuid}`],
  })) as HashEntityReadResult;
  const linkDataTo = (rightEntityId: string) =>
    output.entities.find(
      ({ linkData }) => linkData?.rightEntityId === rightEntityId,
    )?.linkData;

  expect(linkDataTo(strangerEndpoint)).toEqual({
    leftEntityId: `${aliceWebId}~${ownUuid}`,
    rightEntityId: strangerEndpoint,
    rightEntityExternal: true,
  });
  // Unread but in the user's org web, and read though external: unmarked.
  expect(linkDataTo(ownEndpoint)).toEqual({
    leftEntityId: `${aliceWebId}~${ownUuid}`,
    rightEntityId: ownEndpoint,
  });
  expect(linkDataTo(returnedEndpoint)).toEqual({
    leftEntityId: `${aliceWebId}~${ownUuid}`,
    rightEntityId: returnedEndpoint,
  });
});

const latestOnly = { equal: [{ path: ["version"] }, { parameter: "latest" }] };

test("a type read with no webs asks for the latest version of every visible type, resolved, with default limit", () => {
  expect(hashEntityTypeReadRequest({})).toMatchObject({
    filter: { all: [latestOnly] },
    includeEntityTypes: "resolved",
    limit: hashEntityTypeReadDefaultLimit,
  });
});

test("a type read supports titles, base URLs, mixed base/versioned URLs (single latest CTE), allVersions, limit and after cursor", () => {
  const supplierBase = "https://hash.ai/@h/types/entity-type/supplier/";
  const orderBase = "https://hash.ai/@h/types/entity-type/order/";
  const productV3 = "https://hash.ai/@h/types/entity-type/product/v/3";
  expect(
    hashEntityTypeReadRequest(
      {
        titles: ["Supplier"],
        allVersions: true,
        limit: 20,
      },
      productV3 as VersionedUrl,
    ),
  ).toMatchObject({
    filter: {
      all: [
        {
          any: [{ equal: [{ path: ["title"] }, { parameter: "Supplier" }] }],
        },
      ],
    },
    limit: 20,
    after: productV3,
  });

  // Non-HTTP titles ending in `/` remain title filters on entity reads.
  expect(
    hashEntityReadRequest({ entityTypes: ["dept:ops/"] }, readerWebs).filter,
  ).toMatchObject({
    all: expect.arrayContaining([
      {
        any: [
          { equal: [{ path: ["type", "title"] }, { parameter: "dept:ops/" }] },
        ],
      },
    ]),
  });

  expect(
    hashEntityTypeReadRequest({ entityTypeIds: [supplierBase] }).filter,
  ).toEqual({
    all: [
      latestOnly,
      {
        any: [{ equal: [{ path: ["baseUrl"] }, { parameter: supplierBase }] }],
      },
    ],
  });

  // Mixing 2+ base URLs with an exact version emits a SINGLE latestOnly branch (avoiding duplicate ontology_ids CTE).
  expect(
    hashEntityTypeReadRequest({
      entityTypeIds: [supplierBase, orderBase, productV3],
    }).filter,
  ).toEqual({
    all: [
      {
        any: [
          {
            all: [
              latestOnly,
              {
                any: [
                  {
                    equal: [{ path: ["baseUrl"] }, { parameter: supplierBase }],
                  },
                  {
                    equal: [{ path: ["baseUrl"] }, { parameter: orderBase }],
                  },
                ],
              },
            ],
          },
          { equal: [{ path: ["versionedUrl"] }, { parameter: productV3 }] },
        ],
      },
    ],
  });
});

test("a type read limited to webs matches a type in any of them", () => {
  expect(
    hashEntityTypeReadRequest({ webIds: [aliceWebId, orgWebId] }).filter,
  ).toEqual({
    all: [
      latestOnly,
      {
        any: [
          { equal: [{ path: ["webId"] }, { parameter: aliceWebId }] },
          { equal: [{ path: ["webId"] }, { parameter: orgWebId }] },
        ],
      },
    ],
  });
});

test("a type read by the entities' type ids matches exactly those versions, not the latest, in any given web", () => {
  const supplierV1 = "https://hash.ai/@h/types/entity-type/supplier/v/1";
  const productV3 = "https://hash.ai/@h/types/entity-type/product/v/3";
  expect(
    hashEntityTypeReadRequest({
      entityTypeIds: [supplierV1, productV3],
      webIds: [hWebId],
    }),
  ).toMatchObject({
    filter: {
      all: [
        {
          any: [
            { equal: [{ path: ["versionedUrl"] }, { parameter: supplierV1 }] },
            { equal: [{ path: ["versionedUrl"] }, { parameter: productV3 }] },
          ],
        },
        { any: [{ equal: [{ path: ["webId"] }, { parameter: hWebId }] }] },
      ],
    },
    includeEntityTypes: "resolved",
  });
  expect(
    JSON.stringify(
      hashEntityTypeReadRequest({ entityTypeIds: [supplierV1] }).filter,
    ),
  ).not.toContain("latest");
});

const typeUrl = (name: string) =>
  `https://hash.ai/@alice/types/entity-type/${name}/v/1`;
const propertyUrl = (name: string) =>
  `https://hash.ai/@alice/types/property-type/${name}/`;
/** Alice's supplier type, which inherits a name and links to products. */
const typesResponse = {
  queryEntityTypes: {
    entityTypes: [
      {
        schema: {
          $id: typeUrl("supplier"),
          title: "Supplier",
          description: "Someone who supplies parts.",
          properties: {
            [propertyUrl("rating")]: { $ref: `${propertyUrl("rating")}v/1` },
          },
          links: {},
        },
        metadata: { webId: aliceWebId },
      },
    ],
    closedEntityTypes: [
      {
        $id: typeUrl("supplier"),
        title: "Supplier",
        description: "Someone who supplies parts.",
        properties: {
          [propertyUrl("name")]: { $ref: `${propertyUrl("name")}v/1` },
          [propertyUrl("rating")]: {
            type: "array",
            items: { $ref: `${propertyUrl("rating")}v/1` },
          },
        },
        links: {
          [typeUrl("supplies")]: {
            type: "array",
            items: { oneOf: [{ $ref: typeUrl("product") }] },
          },
          [typeUrl("knows")]: { type: "array", items: {} },
        },
        allOf: [{ $id: typeUrl("supplier"), depth: 0 }],
      },
    ],
    definitions: {
      dataTypes: {},
      propertyTypes: {
        [`${propertyUrl("name")}v/1`]: {
          title: "Name",
          description: "Supplier display name.",
        },
        [`${propertyUrl("rating")}v/1`]: { title: "Rating" },
      },
      entityTypes: { [typeUrl("supplies")]: { title: "Supplies" } },
    },
  },
} as unknown as QueryEntityTypesQuery;

test("the type read runs the request it built and returns each type closed, with titled/described properties and links", async () => {
  const query = vi.fn<QueryEntityTypes>(() => Promise.resolve(typesResponse));
  const input = { webIds: [aliceWebId] };

  const output = await runTool(createHashEntityTypeReadTool(query), input);

  expect(query).toHaveBeenCalledWith(
    hashEntityTypeReadRequest(input),
    expect.any(AbortSignal),
  );
  expect(output).toEqual({
    entityTypes: [
      {
        entityTypeId: typeUrl("supplier"),
        title: "Supplier",
        description: "Someone who supplies parts.",
        properties: [
          {
            baseUrl: propertyUrl("name"),
            title: "Name",
            description: "Supplier display name.",
          },
          { baseUrl: propertyUrl("rating"), title: "Rating" },
        ],
        links: [
          { linkEntityTypeId: typeUrl("knows") },
          {
            linkEntityTypeId: typeUrl("supplies"),
            title: "Supplies",
            destinationEntityTypeIds: [typeUrl("product")],
          },
        ],
      },
    ],
  });
});

test("identical type reads give identical results whatever order the graph delivers a type's properties and links in: each listed by its key, a link's destinations in their schema's order", async () => {
  const [closed] = typesResponse.queryEntityTypes.closedEntityTypes ?? [];
  const deliveredWith = (reversed: boolean) => {
    const order = <Entry>(entries: Entry[]) =>
      reversed ? [...entries].reverse() : entries;
    return {
      queryEntityTypes: {
        ...typesResponse.queryEntityTypes,
        closedEntityTypes: [
          {
            ...closed,
            properties: inKeyOrder(
              order(Object.entries(closed?.properties ?? {})),
            ),
            links: inKeyOrder(
              order([
                ...Object.entries(closed?.links ?? {}),
                [
                  typeUrl("buys-from"),
                  {
                    type: "array",
                    items: {
                      oneOf: [
                        { $ref: typeUrl("warehouse") },
                        { $ref: typeUrl("depot") },
                      ],
                    },
                  },
                ],
              ]),
            ),
          },
        ],
      },
    } as unknown as QueryEntityTypesQuery;
  };
  const read = (reversed: boolean) =>
    runTool(
      createHashEntityTypeReadTool(() =>
        Promise.resolve(deliveredWith(reversed)),
      ),
      {},
    );

  const first = await read(false);
  expectIdentical(first, await read(true));
  const [type] = (first as HashEntityTypeReadResult).entityTypes;
  expect(type?.properties.map(({ baseUrl }) => baseUrl)).toEqual([
    propertyUrl("name"),
    propertyUrl("rating"),
  ]);
  expect(type?.links).toEqual([
    {
      linkEntityTypeId: typeUrl("buys-from"),
      destinationEntityTypeIds: [typeUrl("warehouse"), typeUrl("depot")],
    },
    { linkEntityTypeId: typeUrl("knows") },
    {
      linkEntityTypeId: typeUrl("supplies"),
      title: "Supplies",
      destinationEntityTypeIds: [typeUrl("product")],
    },
  ]);
});

test("latest-version type reads report hasMore without a broken cursor, allVersions returns cursor, and draft/invalid cursors settle with an error without querying", async () => {
  const withCursor = {
    queryEntityTypes: {
      ...typesResponse.queryEntityTypes,
      cursor: typeUrl("supplier"),
    },
  } as unknown as QueryEntityTypesQuery;

  // Latest-only reads report hasMore: true and NEVER emit a broken cursor (H-1442).
  const latestResult = await runTool(
    createHashEntityTypeReadTool(() => Promise.resolve(withCursor)),
    {},
  );
  expect(latestResult).toMatchObject({ hasMore: true });
  expect(latestResult).not.toHaveProperty("cursor");

  // allVersions: true gives an opaque token for the next page, never the
  // graph's cursor.
  const paged = (await runTool(
    createHashEntityTypeReadTool(() => Promise.resolve(withCursor)),
    { allVersions: true },
  )) as HashEntityTypeReadResult;
  expect(paged.cursor).toMatch(/^c_/u);
  expect(paged.cursor).not.toContain(typeUrl("supplier"));

  await expect(
    runTool(
      createHashEntityTypeReadTool(() => Promise.resolve(typesResponse)),
      { allVersions: true },
    ),
  ).resolves.not.toHaveProperty("cursor");

  // A cursor this tool didn't issue, the graph's own cursor included, settles
  // with an error without querying.
  const query = vi.fn<QueryEntityTypes>(() => Promise.resolve(typesResponse));
  for (const badCursor of [
    "not-a-url",
    typeUrl("supplier"),
    "https://hash.ai/@alice/types/entity-type/supplier/v/2-draft.lane.1",
    `c_${crypto.randomUUID()}`,
  ]) {
    await expect(
      runTool(createHashEntityTypeReadTool(query), {
        allVersions: true,
        cursor: badCursor,
      }),
    ).resolves.toEqual(malformedCursor);
  }
  expect(query).not.toHaveBeenCalled();
});

const typesPageEndingAt = (cursor: string) =>
  ({
    queryEntityTypes: { ...typesResponse.queryEntityTypes, cursor },
  }) as unknown as QueryEntityTypesQuery;

test("a type-read cursor passes the graph's cursor it stands for to the next page's request", async () => {
  const query = vi
    .fn<QueryEntityTypes>()
    .mockResolvedValueOnce(typesPageEndingAt(typeUrl("supplier")))
    .mockResolvedValueOnce(typesResponse);
  const tool = createHashEntityTypeReadTool(query);
  const input = { allVersions: true, limit: 1 };
  const page1 = (await runTool(tool, input)) as HashEntityTypeReadResult;
  const page2 = await runTool(tool, { ...input, cursor: page1.cursor });
  expect(page2).not.toHaveProperty("error");
  expect(query).toHaveBeenLastCalledWith(
    hashEntityTypeReadRequest(input, typeUrl("supplier") as VersionedUrl),
    expect.any(AbortSignal),
  );
});

const typeCursorFromAnotherRead = {
  error:
    "The cursor belongs to a different read: its filters changed. Only limit and maxTokens may change between pages. Repeat the read without a cursor to start from the first page.",
};

/** A second value for each type-read field that picks which types match, to change between pages. */
const changedTypeReadMatchFields: Record<
  Exclude<
    keyof HashEntityTypeReadInput,
    (typeof hashEntityTypeReadPageFields)[number] | "cursor"
  >,
  unknown
> = {
  entityTypeIds: [typeUrl("customer")],
  titles: ["Supplier"],
  webIds: [aliceWebId],
  allVersions: false,
};

const changedTypeReadPageFields: Record<
  (typeof hashEntityTypeReadPageFields)[number],
  unknown
> = { limit: 10, maxTokens: 5_000 };

const typeReadFields = Object.keys(
  hashEntityTypeReadInputSchema.pipe[0].entries,
);

test("every type-read input field outside the page-shaping set is covered by the cursor's read check", () => {
  expect(
    new Set([
      ...Object.keys(changedTypeReadMatchFields),
      ...hashEntityTypeReadPageFields,
      "cursor",
    ]),
  ).toEqual(new Set(typeReadFields));
});

test.each(
  typeReadFields.filter(
    (field) =>
      field !== "cursor" &&
      !(hashEntityTypeReadPageFields as readonly string[]).includes(field),
  ),
)(
  "a type-read cursor carried to a read with %s changed is refused without querying",
  async (field) => {
    const query = vi
      .fn<QueryEntityTypes>()
      .mockResolvedValueOnce(typesPageEndingAt(typeUrl("supplier")));
    const tool = createHashEntityTypeReadTool(query);
    // Exact versioned ids page without allVersions, so it can change too.
    const page1Input = {
      entityTypeIds: [typeUrl("supplier")],
      allVersions: true,
    };
    const page1 = (await runTool(tool, page1Input)) as HashEntityTypeReadResult;
    query.mockClear();
    await expect(
      runTool(tool, {
        ...page1Input,
        [field]:
          changedTypeReadMatchFields[
            field as keyof typeof changedTypeReadMatchFields
          ],
        cursor: page1.cursor,
      }),
    ).resolves.toEqual(typeCursorFromAnotherRead);
    expect(query).not.toHaveBeenCalled();
  },
);

test.each([...hashEntityTypeReadPageFields])(
  "a type-read cursor carried to the same read with %s changed, or restated, keeps paging",
  async (field) => {
    const query = vi.fn<QueryEntityTypes>(() =>
      Promise.resolve(typesPageEndingAt(typeUrl("supplier"))),
    );
    const tool = createHashEntityTypeReadTool(query);
    const page1 = (await runTool(tool, {
      titles: ["Supplier", "Customer"],
      allVersions: true,
    })) as HashEntityTypeReadResult;
    await expect(
      runTool(tool, {
        titles: ["Customer", "Supplier", "Customer"],
        allVersions: true,
        [field]: changedTypeReadPageFields[field],
        cursor: page1.cursor,
      }),
    ).resolves.not.toHaveProperty("error");
  },
);

test("a failed type query settles the read with its message", async () => {
  const tool = createHashEntityTypeReadTool(() =>
    Promise.reject(new Error("Response not successful: GraphQL error")),
  );
  await expect(runTool(tool, {})).resolves.toEqual({
    error: "Response not successful: GraphQL error",
  });
});

test("a type read input the agent's contract doesn't allow is refused before any query", async () => {
  const query = vi.fn<QueryEntityTypes>(() => Promise.resolve(typesResponse));
  await expect(
    runTool(createHashEntityTypeReadTool(query), { webIds: aliceWebId }),
  ).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
});

const alice: HashWebReadUser = {
  accountId: aliceWebId as HashWebReadUser["accountId"],
  shortname: "alice",
  displayName: "Alice",
  memberOf: [
    {
      org: {
        webId: orgWebId as HashWebReadUser["memberOf"][number]["org"]["webId"],
        shortname: "acme",
        name: "Acme",
      },
    },
  ],
};

test("the web read lists the signed-in user's own web, then their orgs', from the user the page holds", async () => {
  let user: HashWebReadUser | undefined = alice;
  const tool = createHashWebReadTool(() => user);

  await expect(runTool(tool, {})).resolves.toEqual({
    webs: [
      { webId: aliceWebId, kind: "user", shortname: "alice", name: "Alice" },
      {
        webId: orgWebId,
        kind: "organization",
        shortname: "acme",
        name: "Acme",
      },
    ],
  });

  user = { accountId: alice.accountId, memberOf: [] };
  await expect(runTool(tool, {})).resolves.toEqual({
    webs: [{ webId: aliceWebId, kind: "user" }],
  });

  user = undefined;
  await expect(runTool(tool, {})).resolves.toEqual({
    error: "No user is signed in to HASH.",
  });
});

const countUser: HashWebReadUser = {
  accountId: aliceWebId as HashWebReadUser["accountId"],
  shortname: "alice",
  displayName: "Alice",
  memberOf: [
    {
      org: {
        webId: acmeWebId as HashWebReadUser["memberOf"][number]["org"]["webId"],
        shortname: "acme",
        name: "Acme",
      },
    },
  ],
};
const webIs = (webId: string) => ({
  equal: [{ path: ["webId"] }, { parameter: webId }],
});
const salesOrderTypeId =
  "https://hash.ai/@acme/types/entity-type/sales-order/v/1";
const customerTypeId = "https://hash.ai/@acme/types/entity-type/customer/v/2";
const countFlags = {
  includeDrafts: false,
  includeCount: true,
  includeTypeIds: true,
  includeTypeTitles: true,
  includeWebIds: true,
};

test("a read naming no webs covers the user's own web and each org web; one naming webs covers exactly those", () => {
  expect(hashReadWebScope(undefined, countUser)).toEqual({
    scope: "default",
    webIds: [aliceWebId, acmeWebId],
  });
  expect(hashReadWebScope([hashWebId, hashWebId], countUser)).toEqual({
    scope: "named",
    webIds: [hashWebId],
  });
  expect(hashReadWebScope([hashWebId], undefined)).toEqual({
    scope: "named",
    webIds: [hashWebId],
  });
  expect(hashReadWebScope(undefined, undefined)).toEqual({
    error: "No user is signed in to HASH.",
  });
});

test("a count asks for the total, by type with titles and by web, of the entity read's unarchived, non-draft matches in the webs given", () => {
  expect(
    hashEntityCountRequest({ entityTypes: ["Sales Order", customerTypeId] }, [
      aliceWebId,
      acmeWebId,
    ]),
  ).toEqual({
    filter: {
      all: [
        {
          any: [
            {
              equal: [
                { path: ["type", "title"] },
                { parameter: "Sales Order" },
              ],
            },
            {
              equal: [
                { path: ["type", "versionedUrl"] },
                { parameter: customerTypeId },
              ],
            },
          ],
        },
        { any: [webIs(aliceWebId), webIs(acmeWebId)] },
        ...notArchived,
      ],
    },
    temporalAxes: hashEntityReadRequest({}, readerWebs).temporalAxes,
    ...countFlags,
  });
  // The same type, property value and web filters the entity read builds.
  const typed = {
    entityTypes: ["Sales Order"],
    propertyEquals: [{ property: orderNumberUrl, value: "1000000283" }],
    webIds: [aliceWebId],
  };
  expect(hashEntityCountRequest(typed, typed.webIds).filter).toEqual(
    hashEntityReadRequest(typed, typed.webIds).filter,
  );
});

test("a count by property values adds one equal condition per value on its base URL", () => {
  expect(
    hashEntityCountRequest(
      {
        entityTypes: ["Sales Order"],
        propertyEquals: [
          { property: `${orderNumberUrl}v/1`, value: "1000000283" },
        ],
      },
      [aliceWebId],
    ).filter,
  ).toEqual({
    all: [
      {
        any: [
          {
            equal: [{ path: ["type", "title"] }, { parameter: "Sales Order" }],
          },
        ],
      },
      orderNumberIs("1000000283"),
      { any: [webIs(aliceWebId)] },
      ...notArchived,
    ],
  });
});

test("a count never runs with an empty web scope and forwards includeDrafts and includeArchived", () => {
  expect(() => hashEntityCountRequest({}, [])).toThrow(/can't be empty/u);
  expect(
    hashEntityCountRequest({ includeDrafts: true, includeArchived: true }, [
      aliceWebId,
    ]),
  ).toMatchObject({
    filter: { all: [{ any: [webIs(aliceWebId)] }] },
    includeDrafts: true,
  });
});

const summary = (
  summarizeEntities: SummarizeEntitiesQuery["summarizeEntities"],
): SummarizeEntitiesQuery => ({ summarizeEntities });

const count = (
  summarizeEntities: SummarizeEntities,
  input: unknown,
  {
    signedIn = true,
    query = vi.fn<QueryEntitySubgraph>(),
  }: { signedIn?: boolean; query?: QueryEntitySubgraph } = {},
) =>
  runTool(
    createHashEntityCountTool(
      summarizeEntities,
      () => (signedIn ? countUser : undefined),
      query,
    ),
    input,
  );

test("a count naming no webs is limited to the user's own and org webs, and returns each type by count with its title and each web named", async () => {
  const summarize = vi.fn<SummarizeEntities>(() =>
    Promise.resolve(
      summary({
        count: 1500,
        typeIds: { [customerTypeId]: 100, [salesOrderTypeId]: 1400 },
        typeTitles: { [salesOrderTypeId]: "Sales Order" },
        webIds: {
          [aliceWebId as HashWebReadUser["accountId"]]: 1500,
        },
      }),
    ),
  );
  await expect(count(summarize, {})).resolves.toEqual({
    count: 1500,
    webScope: "default",
    entityTypes: [
      { entityTypeId: salesOrderTypeId, title: "Sales Order", count: 1400 },
      { entityTypeId: customerTypeId, count: 100 },
    ],
    webs: [
      {
        webId: aliceWebId,
        kind: "user",
        shortname: "alice",
        name: "Alice",
        count: 1500,
      },
      {
        webId: acmeWebId,
        kind: "organization",
        shortname: "acme",
        name: "Acme",
        count: 0,
      },
    ],
  });
  expect(summarize).toHaveBeenCalledTimes(1);
  expect(summarize).toHaveBeenCalledWith(
    {
      filter: {
        all: [{ any: [webIs(aliceWebId), webIs(acmeWebId)] }, ...notArchived],
      },
      temporalAxes: hashEntityReadRequest({}, readerWebs).temporalAxes,
      ...countFlags,
    },
    expect.any(AbortSignal),
  );
});

test("a count naming webs counts in exactly those, naming those the user's own or org webs and others by id", async () => {
  const summarize = vi.fn<SummarizeEntities>(() =>
    Promise.resolve(summary({ count: 0, typeIds: {}, webIds: {} })),
  );
  await expect(
    count(summarize, { webIds: [acmeWebId, hashWebId] }),
  ).resolves.toEqual({
    count: 0,
    webScope: "named",
    entityTypes: [],
    webs: [
      {
        webId: acmeWebId,
        kind: "organization",
        shortname: "acme",
        name: "Acme",
        count: 0,
      },
      { webId: hashWebId, count: 0 },
    ],
  });
  expect(summarize).toHaveBeenCalledWith(
    expect.objectContaining({
      filter: {
        all: [{ any: [webIs(acmeWebId), webIs(hashWebId)] }, ...notArchived],
      },
    }),
    expect.any(AbortSignal),
  );
});

test("a count naming the user's own web in upper case counts it as their own web, by the id the graph keys it under", async () => {
  const carol: HashWebReadUser = {
    accountId: carolWebId as HashWebReadUser["accountId"],
    shortname: "carol",
    displayName: "Carol",
    memberOf: [],
  };
  const summarize = vi.fn<SummarizeEntities>(() =>
    Promise.resolve(
      summary({
        count: 3,
        typeIds: {},
        webIds: { [carolWebId as HashWebReadUser["accountId"]]: 3 },
      }),
    ),
  );
  await expect(
    runTool(
      createHashEntityCountTool(summarize, () => carol, vi.fn()),
      { webIds: [carolWebId.toUpperCase()] },
    ),
  ).resolves.toEqual({
    count: 3,
    webScope: "named",
    entityTypes: [],
    webs: [
      {
        webId: carolWebId,
        kind: "user",
        shortname: "carol",
        name: "Carol",
        count: 3,
      },
    ],
  });
  expect(summarize).toHaveBeenCalledWith(
    expect.objectContaining({
      filter: { all: [{ any: [webIs(carolWebId)] }, ...notArchived] },
    }),
    expect.any(AbortSignal),
  );
});

test("a count settles { error } when its query fails, when the graph returns no count, or when it has no web to count in", async () => {
  await expect(
    count(
      () => Promise.reject(new Error("Response not successful: GraphQL error")),
      {},
    ),
  ).resolves.toEqual({ error: "Response not successful: GraphQL error" });
  await expect(
    count(() => Promise.resolve(summary({ typeIds: {} })), {}),
  ).resolves.toEqual({
    error: "HASH's graph returned a summary without a count.",
  });
  const summarize = vi.fn<SummarizeEntities>();
  await expect(count(summarize, {}, { signedIn: false })).resolves.toEqual({
    error: "No user is signed in to HASH.",
  });
  expect(summarize).not.toHaveBeenCalled();
});

test("a count the agent's contract doesn't allow is refused before any query", async () => {
  const summarize = vi.fn<SummarizeEntities>();
  await expect(
    count(summarize, {
      entityTypes: [
        "https://hash.ai/@acme/types/entity-type/sales-order/v/2-draft.lane.1",
      ],
    }),
  ).rejects.toThrow(/base URL ending in \/.*published versioned URL/u);
  await expect(count(summarize, { traversalDepth: 0 })).rejects.toThrow();
  expect(summarize).not.toHaveBeenCalled();
});

/** A graph entity as a count by links reads it: named where it has a name. */
const joinVertex = (
  entityId: string,
  name?: string,
  linkData?: { leftEntityId: string; rightEntityId: string },
) => ({
  [entityId]: {
    "2026-10-26T00:00:00Z": entity({
      entityId,
      editionId: `${entityId}-edition`,
      properties: name === undefined ? {} : { [nameUrl]: name },
      ...(linkData === undefined ? {} : { linkData }),
    }),
  },
});

/** One page of the given entities, with the graph's cursor and resolved temporalAxes when more follow. */
const joinPage = (
  vertices: Record<string, unknown>[],
  cursor?: EntityQueryCursor,
) =>
  ({
    queryEntitySubgraph: {
      ...response.queryEntitySubgraph,
      definitions: { dataTypes: {}, entityTypes: {}, propertyTypes: {} },
      subgraph: {
        roots: vertices.flatMap(Object.keys).map((baseId) => ({
          baseId,
          revisionId: "2026-10-26T00:00:00Z",
        })),
        vertices: Object.assign({}, ...vertices),
        edges: {},
        temporalAxes: {
          initial: hashEntityReadRequest({}, readerWebs).temporalAxes,
          resolved: resolvedTemporalAxes,
        },
      },
      ...(cursor === undefined ? {} : { cursor }),
    },
  }) as unknown as QueryEntitySubgraphQuery;

/**
 * Sales orders in acme-web: o1 with nothing delivered, o2 partly and o3
 * fully; o1 and o2 for customer c1, o2 also for c2, in a partner's web.
 */
const joinData: Record<string, Record<string, unknown>[]> = {
  "Sales Order": [
    joinVertex(`${acmeWebId}~o1`, "SO-1"),
    joinVertex(`${acmeWebId}~o2`, "SO-2"),
    joinVertex(`${acmeWebId}~o3`, "SO-3"),
  ],
  "Has Line Item": [
    ["o1", "i1"],
    ["o2", "i2"],
    ["o2", "i3"],
    ["o3", "i4"],
  ].map(([order, item]) =>
    joinVertex(`${acmeWebId}~l-${item}`, undefined, {
      leftEntityId: `${acmeWebId}~${order}`,
      rightEntityId: `${acmeWebId}~${item}`,
    }),
  ),
  Fulfills: ["i2", "i4"].map((item) =>
    joinVertex(`${acmeWebId}~f-${item}`, undefined, {
      leftEntityId: `${acmeWebId}~d-${item}`,
      rightEntityId: `${acmeWebId}~${item}`,
    }),
  ),
  "Has Customer": [
    ["o1", "c1"],
    ["o2", "c1"],
    ["o2", "c2"],
  ].map(([order, customer]) =>
    joinVertex(`${acmeWebId}~h-${order}-${customer}`, undefined, {
      leftEntityId: `${acmeWebId}~${order}`,
      rightEntityId: `${customer === "c2" ? partnerWebId : acmeWebId}~${customer}`,
    }),
  ),
  ids: [
    joinVertex(`${acmeWebId}~c1`, "Acme"),
    joinVertex(`${partnerWebId}~c2`, "Globex"),
    joinVertex(`${acmeWebId}~o1`, "SO-1"),
    joinVertex(`${acmeWebId}~o2`, "SO-2"),
    joinVertex(`${acmeWebId}~o3`, "SO-3"),
  ],
};

/**
 * The graph over `joinData`: matches direct `["type","title"]` (distinct from
 * step-0 `["leftEntity","type","title"]` endpoint anchors), else falls back to
 * `"ids"` for id reads or `"Sales Order"` for untyped reads.
 */
const joinQuery = (fails?: { title: string; page: number }) => {
  const pages = new Map<string, number>();
  return vi.fn<QueryEntitySubgraph>((request) => {
    if (request.limit === 0) {
      return Promise.resolve(joinPage([]));
    }
    const filter = JSON.stringify(request.filter);
    const title = filter.includes('"uuid"')
      ? "ids"
      : (Object.keys(joinData).find((key) =>
          filter.includes(
            `{"equal":[{"path":["type","title"]},{"parameter":"${key}"}]}`,
          ),
        ) ?? "Sales Order");
    const page = (pages.get(title) ?? 0) + 1;
    pages.set(title, page);
    if (fails?.title === title && fails.page === page) {
      return Promise.reject(new Error("HASH didn't respond in time."));
    }
    const start = Number(
      (request.cursor as unknown as [string] | undefined)?.[0] ?? 0,
    );
    // A read by id names each entity's uuid.
    const records = joinData[title]!.filter(
      (vertex) =>
        title !== "ids" ||
        filter.includes(`"${Object.keys(vertex)[0]!.split("~")[1]}"`),
    );
    const end = start + 2;
    return Promise.resolve(
      joinPage(
        records.slice(start, end),
        end < records.length ? [String(end)] : undefined,
      ),
    );
  });
};

const joinSizes = vi.fn<SummarizeEntities>((request) => {
  const filter = JSON.stringify(request.filter);
  const title =
    Object.keys(joinData).find((key) =>
      filter.includes(
        `{"equal":[{"path":["type","title"]},{"parameter":"${key}"}]}`,
      ),
    ) ?? "Sales Order";
  return Promise.resolve(summary({ count: joinData[title]!.length }));
});

test("a count by links lists as examples the first counted entities in page order, whatever order the graph delivers vertices in", async () => {
  const orders = ["o3", "o1", "o2"].map((id) =>
    joinVertex(`${acmeWebId}~${id}`, `SO-${id.slice(1)}`),
  );
  const countWithVertexOrder = async (vertexOrder: readonly string[]) => {
    const query = vi.fn<QueryEntitySubgraph>((request) => {
      const filter = JSON.stringify(request.filter);
      const records =
        request.limit === 0 || filter.includes('"Has Line Item"')
          ? []
          : orders.filter(
              (vertex) =>
                !filter.includes('"uuid"') ||
                filter.includes(`"${Object.keys(vertex)[0]!.split("~")[1]}"`),
            );
      const page = joinPage(records);
      const { subgraph } = page.queryEntitySubgraph;
      const vertices = subgraph.vertices as Record<string, unknown>;
      return Promise.resolve({
        queryEntitySubgraph: {
          ...page.queryEntitySubgraph,
          subgraph: {
            ...subgraph,
            vertices: Object.fromEntries(
              vertexOrder.flatMap((id) => {
                const entityId = `${acmeWebId}~${id}`;
                return entityId in vertices
                  ? [[entityId, vertices[entityId]]]
                  : [];
              }),
            ),
          },
        },
      } as unknown as QueryEntitySubgraphQuery);
    });
    return count(
      joinSizes,
      {
        entityTypes: ["Sales Order"],
        where: {
          path: [{ linkType: "Has Line Item", direction: "outgoing" }],
          exists: false,
        },
        maxExamples: 2,
      },
      { query },
    );
  };

  const first = await countWithVertexOrder(["o1", "o2", "o3"]);
  expect(await countWithVertexOrder(["o2", "o3", "o1"])).toEqual(first);
  expect(first).toMatchObject({
    count: 3,
    examples: [
      { entityId: `${acmeWebId}~o3`, label: "SO-3" },
      { entityId: `${acmeWebId}~o1`, label: "SO-1" },
    ],
  });
});

const openOrder = [{ property: orderNumberUrl, value: "1000000283" }];
const undeliveredByCustomer = {
  entityTypes: ["Sales Order"],
  propertyEquals: openOrder,
  where: {
    path: [
      { linkType: "Has Line Item", direction: "outgoing" },
      { linkType: "Fulfills", direction: "incoming" },
    ],
    exists: false,
  },
  groupBy: { linkType: "Has Customer", direction: "outgoing" },
} satisfies HashEntityCountInput;

test("a count by links charges the request that pins its snapshot, even when the counted size is zero", async () => {
  const summarize = vi.fn<SummarizeEntities>(() =>
    Promise.resolve(summary({ count: 0 })),
  );
  const query = joinQuery();
  const result = await count(summarize, undeliveredByCustomer, { query });
  expect(query).toHaveBeenCalledTimes(1);
  expect(summarize).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({ outcome: "counted", count: 0, requests: 2 });
});

test("a count by links makes at most its graph-request limit, the snapshot probe included", async () => {
  const summarize = vi.fn<SummarizeEntities>(() =>
    Promise.resolve(summary({ count: 1 })),
  );
  // Every page gives a cursor until the reads are past the limit.
  let pages = 0;
  const query = vi.fn<QueryEntitySubgraph>((request) => {
    if (request.limit === 0) {
      return Promise.resolve(joinPage([]));
    }
    pages += 1;
    return Promise.resolve(
      joinPage(
        [],
        pages <= hashEntityCountMaxJoinRequests ? [String(pages)] : undefined,
      ),
    );
  });
  const result = await count(summarize, undeliveredByCustomer, { query });
  expect(query.mock.calls.length + summarize.mock.calls.length).toBe(
    hashEntityCountMaxJoinRequests,
  );
  expect(result).toMatchObject({
    outcome: "incomplete",
    reason: expect.stringContaining(
      `past the ${hashEntityCountMaxJoinRequests} graph requests`,
    ),
    requests: hashEntityCountMaxJoinRequests,
  });
});

test("a count by links following more link types than it may settles incomplete before pinning a snapshot", async () => {
  const summarize = vi.fn<SummarizeEntities>();
  const query = joinQuery();
  const linkTypes = Array.from(
    { length: hashEntityCountMaxJoinLinkTypes + 1 },
    (_, index) => `Link ${index}`,
  );
  const result = await count(
    summarize,
    {
      entityTypes: ["Sales Order"],
      where: linkTypes.slice(0, 10).map((linkType) => ({
        path: [{ linkType, direction: "outgoing" }],
        exists: true,
      })),
      groupBy: {
        path: linkTypes
          .slice(10)
          .map((linkType) => ({ linkType, direction: "outgoing" })),
      },
    },
    { query },
  );
  expect(result).toMatchObject({ outcome: "incomplete", requests: 0 });
  expect(query).not.toHaveBeenCalled();
  expect(summarize).not.toHaveBeenCalled();
});

test("a count by links whose snapshot probe fails settles { error } and sizes nothing", async () => {
  const summarize = vi.fn<SummarizeEntities>();
  await expect(
    count(summarize, undeliveredByCustomer, {
      query: () => Promise.reject(new Error("Response not successful")),
    }),
  ).resolves.toEqual({ error: "Response not successful" });
  expect(summarize).not.toHaveBeenCalled();
});

test("a count by links reads every page of the counted type and of each link type in the count's webs, with no traversal or drafts, and joins them", async () => {
  const query = joinQuery();
  const sizesBefore = joinSizes.mock.calls.length;
  const output = await count(joinSizes, undeliveredByCustomer, { query });
  // 1 snapshot probe, 2 + 2 + 1 + 2 pages and 1 combined label lookup.
  expect(query).toHaveBeenCalledTimes(9);
  expect(joinSizes.mock.calls.length - sizesBefore).toBe(4);
  expect(output).toEqual({
    outcome: "counted",
    webScope: "default",
    ofType: 3,
    count: 1,
    groups: [
      {
        kind: "entity",
        entity: { entityId: `${acmeWebId}~c1`, label: "Acme" },
        count: 1,
      },
    ],
    examples: [{ entityId: `${acmeWebId}~o1`, label: "SO-1" }],
    reads: [
      { role: "counted", entityTypes: ["Sales Order"], entities: 3 },
      {
        role: "link",
        entityTypes: ["Has Line Item"],
        entities: 4,
        limitedToCountedTypes: true,
      },
      {
        role: "link",
        entityTypes: ["Fulfills"],
        entities: 2,
        limitedToCountedTypes: false,
      },
      {
        role: "link",
        entityTypes: ["Has Customer"],
        entities: 3,
        limitedToCountedTypes: true,
      },
      { role: "labelled", entityTypes: [], entities: 2 },
    ],
    requests: 13,
  });

  const scoped = { any: [webIs(aliceWebId), webIs(acmeWebId)] };
  const [snapshotProbe, ...pageCalls] = query.mock.calls;
  expect(snapshotProbe?.[0]).toMatchObject({
    filter: { all: [] },
    temporalAxes: hashEntityReadRequest({}, readerWebs).temporalAxes,
    traversalPaths: [],
    includeDrafts: false,
    includePermissions: false,
    limit: 0,
  });
  for (const [request] of pageCalls) {
    expect(request).toMatchObject({
      traversalPaths: [],
      includeDrafts: false,
      temporalAxes: resolvedTemporalAxes,
      limit: 1000,
    });
    // Bulk counted/link pages omit `includeEntityTypes`; only the post-join by-id
    // label lookup resolves entity types (in whichever web each id names).
    const byId = JSON.stringify(request.filter).includes('"uuid"');
    expect(request.includeEntityTypes).toBe(byId ? "resolved" : undefined);
    expect(request.filter).toMatchObject({
      all: byId
        ? expect.not.arrayContaining([scoped])
        : expect.arrayContaining([scoped, ...notArchived]),
    });
  }
  // propertyEquals narrows the counted entities, not the links, at the pinned snapshot,
  // and bulk pages omit `includeEntityTypes`.
  const { includeEntityTypes: _omitted, ...countedPageBase } =
    hashEntityReadRequest(
      {
        entityTypes: ["Sales Order"],
        propertyEquals: openOrder,
        traversalDepth: 0,
        limit: 1000,
      },
      [aliceWebId, acmeWebId],
    );
  expect(query).toHaveBeenCalledWith(
    {
      ...countedPageBase,
      temporalAxes: resolvedTemporalAxes,
    },
    expect.any(AbortSignal),
  );
  // Step-0 outgoing Has Line Item links are anchored to leftEntity Sales Order and reuse the pinned snapshot on every page.
  expect(query).toHaveBeenCalledWith(
    expect.objectContaining({
      filter: {
        all: [
          {
            any: [
              {
                equal: [
                  { path: ["type", "title"] },
                  { parameter: "Has Line Item" },
                ],
              },
            ],
          },
          {
            any: [
              {
                equal: [
                  { path: ["leftEntity", "type", "title"] },
                  { parameter: "Sales Order" },
                ],
              },
            ],
          },
          scoped,
          ...notArchived,
        ],
      },
      temporalAxes: resolvedTemporalAxes,
      cursor: ["2"] as unknown as EntityQueryCursor,
      traversalPaths: [],
      includeDrafts: false,
      limit: 1000,
    }),
    expect.any(AbortSignal),
  );
  // Join sizing sends count-only summarizeEntities at the pinned snapshot (no type/web histograms), with step-0 anchoring on Has Line Item and none on step-1 Fulfills.
  expect(joinSizes).toHaveBeenCalledWith(
    {
      filter: hashEntityCountRequest(
        { entityTypes: ["Sales Order"], propertyEquals: openOrder },
        [aliceWebId, acmeWebId],
      ).filter,
      temporalAxes: resolvedTemporalAxes,
      includeDrafts: false,
      includeCount: true,
    },
    expect.any(AbortSignal),
  );
  expect(joinSizes).toHaveBeenCalledWith(
    {
      filter: hashEntityCountRequest({ entityTypes: ["Fulfills"] }, [
        aliceWebId,
        acmeWebId,
      ]).filter,
      temporalAxes: resolvedTemporalAxes,
      includeDrafts: false,
      includeCount: true,
    },
    expect.any(AbortSignal),
  );
});

test("a count by links supports untyped joins and forwards includeDrafts and includeArchived", async () => {
  const sizes = vi.fn<SummarizeEntities>((request) =>
    joinSizes(request, new AbortController().signal),
  );
  const query = joinQuery();
  const output = await count(
    sizes,
    {
      includeDrafts: true,
      includeArchived: true,
      where: {
        path: [{ linkType: "Has Customer", direction: "outgoing" }],
        exists: true,
      },
    },
    { query },
  );
  expect(output).toMatchObject({
    outcome: "counted",
    ofType: 3,
    count: 2,
    examples: [
      { entityId: `${acmeWebId}~o1`, label: "SO-1" },
      { entityId: `${acmeWebId}~o2`, label: "SO-2" },
    ],
    reads: [
      { role: "counted", entityTypes: [], entities: 3 },
      {
        role: "link",
        entityTypes: ["Has Customer"],
        entities: 3,
        limitedToCountedTypes: false,
      },
      { role: "labelled", entityTypes: [], entities: 2 },
    ],
  });
  for (const [request] of sizes.mock.calls) {
    expect(request.includeDrafts).toBe(true);
    expect(request.includeCount).toBe(true);
    expect(request.temporalAxes).toEqual(resolvedTemporalAxes);
    expect(request).not.toHaveProperty("includeTypeIds");
    expect(JSON.stringify(request.filter)).not.toContain('"archived"');
    expect(JSON.stringify(request.filter)).not.toContain('"leftEntity"');
  }
  const [, ...pageCalls] = query.mock.calls;
  for (const [request] of pageCalls) {
    expect(request.includeDrafts).toBe(true);
    expect(request.temporalAxes).toEqual(resolvedTemporalAxes);
    expect(JSON.stringify(request.filter)).not.toContain('"archived"');
    const byId = JSON.stringify(request.filter).includes('"uuid"');
    expect(request.includeEntityTypes).toBe(byId ? "resolved" : undefined);
    // With includeDrafts: true, the by-ID label lookup uses generateEntityIdFilter
    // (no `not: { exists: draftId }` clause) so draft-only and draft-edited entities get labelled.
    if (byId) {
      expect(JSON.stringify(request.filter)).not.toContain('"draftId"');
    }
  }
});

test("a count with includeDrafts: true labels draft-only displayed entities via generateEntityIdFilter", async () => {
  const sizes = vi.fn<SummarizeEntities>(() =>
    Promise.resolve(summary({ count: 1 })),
  );
  const draftOrder = joinVertex(`${acmeWebId}~o-draft~d1`, "Draft Order 1");
  const draftCustomer = joinVertex(`${acmeWebId}~c-draft~d2`, "Draft Customer");
  const draftLink = joinVertex(`${acmeWebId}~hc-draft~d3`, undefined, {
    leftEntityId: `${acmeWebId}~o-draft`,
    rightEntityId: `${acmeWebId}~c-draft`,
  });
  const query = vi.fn<QueryEntitySubgraph>((request) => {
    if (request.limit === 0) {
      return Promise.resolve(joinPage([]));
    }
    const filter = JSON.stringify(request.filter);
    if (filter.includes('"uuid"')) {
      // Simulate graph behavior: reject if the query excluded drafts via `not exists draftId`.
      if (filter.includes('"draftId"')) {
        return Promise.resolve(joinPage([]));
      }
      return Promise.resolve(joinPage([draftCustomer, draftOrder]));
    }
    if (filter.includes('"Has Customer"')) {
      return Promise.resolve(joinPage([draftLink]));
    }
    return Promise.resolve(joinPage([draftOrder]));
  });

  const output = await count(
    sizes,
    {
      entityTypes: ["Sales Order"],
      includeDrafts: true,
      groupBy: { linkType: "Has Customer", direction: "outgoing" },
    },
    { query },
  );
  expect(output).toMatchObject({
    outcome: "counted",
    ofType: 1,
    count: 1,
    groups: [
      {
        kind: "entity",
        entity: {
          entityId: `${acmeWebId}~c-draft~d2`,
          label: "Draft Customer",
        },
        count: 1,
      },
    ],
    examples: [{ entityId: `${acmeWebId}~o-draft~d1`, label: "Draft Order 1" }],
  });
  expect(query).toHaveBeenCalledWith(
    {
      ...hashEntityReadRequest(
        {
          entityIds: [`${acmeWebId}~c-draft`, `${acmeWebId}~o-draft`],
          includeDrafts: true,
          traversalDepth: 0,
          limit: 1000,
        },
        undefined,
      ),
      temporalAxes: resolvedTemporalAxes,
    },
    expect.any(AbortSignal),
  );
});

test("a count grouped by links reads the grouped entities by id in any web, so one in another web is labelled and marked external", async () => {
  const query = joinQuery();
  const output = await count(
    joinSizes,
    {
      entityTypes: ["Sales Order"],
      groupBy: { linkType: "Has Customer", direction: "outgoing" },
    },
    { query },
  );
  expect(output).toMatchObject({
    outcome: "counted",
    webScope: "default",
    groups: [
      {
        kind: "entity",
        entity: { entityId: `${acmeWebId}~c1`, label: "Acme" },
        count: 2,
      },
      {
        kind: "entity",
        entity: {
          entityId: `${partnerWebId}~c2`,
          label: "Globex",
          external: true,
        },
        count: 1,
      },
      { kind: "none", count: 1 },
    ],
    examples: [
      { entityId: `${acmeWebId}~o1`, label: "SO-1" },
      { entityId: `${acmeWebId}~o2`, label: "SO-2" },
      { entityId: `${acmeWebId}~o3`, label: "SO-3" },
    ],
  });
  expect(query).toHaveBeenCalledWith(
    {
      ...hashEntityReadRequest(
        {
          entityIds: [
            `${acmeWebId}~c1`,
            `${partnerWebId}~c2`,
            `${acmeWebId}~o1`,
            `${acmeWebId}~o2`,
            `${acmeWebId}~o3`,
          ],
          traversalDepth: 0,
          limit: 1000,
        },
        undefined,
      ),
      temporalAxes: resolvedTemporalAxes,
    },
    expect.any(AbortSignal),
  );
});

test("a count by links marks a group it couldn't read external when its id names a web outside the user's own and org webs", async () => {
  const joined = joinQuery();
  // Id reads find nothing, as for entities hidden from the user.
  const query = vi.fn<QueryEntitySubgraph>((request, signal) =>
    JSON.stringify(request.filter).includes('"uuid"')
      ? Promise.resolve(joinPage([]))
      : joined(request, signal),
  );
  const output = await count(
    joinSizes,
    {
      entityTypes: ["Sales Order"],
      groupBy: { linkType: "Has Customer", direction: "outgoing" },
      maxExamples: 0,
    },
    { query },
  );
  expect(output).toMatchObject({
    outcome: "counted",
    groups: [
      { kind: "unread", entity: { entityId: `${acmeWebId}~c1` }, count: 2 },
      {
        kind: "unread",
        entity: { entityId: `${partnerWebId}~c2`, external: true },
        count: 1,
      },
      { kind: "none", count: 1 },
    ],
  });
  // The user's org web is their own: its unread group stays unmarked.
  expect(output).not.toHaveProperty("groups.0.entity.external");
});

test("a count by links whose page fails settles incomplete, with no count", async () => {
  const output = await count(joinSizes, undeliveredByCustomer, {
    query: joinQuery({ title: "Has Line Item", page: 2 }),
  });
  expect(output).toMatchObject({
    outcome: "incomplete",
    reason:
      "Reading the Has Line Item links failed on page 2: HASH didn't respond in time. Repeat the count once; if it fails again, narrow it by webIds or propertyEquals.",
  });
  expect(output).not.toHaveProperty("count");
});

test("a count by links settles { error } when sizing it fails, and a plain count never reads pages", async () => {
  await expect(
    count(
      () => Promise.reject(new Error("Response not successful")),
      undeliveredByCustomer,
      { query: joinQuery() },
    ),
  ).resolves.toEqual({ error: "Response not successful" });
  const query = joinQuery();
  await count(joinSizes, { entityTypes: ["Sales Order"] }, { query });
  expect(query).not.toHaveBeenCalled();
});

test("a count by links pins one server-resolved temporal snapshot across every summary and page request so edits after the snapshot cannot create phantom paths", async () => {
  const snapshotAxes = resolvedTemporalAxes;
  const laterAxes: QueryTemporalAxes = {
    pinned: {
      axis: "transactionTime",
      timestamp: "2026-10-26T12:05:00Z" as Timestamp,
    },
    variable: {
      axis: "decisionTime",
      interval: {
        start: {
          kind: "inclusive",
          limit: "2026-10-26T12:05:00Z" as Timestamp,
        },
        end: { kind: "inclusive", limit: "2026-10-26T12:05:00Z" as Timestamp },
      },
    },
  };
  let mutated = false;
  const sizes = vi.fn<SummarizeEntities>((request) => {
    // Every summary call must carry the pinned snapshot axes, never unset now.
    expect(request.temporalAxes).toEqual(snapshotAxes);
    const filter = JSON.stringify(request.filter);
    const title = Object.keys(joinData).find((key) =>
      filter.includes(
        `{"equal":[{"path":["type","title"]},{"parameter":"${key}"}]}`,
      ),
    );
    return Promise.resolve(
      summary({ count: title === "Fulfills" ? 1 : title ? 1 : 0 }),
    );
  });
  const query = vi.fn<QueryEntitySubgraph>((request) => {
    if (request.limit === 0) {
      return Promise.resolve(joinPage([]));
    }
    // Every page read must also carry the exact same pinned snapshot axes.
    expect(request.temporalAxes).toEqual(snapshotAxes);
    const filter = JSON.stringify(request.filter);
    if (filter.includes('"Sales Order"') && !filter.includes('"leftEntity"')) {
      return Promise.resolve(joinPage([joinVertex(`${acmeWebId}~o1`, "SO-1")]));
    }
    if (filter.includes('"Has Line Item"')) {
      // Simulate a concurrent edit occurring right after Has Line Item is read:
      // the order->item link is archived and a fulfillment->item link is added at `laterAxes`.
      mutated = true;
      return Promise.resolve(
        joinPage([
          joinVertex(`${acmeWebId}~l-i1`, undefined, {
            leftEntityId: `${acmeWebId}~o1`,
            rightEntityId: `${acmeWebId}~i1`,
          }),
        ]),
      );
    }
    if (filter.includes('"Fulfills"')) {
      // A live (unpinned) query after `mutated` would see the newly added fulfillment;
      // a query pinned to `snapshotAxes` must see the pre-mutation empty fulfillment set.
      const atSnapshot =
        JSON.stringify(request.temporalAxes) === JSON.stringify(snapshotAxes);
      const vertices =
        mutated && !atSnapshot
          ? [
              joinVertex(`${acmeWebId}~f-i1`, undefined, {
                leftEntityId: `${acmeWebId}~d-i1`,
                rightEntityId: `${acmeWebId}~i1`,
              }),
            ]
          : [];
      return Promise.resolve({
        ...joinPage(vertices),
        queryEntitySubgraph: {
          ...joinPage(vertices).queryEntitySubgraph,
          subgraph: {
            ...joinPage(vertices).queryEntitySubgraph.subgraph,
            temporalAxes: {
              initial: request.temporalAxes,
              resolved: atSnapshot ? snapshotAxes : laterAxes,
            },
          },
        },
      } as unknown as QueryEntitySubgraphQuery);
    }
    return Promise.resolve(joinPage([]));
  });

  const output = await count(
    sizes,
    {
      entityTypes: ["Sales Order"],
      where: {
        path: [
          { linkType: "Has Line Item", direction: "outgoing" },
          { linkType: "Fulfills", direction: "incoming" },
        ],
        exists: true,
      },
    },
    { query },
  );
  // At snapshotAxes, o1 has no fulfillment; the post-snapshot edit cannot produce a phantom delivered order.
  expect(output).toMatchObject({
    outcome: "counted",
    ofType: 1,
    count: 0,
  });
});

/**
 * The count-by-links witness's `partlyDeadPair` world (two sources
 * grouped by `A> B> B<`; hand count 2, M1:1, (none):1) through this tool and
 * the real join. Replay boundary: `pairGraph` answers each request from the
 * rows below by the request's own type, endpoint-anchor and uuid filters, one
 * row a page with a cursor while more remain; it says nothing of how HASH
 * matches selectors, authorizes webs or resolves the snapshot.
 */
const pairRows: readonly {
  uuid: string;
  type: string;
  link?: readonly [string, string];
}[] = [
  { uuid: "s3", type: "Source" },
  { uuid: "s4", type: "Source" },
  ...["m1", "m3", "m4", "t"].map((uuid) => ({ uuid, type: "Node" })),
  { uuid: "a5", type: "A", link: ["s3", "m1"] },
  { uuid: "a6", type: "A", link: ["s3", "m3"] },
  { uuid: "a7", type: "A", link: ["s4", "m3"] },
  { uuid: "a8", type: "A", link: ["s4", "m4"] },
  { uuid: "b1", type: "B", link: ["m1", "t"] },
  { uuid: "b3", type: "B", link: ["m1", "m1"] },
];
const pairId = (uuid: string) => `${acmeWebId}~${uuid}`;

/** Every `{ equal: [{ path }, { parameter }] }` in a filter, by its path. */
const equalsIn = (filter: unknown): (readonly [string, unknown])[] => {
  if (typeof filter !== "object" || filter === null) {
    return [];
  }
  if ("equal" in filter && Array.isArray(filter.equal)) {
    const [{ path }, { parameter }] = filter.equal as [
      { path: unknown },
      { parameter: unknown },
    ];
    return [[JSON.stringify(path), parameter]];
  }
  return Object.values(filter).flatMap(equalsIn);
};

/** One request as the graph saw it, and what it gave back. */
type PairStep = {
  kind: "probe" | "size" | "page";
  read: string;
  temporalAxes: unknown;
  cursor?: unknown;
  returned?: number | readonly string[];
  next?: unknown;
  resolved?: unknown;
  failed?: true;
};

const pairGraph = (fails?: { read: string; page: number }) => {
  const steps: PairStep[] = [];
  const select = (filter: unknown) => {
    const equals = equalsIn(filter);
    const of = (path: string) =>
      equals.flatMap(([key, value]) => (key === path ? [value] : []));
    const uuids = of('["uuid"]');
    const types = of('["type","title"]');
    const lefts = of('["leftEntity","type","title"]');
    const typeOf = (uuid: string) =>
      pairRows.find((row) => row.uuid === uuid)?.type;
    const read =
      uuids.length > 0
        ? "ids"
        : `${types.join()}${lefts.length > 0 ? ` from ${lefts.join()}` : ""}`;
    const rows = pairRows.filter((row) =>
      uuids.length > 0
        ? uuids.includes(row.uuid)
        : types.includes(row.type) &&
          (lefts.length === 0 || lefts.includes(typeOf(row.link?.[0] ?? ""))),
    );
    return { read, rows };
  };
  const summarize = vi.fn<SummarizeEntities>((request) => {
    const { read, rows } = select(request.filter);
    steps.push({
      kind: "size",
      read,
      temporalAxes: request.temporalAxes,
      returned: rows.length,
    });
    return Promise.resolve(summary({ count: rows.length }));
  });
  const query = vi.fn<QueryEntitySubgraph>((request) => {
    if (request.limit === 0) {
      steps.push({
        kind: "probe",
        read: "snapshot",
        temporalAxes: request.temporalAxes,
        resolved: resolvedTemporalAxes,
      });
      return Promise.resolve(joinPage([]));
    }
    const { read, rows } = select(request.filter);
    const page =
      steps.filter((step) => step.kind === "page" && step.read === read)
        .length + 1;
    const step: PairStep = {
      kind: "page",
      read,
      temporalAxes: request.temporalAxes,
      cursor: request.cursor,
    };
    steps.push(step);
    if (fails?.read === read && fails.page === page) {
      step.failed = true;
      return Promise.reject(new Error("HASH didn't respond in time."));
    }
    const start = Number(
      (request.cursor as unknown as [string] | undefined)?.[0] ?? 0,
    );
    const served = rows.slice(start, start + 1);
    step.returned = served.map(({ uuid }) => uuid);
    if (start + 1 < rows.length) {
      step.next = [String(start + 1)];
    }
    return Promise.resolve(
      joinPage(
        served.map(({ uuid, link }) =>
          joinVertex(
            pairId(uuid),
            link === undefined ? uuid.toUpperCase() : undefined,
            link === undefined
              ? undefined
              : {
                  leftEntityId: pairId(link[0]),
                  rightEntityId: pairId(link[1]),
                },
          ),
        ),
        step.next as EntityQueryCursor | undefined,
      ),
    );
  });
  return { summarize, query, steps };
};

/**
 * The laws a count's graph trace and settled output can break: `snapshot`
 * (one limit-0 probe first; every size and page at the axes it resolved),
 * `continuation` (each read's page 1 has no cursor; every later page follows
 * a page that gave a cursor and didn't fail, with that cursor; a counted
 * read ended on a page that gave none) and
 * `partialCount` (only `counted` or `sized` carries a count, groups or
 * examples). What an incomplete count says it read is diagnostic: no law.
 */
const brokenCountLaws = (
  steps: readonly PairStep[],
  output: unknown,
): string[] => {
  const broken: string[] = [];
  const [probe, ...rest] = steps;
  if (
    probe?.kind !== "probe" ||
    rest.some(
      (step) =>
        step.kind === "probe" ||
        !isDeepStrictEqual(step.temporalAxes, probe.resolved),
    )
  ) {
    broken.push("snapshot");
  }
  const outcome = (output as { outcome?: unknown }).outcome;
  const pagesByRead = Map.groupBy(
    rest.filter((step) => step.kind === "page"),
    ({ read }) => read,
  );
  if (
    [...pagesByRead.values()].some(
      (pages) =>
        pages.some((page, index) => {
          if (index === 0) {
            return page.cursor !== undefined;
          }
          // A later page continues one that gave a cursor and didn't fail.
          const previous = pages[index - 1]!;
          return (
            previous.next === undefined ||
            previous.failed === true ||
            !isDeepStrictEqual(page.cursor, previous.next)
          );
        }) ||
        (outcome === "counted" &&
          (pages.at(-1)!.next !== undefined || pages.at(-1)!.failed)),
    )
  ) {
    broken.push("continuation");
  }
  if (
    outcome !== "counted" &&
    outcome !== "sized" &&
    ["count", "ofType", "groups", "otherGroups", "examples"].some(
      (key) => typeof output === "object" && output !== null && key in output,
    )
  ) {
    broken.push("partialCount");
  }
  return broken;
};

const pairInput = {
  entityTypes: ["Source"],
  groupBy: {
    path: [
      { linkType: "A", direction: "outgoing" },
      { linkType: "B", direction: "outgoing" },
      { linkType: "B", direction: "incoming" },
    ],
  },
} satisfies HashEntityCountInput;

const countPair = async (
  input: HashEntityCountInput,
  fails?: { read: string; page: number },
) => {
  const { summarize, query, steps } = pairGraph(fails);
  const output = await count(summarize, input, { query });
  return { output, steps };
};

test("a count by links settles its total only when every short page's cursor was followed and the label lookup completed at the probe's snapshot; a later bulk or label page that fails settles incomplete, with no count", async () => {
  const counted = await countPair(pairInput);
  expect(brokenCountLaws(counted.steps, counted.output)).toEqual([]);
  expect(counted.output).toEqual({
    outcome: "counted",
    webScope: "default",
    ofType: 2,
    count: 2,
    groups: [
      {
        kind: "entity",
        entity: { entityId: pairId("m1"), label: "M1" },
        count: 1,
      },
      { kind: "none", count: 1 },
    ],
    examples: [
      { entityId: pairId("s3"), label: "S3" },
      { entityId: pairId("s4"), label: "S4" },
    ],
    reads: [
      { role: "counted", entityTypes: ["Source"], entities: 2 },
      {
        role: "link",
        entityTypes: ["A"],
        entities: 4,
        limitedToCountedTypes: true,
      },
      {
        role: "link",
        entityTypes: ["B"],
        entities: 2,
        limitedToCountedTypes: false,
      },
      { role: "labelled", entityTypes: [], entities: 3 },
    ],
    requests: counted.steps.length,
  });

  const lateBulk = await countPair(pairInput, { read: "B", page: 2 });
  const lateLabel = await countPair(pairInput, { read: "ids", page: 1 });
  expect(lateBulk.output).toMatchObject({
    outcome: "incomplete",
    reason: expect.stringMatching(/^Reading the B links failed on page 2: /u),
  });
  expect(lateLabel.output).toEqual({
    outcome: "incomplete",
    reason:
      "Reading the labelled entities failed on page 1: HASH didn't respond in time. Repeat the count once; if it fails again, narrow it by webIds or propertyEquals.",
    // Diagnostic: the bulk reads all completed, and the joined total was known.
    reads: [
      { role: "counted", entityTypes: ["Source"], entities: 2 },
      {
        role: "link",
        entityTypes: ["A"],
        entities: 4,
        limitedToCountedTypes: true,
      },
      {
        role: "link",
        entityTypes: ["B"],
        entities: 2,
        limitedToCountedTypes: false,
      },
      { role: "labelled", entityTypes: [], entities: 0 },
    ],
    requests: lateLabel.steps.length,
  });
  for (const { steps, output } of [lateBulk, lateLabel]) {
    expect(brokenCountLaws(steps, output)).toEqual([]);
  }

  // Calibration: one corrupted fact breaks exactly its law.
  const labelPage = counted.steps.findIndex(({ read }) => read === "ids");
  const unpinned = counted.steps.with(labelPage, {
    ...counted.steps[labelPage]!,
    temporalAxes: hashEntityReadRequest({}, readerWebs).temporalAxes,
  });
  expect(brokenCountLaws(unpinned, counted.output)).toEqual(["snapshot"]);
  const bPages = counted.steps.flatMap((step, index) =>
    step.kind === "page" && step.read === "B" ? [index] : [],
  );
  const restarted = counted.steps.with(bPages[1]!, {
    ...counted.steps[bPages[1]!]!,
    cursor: undefined,
  });
  expect(brokenCountLaws(restarted, counted.output)).toEqual(["continuation"]);
  // A read restarted from page 1 after its last page, or after a failed one.
  const lastB = counted.steps[bPages[1]!]!;
  const restartB = { ...lastB, cursor: undefined };
  expect(
    brokenCountLaws(
      counted.steps.toSpliced(bPages[1]! + 1, 0, restartB),
      counted.output,
    ),
  ).toEqual(["continuation"]);
  expect(
    brokenCountLaws([...lateBulk.steps, restartB], lateBulk.output),
  ).toEqual(["continuation"]);
  const { outcome: _outcome, ...known } = counted.output as object & {
    outcome: string;
  };
  expect(
    brokenCountLaws(lateLabel.steps, {
      ...known,
      ...(lateLabel.output as object),
    }),
  ).toEqual(["partialCount"]);
});

test("an anchored step's zero is an answer either way: no source starts a B link, so with it none qualify, sized without reading, and without it both do; every source starts an A link, so without one none qualify, after reading", async () => {
  const whereOne = (linkType: string, exists: boolean) =>
    countPair({
      entityTypes: ["Source"],
      where: { path: [{ linkType, direction: "outgoing" }], exists },
    });
  const [withB, withoutB, withoutA] = await Promise.all([
    whereOne("B", true),
    whereOne("B", false),
    whereOne("A", false),
  ]);
  expect(withB.output).toMatchObject({
    outcome: "sized",
    count: 0,
    stepWithoutLinks: { linkType: "B", direction: "outgoing" },
  });
  expect(withB.steps.filter(({ kind }) => kind === "page")).toEqual([]);
  expect(withoutB.output).toMatchObject({
    outcome: "counted",
    ofType: 2,
    count: 2,
  });
  expect(withoutA.output).toMatchObject({
    outcome: "counted",
    ofType: 2,
    count: 0,
  });
  for (const { steps, output } of [withB, withoutB, withoutA]) {
    expect(brokenCountLaws(steps, output)).toEqual([]);
  }
});

test("an entity type read is returned at and one byte under the 12 MiB wire limit, and refused one byte over it", async () => {
  const unitUrl = "https://hash.ai/@alice/types/property-type/unit/";
  const readingUrl = "https://hash.ai/@alice/types/property-type/reading/";
  const measuresTypeId = "https://hash.ai/@h/types/entity-type/measures/v/1";
  const gaugeTypeId = "https://hash.ai/@h/types/entity-type/gauge/v/1";
  const sensorTypeId = "https://hash.ai/@alice/types/entity-type/sensor/v/1";
  const read = (description: string) =>
    runTool(
      createHashEntityTypeReadTool(() =>
        Promise.resolve({
          queryEntityTypes: {
            entityTypes: [
              {
                schema: {
                  $id: sensorTypeId,
                  title: "Sensor",
                  description,
                  properties: {
                    [unitUrl]: { $ref: `${unitUrl}v/1` },
                    [readingUrl]: { items: { $ref: `${readingUrl}v/2` } },
                  },
                  links: {
                    [measuresTypeId]: {
                      items: { oneOf: [{ $ref: gaugeTypeId }] },
                    },
                  },
                },
                metadata: { webId: aliceWebId },
              },
              {
                // No description, so the result leaves it out.
                schema: { $id: gaugeTypeId, title: "Gauge", properties: {} },
                metadata: { webId: hWebId },
              },
            ],
            closedEntityTypes: [],
            definitions: {
              dataTypes: {},
              entityTypes: {
                [measuresTypeId]: { title: "Measures" },
              },
              propertyTypes: {
                // No description, so the result leaves it out.
                [`${unitUrl}v/1`]: { title: "Unit" },
                [`${readingUrl}v/2`]: {
                  title: "Reading",
                  description: 'A value it "read", in °C.',
                },
              },
            },
          },
        } as unknown as QueryEntityTypesQuery),
      ),
      {},
    );

  // The read has no cursor, so its wire size is fixed but for the ASCII
  // description, each character of which is one byte.
  const unpadded = (await read("")) as HashEntityTypeReadResult;
  expect(unpadded.cursor).toBeUndefined();
  expect(unpadded.entityTypes.map(({ title }) => title)).toEqual([
    "Sensor",
    "Gauge",
  ]);
  const padTo = (bytes: number) => "d".repeat(bytes - wireBytes(unpadded));

  for (const bytes of [
    hashEntityReadMaxPayloadBytes - 1,
    hashEntityReadMaxPayloadBytes,
  ]) {
    const output = await read(padTo(bytes));
    expect(output).not.toHaveProperty("refused");
    expect(wireBytes(output)).toBe(bytes);
  }

  const over = await read(padTo(hashEntityReadMaxPayloadBytes + 1));
  expect(over).toEqual({
    refused: true,
    payloadBytes: expect.any(Number),
    types: 2,
  });
  expect((over as { payloadBytes: number }).payloadBytes).toBeGreaterThan(
    hashEntityReadMaxPayloadBytes,
  );
});

test("entity type reads exceeding 12 MiB settle a structured oversized refusal, and count tools bound join labels", async () => {
  const hugeTypeResponse = {
    queryEntityTypes: {
      entityTypes: [
        {
          schema: {
            $id: supplierTypeId,
            title: "Supplier",
            description: "d".repeat(12 * 1024 * 1024 + 1024),
            properties: {},
          },
          metadata: { webId: aliceWebId },
        },
      ],
      closedEntityTypes: [],
      definitions: { dataTypes: {}, entityTypes: {}, propertyTypes: {} },
    },
  } as unknown as QueryEntityTypesQuery;
  const typeOutput = await runTool(
    createHashEntityTypeReadTool(() => Promise.resolve(hugeTypeResponse)),
    {},
  );
  expect(typeOutput).toEqual({
    refused: true,
    payloadBytes: expect.any(Number),
    types: 1,
  });

  // 1,000 types sharing one 600 KB property description refuse incrementally
  // before building or JSON.stringify-ing ~600 MB of expanded metadata.
  const sharedPropUrl = "https://hash.ai/@h/types/property-type/shared-notes/";
  const sharedPropVersioned = `${sharedPropUrl}v/1`;
  const sharedDesc = "s".repeat(600 * 1024);
  // Counts the types the projection reaches, each of which reads its schema.
  let typesReached = 0;
  const repeatedTypesResponse = {
    queryEntityTypes: {
      entityTypes: Array.from({ length: 1_000 }, (_, index) => ({
        get schema() {
          typesReached += 1;
          return {
            $id: `https://hash.ai/@h/types/entity-type/t-${index}/v/1`,
            title: `Type ${index}`,
            properties: { [sharedPropUrl]: { $ref: sharedPropVersioned } },
          };
        },
        metadata: { webId: hWebId },
      })),
      closedEntityTypes: [],
      definitions: {
        dataTypes: {},
        entityTypes: {},
        propertyTypes: {
          [sharedPropVersioned]: {
            title: "Shared Notes",
            description: sharedDesc,
          },
        },
      },
    },
  } as unknown as QueryEntityTypesQuery;
  const stringifySpy = vi.spyOn(JSON, "stringify");
  try {
    const repeatedOutput = await runTool(
      createHashEntityTypeReadTool(() =>
        Promise.resolve(repeatedTypesResponse),
      ),
      {},
    );
    expect(repeatedOutput).toEqual({
      refused: true,
      payloadBytes: expect.any(Number),
      types: 1_000,
    });
    expect(stringifySpy).not.toHaveBeenCalled();
    // It stops within a type of the first whose shared description crosses
    // the limit, not after expanding all 1,000.
    expect(typesReached).toBeLessThanOrEqual(
      Math.ceil(hashEntityReadMaxPayloadBytes / sharedDesc.length) + 1,
    );
  } finally {
    stringifySpy.mockRestore();
  }

  // A prototype key in webIds is refused as not a web id, so it never reaches
  // the per-web count lookup (which would otherwise read an inherited method).
  const protoSummarize = vi.fn<SummarizeEntities>(() =>
    Promise.resolve(summary({ count: 0, webIds: {} })),
  );
  await expect(count(protoSummarize, { webIds: ["toString"] })).rejects.toThrow(
    '"tostring" is not a web id.',
  );
  expect(protoSummarize).not.toHaveBeenCalled();

  // Join count bounds huge entity labels in the browser to labelPreviewLength + 1 (201 chars),
  // preserving server-side clipping detection while preventing multi-MB label payloads.
  const hugeLabel = "L".repeat(50_000);
  const hugeLabelQuery = vi.fn<QueryEntitySubgraph>((request) => {
    if (request.limit === 0) {
      return Promise.resolve(joinPage([]));
    }
    const filter = JSON.stringify(request.filter);
    if (filter.includes('"Has Customer"')) {
      return Promise.resolve(
        joinPage([
          joinVertex(`${acmeWebId}~h1`, undefined, {
            leftEntityId: `${acmeWebId}~o1`,
            rightEntityId: `${acmeWebId}~c1`,
          }),
        ]),
      );
    }
    if (filter.includes('"Sales Order"')) {
      return Promise.resolve(
        joinPage([joinVertex(`${acmeWebId}~o1`, hugeLabel)]),
      );
    }
    return Promise.resolve(
      joinPage([
        joinVertex(`${acmeWebId}~c1`, hugeLabel),
        joinVertex(`${acmeWebId}~o1`, hugeLabel),
      ]),
    );
  });
  const joinLabelOutput = (await count(
    () => Promise.resolve(summary({ count: 1 })),
    {
      entityTypes: ["Sales Order"],
      groupBy: { linkType: "Has Customer", direction: "outgoing" },
    },
    { query: hugeLabelQuery },
  )) as {
    outcome: "counted";
    examples: { label?: string }[];
    groups?: { entity?: { label?: string } }[];
  };
  expect(joinLabelOutput.outcome).toBe("counted");
  expect(joinLabelOutput.examples[0]?.label).toHaveLength(201);
  expect(joinLabelOutput.groups?.[0]?.entity?.label).toHaveLength(201);
});

const otherNameUrl = "https://hash.ai/@bob/types/property-type/name/";
/**
 * The two ways a label can depend on property order, each as a supplier type
 * and the properties of one entity in key order or reversed: two properties
 * sharing the `name` slug under a type with no label property, and an
 * object-valued label property.
 */
const labelOrderCases = [
  {
    name: "two properties sharing a slug",
    closedSupplier: closedType(supplierTypeId, "Supplier"),
    propertiesWith: (reversed: boolean) => {
      const entries: [string, unknown][] = [
        [nameUrl, "Alpha Name"],
        [otherNameUrl, "Beta Name"],
      ];
      return inKeyOrder(reversed ? entries.reverse() : entries);
    },
    label: "Beta Name",
  },
  {
    name: "an object-valued label property",
    closedSupplier: closedType(supplierTypeId, "Supplier", addressUrl),
    propertiesWith: (reversed: boolean) => {
      const entries: [string, unknown][] = [
        [streetUrl, "1 Main St"],
        [cityUrl, "Springfield"],
      ];
      return {
        [addressUrl]: inKeyOrder(reversed ? entries.reverse() : entries),
      };
    },
    label: JSON.stringify({
      [cityUrl]: "Springfield",
      [streetUrl]: "1 Main St",
    }),
  },
];

test.each(labelOrderCases)(
  "an entity read labels an entity the same whatever order the graph delivers its properties in: $name",
  async ({ closedSupplier, propertiesWith, label }) => {
    const read = async (reversed: boolean) => {
      const delivered = responseWith({ [supplierTypeId]: closedSupplier });
      const supplier = entity({
        entityId: `${aliceWebId}~${supplierUuid}`,
        editionId: "edition-2",
        properties: propertiesWith(reversed),
      });
      const output = (await run(
        () =>
          Promise.resolve({
            queryEntitySubgraph: {
              ...delivered.queryEntitySubgraph,
              subgraph: {
                ...delivered.queryEntitySubgraph.subgraph,
                vertices: {
                  [`${aliceWebId}~${supplierUuid}`]: {
                    "2026-10-26T00:00:00Z": supplier,
                  },
                },
              },
            },
          } as unknown as QueryEntitySubgraphQuery),
        { entityTypes: ["Supplier"] },
      )) as HashEntityReadResult;
      return output.entities[0]?.label;
    };

    expect(await read(false)).toBe(label);
    expect(await read(true)).toBe(label);
  },
);

test.each(labelOrderCases)(
  "a count by links labels its groups and examples the same whatever order the graph delivers their properties in: $name",
  async ({ closedSupplier, propertiesWith, label }) => {
    const countWith = async (reversed: boolean) => {
      const labelled = (entityId: string) => ({
        [entityId]: {
          "2026-10-26T00:00:00Z": entity({
            entityId,
            editionId: `${entityId}-edition`,
            properties: propertiesWith(reversed),
          }),
        },
      });
      const query = vi.fn<QueryEntitySubgraph>((request) => {
        if (request.limit === 0) {
          return Promise.resolve(joinPage([]));
        }
        const filter = JSON.stringify(request.filter);
        if (filter.includes('"Has Customer"')) {
          return Promise.resolve(
            joinPage([
              joinVertex(`${acmeWebId}~h1`, undefined, {
                leftEntityId: `${acmeWebId}~o1`,
                rightEntityId: `${acmeWebId}~c1`,
              }),
            ]),
          );
        }
        if (filter.includes('"Sales Order"')) {
          return Promise.resolve(joinPage([joinVertex(`${acmeWebId}~o1`)]));
        }
        const lookup = joinPage([
          labelled(`${acmeWebId}~c1`),
          labelled(`${acmeWebId}~o1`),
        ]);
        return Promise.resolve({
          queryEntitySubgraph: {
            ...lookup.queryEntitySubgraph,
            closedMultiEntityTypes: { [supplierTypeId]: closedSupplier },
          },
        } as unknown as QueryEntitySubgraphQuery);
      });
      const output = (await count(
        () => Promise.resolve(summary({ count: 1 })),
        {
          entityTypes: ["Sales Order"],
          groupBy: { linkType: "Has Customer", direction: "outgoing" },
        },
        { query },
      )) as {
        examples: { label?: string }[];
        groups?: { entity?: { label?: string } }[];
      };
      return {
        example: output.examples[0]?.label,
        group: output.groups?.[0]?.entity?.label,
      };
    };

    expect(await countWith(false)).toEqual({ example: label, group: label });
    expect(await countWith(true)).toEqual({ example: label, group: label });
  },
);
