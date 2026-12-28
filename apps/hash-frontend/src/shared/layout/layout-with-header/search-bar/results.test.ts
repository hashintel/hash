import { describe, expect, it } from "vitest";

import {
  blockProtocolPropertyTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { entityRequest, rankResults, typeResult } from "./results";

import type { Result } from "./results";
import type { EntityId } from "@blockprotocol/type-system";

const entity = (title: string): Result => ({
  kind: "Entity",
  title,
  detail: "Airport",
  target: { kind: "entity", itemId: title as EntityId },
});

const airport = typeResult({
  kind: "entityType",
  title: "Airport",
  description: "A passenger facility.",
  $id: "https://example.com/@alice/types/entity-type/airport/v/2",
});

describe("global search", () => {
  it("puts exact titles before prefixes and other matches across kinds", () => {
    const harbour = entity("Harbour Airport");
    const airportOne = entity("Airport 1");
    expect(rankResults("  AIRPort ", [harbour, airportOne], [airport])).toEqual(
      [airport, airportOne, harbour],
    );
    expect(rankResults("Harbour", [harbour], [airport])).toEqual([harbour]);
    expect(rankResults(" ", [harbour], [airport])).toEqual([]);
  });

  it("keeps less common result kinds discoverable for common names", () => {
    const entities = Array.from({ length: 40 }, (_, i) =>
      entity(`Airport ${40 - i}`),
    );
    const results = rankResults("Air", entities, [airport]);
    expect(results).toHaveLength(13);
    expect(results[0]).toBe(airport);
    expect(results.at(-1)?.title).toBe("Airport 12");
  });

  it("keeps the versioned slide destination and the web for a type", () => {
    expect(airport).toMatchObject({
      kind: "Entity type",
      detail: "@alice",
      target: {
        kind: "entityType",
        itemId: "https://example.com/@alice/types/entity-type/airport/v/2",
      },
    });
    expect(
      typeResult({
        kind: "propertyType",
        title: "Airport code",
        description: "The three-letter identifier.",
        $id: "https://example.com/types/property-type/airport-code/v/1",
      }),
    ).toMatchObject({
      kind: "Property type",
      detail: "example.com",
      target: {
        kind: "propertyType",
        itemId: "https://example.com/types/property-type/airport-code/v/1",
      },
    });
  });

  it("requests current, published records using labels, names and page titles", () => {
    const request = entityRequest("crown field");
    expect(request).toMatchObject({
      includeDrafts: false,
      includeEntityTypes: "closed",
      filter: {
        all: [
          { equal: [{ path: ["archived"] }, { parameter: false }] },
          {
            any: expect.arrayContaining([
              {
                containsSegment: [
                  { path: ["label"] },
                  { parameter: "Crown Field" },
                ],
              },
              {
                containsSegment: [
                  {
                    path: [
                      "properties",
                      blockProtocolPropertyTypes.name.propertyTypeBaseUrl,
                    ],
                  },
                  { parameter: "crown field" },
                ],
              },
              {
                containsSegment: [
                  {
                    path: [
                      "properties",
                      systemPropertyTypes.title.propertyTypeBaseUrl,
                    ],
                  },
                  { parameter: "Crown field" },
                ],
              },
            ]),
          },
        ],
      },
    });
  });
});
