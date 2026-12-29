import { expect, test, vi } from "vitest";

import {
  createHashEntityLookup,
  hashEntityLookupRequest,
  type QueryEntities,
} from "./brunch-hash-entity-lookup";

import type { QueryEntitiesQuery } from "../../../../../../graphql/api-types.gen";

const archivedUrl = "https://hash.ai/@h/types/property-type/archived/";
const titleUrl = "https://hash.ai/@h/types/property-type/title/";
const nameUrl = "https://hash.ai/@alice/types/property-type/name/";
const materialTypeId = "https://hash.ai/@alice/types/entity-type/material/v/1";
const petriNetTypeId = "https://hash.ai/@h/types/entity-type/petri-net/v/1";

/** As `currentTimeInstantTemporalAxes` reads the graph now. */
const now = {
  pinned: { axis: "transactionTime", timestamp: null },
  variable: { axis: "decisionTime", interval: { start: null, end: null } },
};

/** The request for `query` in Alice's web and the Example org's. */
const expectedRequest = (query: string) => ({
  filter: {
    all: [
      {
        any: [
          { equal: [{ path: ["webId"] }, { parameter: "alice-web" }] },
          { equal: [{ path: ["webId"] }, { parameter: "example-web" }] },
        ],
      },
      { equal: [{ path: ["archived"] }, { parameter: false }] },
      {
        any: [
          { not: { exists: { path: ["properties", archivedUrl] } } },
          {
            equal: [
              { path: ["properties", archivedUrl] },
              { parameter: false },
            ],
          },
        ],
      },
      {
        any: [
          { containsSegment: [{ path: ["label"] }, { parameter: query }] },
          {
            containsSegment: [
              { path: ["properties", titleUrl] },
              { parameter: query },
            ],
          },
        ],
      },
    ],
  },
  temporalAxes: now,
  includeDrafts: false,
  includePermissions: false,
  includeEntityTypes: "resolved",
  limit: 8,
});

test("a lookup asks for at most eight live entities in the person's webs whose label or title contains what they typed, as typed, with their types resolved", () => {
  expect(hashEntityLookupRequest(["alice-web", "example-web"], "Qu")).toEqual(
    expectedRequest("Qu"),
  );
});

test("`#` alone asks for the first eight entities with a label or a title in the person's webs", () => {
  expect(hashEntityLookupRequest(["alice-web", "example-web"], "")).toEqual(
    expectedRequest(""),
  );
});

test("a user in no org searches only their own web", () => {
  expect(hashEntityLookupRequest(["alice-web"], "Qu").filter).toEqual({
    all: [
      {
        any: [{ equal: [{ path: ["webId"] }, { parameter: "alice-web" }] }],
      },
      ...expectedRequest("Qu").filter.all.slice(1),
    ],
  });
});

const serializedEntity = (
  entityId: string,
  entityTypeId: string,
  properties: Record<string, unknown>,
) => ({
  metadata: {
    recordId: { entityId, editionId: `${entityId}-edition` },
    entityTypeIds: [entityTypeId],
  },
  properties,
});

const closedType = ($id: string, title: string, labelProperty?: string) => ({
  schema: {
    properties: {},
    allOf: [{ $id, title, allOf: [{ $id, depth: 0, labelProperty }] }],
  },
});

const aliceWebId = "8d86c8c3-d66d-43d1-859b-676c18bcc2e5";
const exampleWebId = "1b7e0f42-5c3a-4d9e-8f21-6a0c9d4b7e13";
const quickOneId = `${aliceWebId}~3f2a9c1b-0d4e-4f6a-9b8c-7d6e5f4a3b21`;
const quickTwoId = `${aliceWebId}~c4b5e7a6-1a2b-4c3d-9e8f-0123456789ab`;
const processId = `${exampleWebId}~5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9`;

const responseOf = (
  entities: ReturnType<typeof serializedEntity>[],
  extraTypes: Record<string, ReturnType<typeof closedType>> = {},
): QueryEntitiesQuery =>
  ({
    queryEntities: {
      entities,
      closedMultiEntityTypes: {
        [materialTypeId]: closedType(materialTypeId, "Material", nameUrl),
        [petriNetTypeId]: closedType(petriNetTypeId, "Petri Net"),
        ...extraTypes,
      },
      definitions: { dataTypes: {}, propertyTypes: {}, entityTypes: {} },
    },
  }) as unknown as QueryEntitiesQuery;

const material = (entityId: string, name: string) =>
  serializedEntity(entityId, materialTypeId, { [nameUrl]: name });
const titled = (entityId: string, title: string) =>
  serializedEntity(entityId, petriNetTypeId, { [titleUrl]: title });

const lookupOf = (response: QueryEntitiesQuery) =>
  createHashEntityLookup(vi.fn<QueryEntities>().mockResolvedValue(response), [
    aliceWebId,
  ]);

/**
 * Two materials labelled alike by their type's `labelProperty`, in Alice's
 * web, and an environment, which has only a title, in the Example org's.
 */
const response = responseOf([
  material(quickOneId, "Quick Sync (FR)"),
  material(quickTwoId, "Quick Sync (FR)"),
  titled(processId, "Process"),
]);

