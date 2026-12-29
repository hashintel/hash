import { expect, test } from "vitest";

import { systemDataTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { generateSystemPropertyTypeSchema } from "../../graph/ensure-system-graph-is-initialized/migrate-ontology-types/util";
import { getPercentageDataTypeId } from "./percentage-property";

import type { VersionedUrl } from "@blockprotocol/type-system";

const probability = (dataTypeId: VersionedUrl) =>
  generateSystemPropertyTypeSchema({
    title: "Probability",
    description: "The probability a deal will close.",
    propertyTypeId: "https://hash.ai/@h/types/property-type/probability/v/1",
    possibleValues: [{ dataTypeId }],
  });

test("seeds each CRM percentage with the version its property accepts", () => {
  const previous =
    "https://hash.ai/@h/types/data-type/percentage/v/1" as VersionedUrl;
  const current = systemDataTypes.percentage.dataTypeId;
  expect(getPercentageDataTypeId(probability(previous))).toBe(previous);
  expect(getPercentageDataTypeId(probability(current))).toBe(current);
});

test("rejects a CRM property that does not accept Percentage", () => {
  expect(() =>
    getPercentageDataTypeId(probability(systemDataTypes.usd.dataTypeId)),
  ).toThrow("does not accept Percentage");
});
