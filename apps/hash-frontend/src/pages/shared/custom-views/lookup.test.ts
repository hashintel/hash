import { describe, expect, it } from "vitest";

import { lookupFilter, summarizeValues } from "./lookup";

import type { BaseUrl, EntityId } from "@blockprotocol/type-system";

const typeBaseUrl =
  "https://example.com/@air/types/entity-type/terminal/" as BaseUrl;
const webId = "ab97f115-83eb-434d-909b-287e98083c1a";
const uuid = "34dfb200-483b-47c8-a1a0-fba908c9527a";
const source = `${webId}~${uuid}` as EntityId;

describe("dashboard queries", () => {
  it.each([
    ["outgoing", "incomingLinks", "leftEntity"],
    ["incoming", "outgoingLinks", "rightEntity"],
  ] as const)(
    "anchors %s lookups to both parts of the source ID",
    (direction, edge, side) => {
      const lookup = { direction, typeBaseUrl, columns: [] };
      expect(lookupFilter(lookup, source)).toEqual({
        all: [
          {
            equal: [{ path: ["type", "baseUrl"] }, { parameter: typeBaseUrl }],
          },
          { equal: [{ path: ["archived"] }, { parameter: false }] },
          { equal: [{ path: [edge, side, "webId"] }, { parameter: webId }] },
          { equal: [{ path: [edge, side, "uuid"] }, { parameter: uuid }] },
          { equal: [{ path: [edge, "archived"] }, { parameter: false }] },
        ],
      });
      expect(() => lookupFilter(lookup)).toThrow();
    },
  );
  it("queries live instances without a source on type pages", () => {
    expect(
      lookupFilter({ typeBaseUrl, direction: "instances", columns: [] }),
    ).toEqual({
      all: [
        { equal: [{ path: ["type", "baseUrl"] }, { parameter: typeBaseUrl }] },
        { equal: [{ path: ["archived"] }, { parameter: false }] },
      ],
    });
  });
  it("counts zeroes but excludes missing and non-numeric values from averages", () => {
    expect(
      summarizeValues(
        [6, 0, 3, undefined, null, "7", true, Number.NaN].map((value) => ({
          value,
        })),
      ),
    ).toEqual({ count: 3, sum: 9, average: 3, maximum: 6 });
    expect(summarizeValues([])).toBeNull();
    expect(
      summarizeValues([{ value: null }, { value: "unavailable" }]),
    ).toBeNull();
  });
  it("does not add values with different units", () => {
    expect(
      summarizeValues([
        { value: 2, dataTypeId: "metres" },
        { value: 4, dataTypeId: "feet" },
      ]),
    ).toBe("mixed");
    expect(
      summarizeValues([
        { value: 2, dataTypeId: "metres" },
        { value: null },
        { value: 4, dataTypeId: "metres" },
      ]),
    ).toMatchObject({ sum: 6, average: 3 });
  });
});
