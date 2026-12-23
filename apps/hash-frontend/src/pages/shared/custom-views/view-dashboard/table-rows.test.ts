import { describe, expect, it } from "vitest";

import { layoutSchema } from "../model";
import { groupTableRows } from "./table-rows";

import type { BaseUrl } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

const city = "https://example.com/types/property-type/city/" as BaseUrl;
const gates = "https://example.com/types/property-type/gates/" as BaseUrl;
const airport = (label: string, host?: string, count?: number) => ({
  label,
  item: {
    entityId: label,
    properties: { [city]: host, [gates]: count },
  } as HashEntity,
});
const rows = [
  airport("Crown", "York", 2),
  airport("Airport 10", "Hull"),
  airport("North", "York", 10),
  airport("West"),
  airport("Airport 2", "Hull", 0),
];

describe("shared dashboard tables", () => {
  it("preserves the original name order for views without settings", () => {
    expect(groupTableRows(rows)[0]?.rows.map(({ label }) => label)).toEqual([
      "Airport 2",
      "Airport 10",
      "Crown",
      "North",
      "West",
    ]);
    expect(rows[0]?.label).toBe("Crown");
  });

  it("persists property defaults and sorts numerically within each group, with blanks last", () => {
    const table = {
      sort: { field: gates, direction: "descending" },
      groupBy: city,
    };
    const { lookup } = layoutSchema.parse({
      fields: [],
      lookup: {
        direction: "instances",
        typeBaseUrl: "https://example.com/types/entity-type/airport/",
        columns: [gates],
        table,
      },
    });
    expect(lookup?.table).toEqual(table);
    const groups = groupTableRows(rows, lookup?.table);
    expect(groups.map(({ value }) => value)).toEqual([
      "Hull",
      "York",
      undefined,
    ]);
    expect(groups.map((group) => group.rows.map(({ label }) => label))).toEqual(
      [["Airport 2", "Airport 10"], ["North", "Crown"], ["West"]],
    );
  });

  it("reverses group order when sorted by the grouping property", () => {
    const grouped = groupTableRows(rows, {
      sort: { field: city, direction: "descending" },
      groupBy: city,
    });
    expect(grouped.map(({ value }) => value)).toEqual([
      "York",
      "Hull",
      undefined,
    ]);
  });

  it("uses names to break ties and keeps missing values last in either direction", () => {
    const tied = [
      airport("B", "York", 5),
      airport("A", "Hull", 5),
      airport("Missing"),
    ];
    for (const direction of ["ascending", "descending"] as const) {
      const [group] = groupTableRows(tied, {
        sort: { field: gates, direction },
      });
      expect(group?.rows.map(({ label }) => label)).toEqual([
        "A",
        "B",
        "Missing",
      ]);
    }
  });
});
