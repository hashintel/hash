import { describe, expect, it } from "vitest";

import {
  systemDataTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { summarizeValues } from "../lookup";
import { layoutSchema } from "../model";
import { rank } from "../rank";
import { scores } from "./metrics";
import { groupTableRows } from "./table-rows";

import type { BaseUrl } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

const city = "https://example.com/types/property-type/city/" as BaseUrl;
const gates = "https://example.com/types/property-type/gates/" as BaseUrl;
const airport = (label: string, host?: string, count?: number) => ({
  label,
  item: {
    entityId: label,
    propertyMetadata: () => undefined,
    properties: { [city]: host, [gates]: count },
  } as unknown as HashEntity,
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

  it("keeps equal quantities in different units apart and sorts within each unit", () => {
    const quantity = (label: string, count: number, unit: string) => {
      const row = airport(label, undefined, count);
      return {
        ...row,
        item: {
          ...row.item,
          propertyMetadata: () => ({
            metadata: {
              dataTypeId: `https://example.com/types/data-type/${unit}/v/1`,
            },
          }),
        } as unknown as HashEntity,
      };
    };
    const mixed = [
      quantity("C", 1, "kg"),
      quantity("A", 10, "g"),
      quantity("B", 10, "kg"),
    ];
    const groups = groupTableRows(mixed, { groupBy: gates });
    expect(groups).toHaveLength(3);
    expect(groups.map(({ unit }) => unit?.label)).toEqual(["g", "kg", "kg"]);
    expect(
      groupTableRows(mixed, {
        sort: { field: gates, direction: "ascending" },
      })[0]?.rows.map(({ label }) => label),
    ).toEqual(["A", "C", "B"]);
  });

  it("keeps typed currencies and explicit purchase order units separate for tables, rankings and totals", () => {
    const quantity = systemPropertyTypes.orderQuantity.propertyTypeBaseUrl;
    const net = systemPropertyTypes.netValue.propertyTypeBaseUrl;
    const unit = systemPropertyTypes.unitOfMeasure.propertyTypeBaseUrl;
    const purchase = (
      label: string,
      amount: number,
      currency: "usd" | "eur",
      measure: string,
    ) => ({
      label,
      item: {
        entityId: label,
        properties: { [quantity]: 10, [net]: amount, [unit]: measure },
        propertyMetadata: ([field]: BaseUrl[]) =>
          field === net
            ? {
                metadata: { dataTypeId: systemDataTypes[currency].dataTypeId },
              }
            : undefined,
      } as unknown as HashEntity,
    });
    const purchases = [
      purchase("B", 10, "usd", "g"),
      purchase("A", 10, "eur", "kg"),
      purchase("C", 2, "usd", "kg"),
    ];
    expect(
      groupTableRows(purchases, { groupBy: net }).map(
        ({ unit: groupUnit }) => groupUnit?.label,
      ),
    ).toEqual(["EUR", "USD", "USD"]);
    expect(
      groupTableRows(purchases, { groupBy: quantity }).map(
        ({ unit: groupUnit, rows: items }) => [groupUnit?.label, items.length],
      ),
    ).toEqual([
      ["g", 1],
      ["kg", 2],
    ]);
    expect(
      groupTableRows(purchases, {
        sort: { field: net, direction: "ascending" },
      })[0]?.rows.map(({ label }) => label),
    ).toEqual(["A", "C", "B"]);
    for (const field of [net, quantity]) {
      const entries = scores(purchases, field);
      expect(rank("highest", entries)).toBe("mixed");
      expect(summarizeValues(entries)).toBe("mixed");
    }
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
