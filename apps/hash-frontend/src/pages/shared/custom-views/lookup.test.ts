import { describe, expect, it } from "vitest";

import { hasIncompleteFilters, lookupFilter, summarizeValues } from "./lookup";
import { layoutSchema, maxFilters } from "./model";

import type { Lookup } from "./model";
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
  const gates =
    "https://example.com/@air/types/property-type/gates/" as BaseUrl;
  const gateFilter = {
    id: uuid,
    baseUrl: gates,
    title: "Gates",
    kind: "number",
    operator: "greaterThan",
    value: "10",
  } as const;
  const filtered: Lookup = {
    typeBaseUrl,
    direction: "outgoing",
    columns: [],
    filters: [
      gateFilter,
      { ...gateFilter, id: webId, operator: "isEmpty", value: undefined },
    ],
  };
  it.each(["all", "any"] as const)(
    "keeps the link and type constraints outside the %s conditions",
    (match) => {
      const scoped = lookupFilter({ ...filtered, filters: undefined }, source);
      expect(lookupFilter({ ...filtered, match }, source)).toEqual({
        all: [
          ...("all" in scoped ? scoped.all : []),
          {
            [match]: [
              { greater: [{ path: ["properties", gates] }, { parameter: 10 }] },
              { not: { exists: { path: ["properties", gates] } } },
            ],
          },
        ],
      });
    },
  );
  it("blocks a partial range and rejects operators for a different property kind", () => {
    const incomplete: Lookup = {
      ...filtered,
      filters: [{ ...gateFilter, operator: "between" }],
    };
    expect(hasIncompleteFilters(incomplete)).toBe(true);
    expect(lookupFilter(incomplete, source)).toEqual({ any: [] });
    expect(
      layoutSchema.safeParse({
        fields: [],
        lookup: {
          ...filtered,
          filters: [{ ...gateFilter, operator: "contains" }],
        },
      }).success,
    ).toBe(false);
    expect(layoutSchema.parse({ fields: [], lookup: filtered })).toEqual({
      fields: [],
      lookup: filtered,
    });
  });
  it("bounds query expansion and deduplicates repeated enum options", () => {
    const exclusion = {
      ...gateFilter,
      kind: "enum",
      operator: "isNoneOf",
      values: ["A", "A", "B"],
    } as const;
    const lookup: Lookup = {
      ...filtered,
      filters: [{ ...exclusion, values: [...exclusion.values] }],
    };
    const parsed = layoutSchema.parse({ fields: [], lookup });
    expect(parsed.lookup?.filters?.[0]?.values).toEqual(["A", "B"]);
    for (const filters of [
      Array.from({ length: maxFilters + 1 }, () => gateFilter),
      [{ ...gateFilter, value: "1".repeat(1025) }],
      [{ ...exclusion, values: Array.from({ length: 33 }, () => "A") }],
      [
        {
          ...exclusion,
          baseUrl: `${gates}${"a".repeat(1500)}/` as BaseUrl,
          values: Array.from({ length: 32 }, (_, i) => String(i)),
        },
      ],
    ]) {
      const over = { ...filtered, filters };
      expect(layoutSchema.safeParse({ fields: [], lookup: over }).success).toBe(
        false,
      );
      expect(hasIncompleteFilters(over)).toBe(true);
      expect(lookupFilter(over, source)).toEqual({ any: [] });
    }
  });
  const byProperty: Lookup = {
    ...filtered,
    direction: "matching",
    filters: undefined,
    comparison: { source: gates, target: gates },
  };
  it.each([0, false, "Bristol"])(
    "matches the current value %j and excludes just the source entity",
    (value) => {
      expect(lookupFilter(byProperty, source, value)).toEqual({
        all: [
          {
            equal: [{ path: ["type", "baseUrl"] }, { parameter: typeBaseUrl }],
          },
          { equal: [{ path: ["archived"] }, { parameter: false }] },
          { equal: [{ path: ["properties", gates] }, { parameter: value }] },
          {
            not: {
              all: [
                { equal: [{ path: ["webId"] }, { parameter: webId }] },
                { equal: [{ path: ["uuid"] }, { parameter: uuid }] },
              ],
            },
          },
        ],
      });
    },
  );
  it.each([undefined, null, " ", [], {}, Number.NaN])(
    "never widens the search for an unusable source value %j",
    (value) => {
      expect(lookupFilter(byProperty, source, value)).toEqual({ any: [] });
    },
  );
  it("needs both properties before saving a lookup", () => {
    expect(
      hasIncompleteFilters({ ...byProperty, comparison: { target: gates } }),
    ).toBe(true);
    expect(hasIncompleteFilters(byProperty)).toBe(false);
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