test("each entity found is offered by its full entity id and the label HASH shows for it: a duplicate label keeps its own id, and an environment is named by its title", async () => {
  const queryEntities = vi.fn<QueryEntities>().mockResolvedValue(response);
  const signal = new AbortController().signal;
  const lookup = createHashEntityLookup(queryEntities, [
    "alice-web",
    "example-web",
  ]);

  await expect(lookup("", signal)).resolves.toEqual([
    {
      id: quickOneId,
      type: "entity",
      label: "Quick Sync (FR)",
      description: "Material · 3f2a9c1b",
    },
    {
      id: quickTwoId,
      type: "entity",
      label: "Quick Sync (FR)",
      description: "Material · c4b5e7a6",
    },
    { id: processId, type: "entity", label: "Process" },
  ]);
  expect(queryEntities).toHaveBeenCalledExactlyOnceWith(
    expectedRequest(""),
    signal,
  );
});

test("entities of one label but different types are told apart by their types' titles alone", async () => {
  await expect(
    lookupOf(
      responseOf([
        material(quickOneId, "Quick Sync"),
        titled(processId, "Quick Sync"),
        material(quickTwoId, "Quick Max"),
      ]),
    )("Quick", new AbortController().signal),
  ).resolves.toEqual([
    {
      id: quickOneId,
      type: "entity",
      label: "Quick Sync",
      description: "Material",
    },
    {
      id: processId,
      type: "entity",
      label: "Quick Sync",
      description: "Petri Net",
    },
    { id: quickTwoId, type: "entity", label: "Quick Max" },
  ]);
});

test("entities of one label and type whose UUIDs start alike, in any web, are told apart by their whole entity ids", async () => {
  const sharedStart = "3f2a9c1b";
  const nearOneId = `${aliceWebId}~${sharedStart}-0d4e-4f6a-9b8c-000000000001`;
  const nearTwoId = `${exampleWebId}~${sharedStart}-0d4e-4f6a-9b8c-000000000002`;
  await expect(
    lookupOf(
      responseOf([
        material(nearOneId, "Quick Sync"),
        material(nearTwoId, "Quick Sync"),
      ]),
    )("Quick", new AbortController().signal),
  ).resolves.toEqual([
    {
      id: nearOneId,
      type: "entity",
      label: "Quick Sync",
      description: `Material · ${nearOneId}`,
    },
    {
      id: nearTwoId,
      type: "entity",
      label: "Quick Sync",
      description: `Material · ${nearTwoId}`,
    },
  ]);
});

test("entities whose promoted descriptions collide with another entity's type title keep promoting until pairwise distinct", async () => {
  const hintLikeTypeId =
    "https://hash.ai/@alice/types/entity-type/material-3f2a9c1b/v/1";
  const thirdUuidHint = "a1b2c3d4";
  const thirdEntityId = `${aliceWebId}~${thirdUuidHint}-0d4e-4f6a-9b8c-000000000003`;
  const result = await lookupOf(
    responseOf(
      [
        material(quickOneId, "Quick Sync"),
        material(quickTwoId, "Quick Sync"),
        serializedEntity(thirdEntityId, hintLikeTypeId, {
          [nameUrl]: "Quick Sync",
        }),
        titled(processId, "Process"),
      ],
      {
        [hintLikeTypeId]: closedType(
          hintLikeTypeId,
          "Material · 3f2a9c1b",
          nameUrl,
        ),
      },
    ),
  )("", new AbortController().signal);

  expect(result).toEqual([
    {
      id: quickOneId,
      type: "entity",
      label: "Quick Sync",
      description: `Material · ${quickOneId}`,
    },
    {
      id: quickTwoId,
      type: "entity",
      label: "Quick Sync",
      description: "Material · c4b5e7a6",
    },
    {
      id: thirdEntityId,
      type: "entity",
      label: "Quick Sync",
      description: `Material · 3f2a9c1b · ${thirdUuidHint}`,
    },
    { id: processId, type: "entity", label: "Process" },
  ]);
});

const atLimit = "a".repeat(1024);

test.each([
  ["a line break", "Acme\nLtd", "Acme Ltd", "Acme Ltd"],
  [
    "the directive's bound",
    `${atLimit}X`,
    `${atLimit}Y`,
    `${"a".repeat(1023)}…`,
  ],
] as const)(
  "entities whose labels differ only in %s read alike, so are told apart",
  async (_difference, firstLabel, secondLabel, shownLabel) => {
    await expect(
      lookupOf(
        responseOf([
          material(quickOneId, firstLabel),
          material(quickTwoId, secondLabel),
          titled(processId, secondLabel),
        ]),
      )("", new AbortController().signal),
    ).resolves.toEqual([
      {
        id: quickOneId,
        type: "entity",
        label: shownLabel,
        description: "Material · 3f2a9c1b",
      },
      {
        id: quickTwoId,
        type: "entity",
        label: shownLabel,
        description: "Material · c4b5e7a6",
      },
      {
        id: processId,
        type: "entity",
        label: shownLabel,
        description: "Petri Net",
      },
    ]);
  },
);

test("a failed or cancelled query rejects instead of offering nothing", async () => {
  const controller = new AbortController();
  const lookup = createHashEntityLookup(
    vi
      .fn<QueryEntities>()
      .mockRejectedValue(
        new Error("Response not successful: Received status code 500"),
      ),
    ["alice-web"],
  );
  controller.abort();
  await expect(lookup("Qu", controller.signal)).rejects.toThrow(
    "Received status code 500",
  );
});
