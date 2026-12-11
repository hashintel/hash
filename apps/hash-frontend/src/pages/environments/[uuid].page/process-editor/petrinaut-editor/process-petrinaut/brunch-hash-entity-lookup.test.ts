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

/**
 * Two materials labelled alike by their type's `labelProperty`, in Alice's
 * web, and an environment, which has only a title, in the Example org's.
 */
const response = {
  queryEntities: {
    entities: [
      serializedEntity("alice-web~quick-1", materialTypeId, {
        [nameUrl]: "Quick Sync (FR)",
      }),
      serializedEntity("alice-web~quick-2", materialTypeId, {
        [nameUrl]: "Quick Sync (FR)",
      }),
      serializedEntity("example-web~process", petriNetTypeId, {
        [titleUrl]: "Process",
      }),
    ],
    closedMultiEntityTypes: {
      [materialTypeId]: closedType(materialTypeId, "Material", nameUrl),
      [petriNetTypeId]: closedType(petriNetTypeId, "Petri Net"),
    },
    definitions: { dataTypes: {}, propertyTypes: {}, entityTypes: {} },
  },
} as unknown as QueryEntitiesQuery;

test("each entity found is offered by its full entity id and the label HASH shows for it: a duplicate label keeps its own id, and an environment is named by its title", async () => {
  const queryEntities = vi.fn<QueryEntities>().mockResolvedValue(response);
  const signal = new AbortController().signal;
  const lookup = createHashEntityLookup(queryEntities, [
    "alice-web",
    "example-web",
  ]);

  await expect(lookup("", signal)).resolves.toEqual([
    { id: "alice-web~quick-1", type: "entity", label: "Quick Sync (FR)" },
    { id: "alice-web~quick-2", type: "entity", label: "Quick Sync (FR)" },
    { id: "example-web~process", type: "entity", label: "Process" },
  ]);
  expect(queryEntities).toHaveBeenCalledExactlyOnceWith(
    expectedRequest(""),
    signal,
  );
});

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
