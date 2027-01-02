import { describe, expect, it } from "vitest";

import {
  hasIncompleteFilters,
  linkedEndpoints,
  visibleLinkFilter,
  lookupFilter,
  summarizeValues,
} from "./lookup";
import { layoutSchema, maxFilters } from "./model";

import type { Lookup } from "./model";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";

const typeBaseUrl =
  "https://example.com/@air/types/entity-type/terminal/" as BaseUrl;
const webId = "ab97f115-83eb-434d-909b-287e98083c1a";
const uuid = "34dfb200-483b-47c8-a1a0-fba908c9527a";
const source = `${webId}~${uuid}` as EntityId;

describe("dashboard queries", () => {
  const destination = `${webId}~${webId}` as EntityId;
  it.each([
    ["outgoing", "leftEntity"],
    ["incoming", "rightEntity"],
  ] as const)(
    "limits %s results to the endpoints of visible links",
    (direction, side) => {
      const lookup = { direction, typeBaseUrl, columns: [] };
      expect(visibleLinkFilter(direction, source)).toEqual({
        all: [
          { equal: [{ path: [side, "webId"] }, { parameter: webId }] },
          { equal: [{ path: [side, "uuid"] }, { parameter: uuid }] },
          { equal: [{ path: ["archived"] }, { parameter: false }] },
        ],
      });
      const link = {
        linkData:
          direction === "outgoing"
            ? { leftEntityId: source, rightEntityId: destination }
            : { leftEntityId: destination, rightEntityId: source },
      };
      const visible = linkedEndpoints(direction, source, [link, link, {}]);
      expect(visible).toEqual([destination]);
      expect(lookupFilter(lookup, source, undefined, visible)).toMatchObject({
        all: [
          {
            equal: [{ path: ["type", "baseUrl"] }, { parameter: typeBaseUrl }],
          },
          { equal: [{ path: ["archived"] }, { parameter: false }] },
          {
            any: [
              {
                all: [
                  { equal: [{ path: ["uuid"] }, { parameter: webId }] },
                  { equal: [{ path: ["webId"] }, { parameter: webId }] },
                ],
              },
            ],
          },
        ],
      });
      expect(lookupFilter(lookup, source, undefined, [])).toEqual({ any: [] });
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
    direction: "instances",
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
  it("applies table filters inside the view scope without changing the metric query", () => {
    const shared = { ...filtered, match: "any" as const };
    const table = {
      filters: [{ ...gateFilter, operator: "lessThan" as const, value: "25" }],
      match: "all" as const,
    };
    const { lookup } = layoutSchema.parse({
      fields: [],
      lookup: { ...shared, table },
    });
    expect(lookup?.table).toEqual(table);
    const metricQuery = lookupFilter(shared);
    expect(lookupFilter(lookup!)).toEqual({
      all: [
        ...("all" in metricQuery ? metricQuery.all : []),
        {
          all: [{ less: [{ path: ["properties", gates] }, { parameter: 25 }] }],
        },
      ],
    });
    expect(lookupFilter({ ...lookup!, table: undefined })).toEqual(metricQuery);
  });

  it("keeps any table matches inside the linked endpoint constraints", () => {
    const linked = {
      ...filtered,
      direction: "outgoing" as const,
      filters: undefined,
    };
    const scope = lookupFilter(linked, source, undefined, [destination]);
    expect(
      lookupFilter(
        { ...linked, table: { match: "any", filters: filtered.filters } },
        source,
        undefined,
        [destination],
      ),
    ).toEqual({
      all: [
        ...("all" in scope ? scope.all : []),
        {
          any: [
            { greater: [{ path: ["properties", gates] }, { parameter: 10 }] },
            { not: { exists: { path: ["properties", gates] } } },
          ],
        },
      ],
    });
  });

  it("rejects incomplete table filters and enforces the combined filter budget", () => {
    for (const filters of [
      [{ ...gateFilter, value: undefined }],
      Array.from({ length: maxFilters - 1 }, () => gateFilter),
    ]) {
      const lookup = { ...filtered, table: { filters } };
      expect(hasIncompleteFilters(lookup)).toBe(true);
      expect(lookupFilter(lookup)).toEqual({ any: [] });
    }
  });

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
