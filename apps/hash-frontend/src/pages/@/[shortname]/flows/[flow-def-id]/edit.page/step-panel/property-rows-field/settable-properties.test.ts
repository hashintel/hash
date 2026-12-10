import { describe, expect, it } from "vitest";

import { getLatestDataTypeIds } from "../shared/condition-properties";
import { getSettableProperties } from "./settable-properties";

import type { ConditionOntology } from "../shared/condition-properties";
import type {
  DataType,
  DataTypeWithMetadata,
  EntityTypeWithMetadata,
  PropertyTypeWithMetadata,
  VersionedUrl,
} from "@blockprotocol/type-system";

const acme = "https://example.com/@acme/types";

const dataType = (
  name: string,
  schema: Partial<DataType>,
): [VersionedUrl, DataTypeWithMetadata] => {
  const $id = `${acme}/data-type/${name}/v/1` as VersionedUrl;

  return [$id, { schema: { $id, ...schema } } as DataTypeWithMetadata];
};

const dataTypes = Object.fromEntries([
  dataType("integer", { type: "number" }),
  dataType("number", { type: "number" }),
  dataType("text", { type: "string" }),
  dataType("date", { type: "string", format: "date" }),
]);

const propertyType = (name: string, version: number, dataTypeName: string) =>
  ({
    metadata: { recordId: { baseUrl: `${acme}/property-type/${name}/` } },
    schema: {
      $id: `${acme}/property-type/${name}/v/${version}`,
      title: name,
      oneOf: [{ $ref: `${acme}/data-type/${dataTypeName}/v/1` }],
    },
  }) as unknown as PropertyTypeWithMetadata;

const entityTypeId = (name: string, version: number) =>
  `${acme}/entity-type/${name}/v/${version}` as VersionedUrl;

/** An entity type at a version, referring to that version of each of its properties. */
const entityType = (name: string, version: number, propertyNames: string[]) =>
  ({
    schema: {
      $id: entityTypeId(name, version),
      properties: Object.fromEntries(
        propertyNames.map((propertyName) => [
          `${acme}/property-type/${propertyName}/`,
          { $ref: `${acme}/property-type/${propertyName}/v/${version}` },
        ]),
      ),
    },
  }) as unknown as EntityTypeWithMetadata;

const propertyTypes = [
  propertyType("employees", 1, "integer"),
  propertyType("employees", 2, "number"),
  propertyType("founded", 1, "text"),
  propertyType("founded", 2, "date"),
  propertyType("website", 2, "text"),
];

const ontology: ConditionOntology = {
  entityTypes: [
    entityType("company", 1, ["employees"]),
    entityType("company", 2, ["employees", "website"]),
    entityType("organization", 1, ["founded"]),
    entityType("organization", 2, ["founded"]),
  ],
  /* Each version of Company inherits from the same version of Organization. */
  entityTypeParentIds: {
    [entityTypeId("company", 1)]: [entityTypeId("organization", 1)],
    [entityTypeId("company", 2)]: [entityTypeId("organization", 2)],
  },
  propertyTypes: Object.fromEntries(
    propertyTypes.map((type) => [type.schema.$id, type]),
  ),
  /* The condition editor reads each property's latest version: employees as a number, founded as a date. */
  latestDataTypeIds: getLatestDataTypeIds(
    propertyTypes.filter(({ schema }) => schema.$id.endsWith("/v/2")),
  ),
  dataTypes,
};

const settable = (version: number) =>
  Object.fromEntries(
    getSettableProperties(ontology, [entityTypeId("company", version)]).map(
      ({ title, valueKind, dataTypeId }) => [title, { valueKind, dataTypeId }],
    ),
  );

describe("getSettableProperties", () => {
  it("takes the properties, and each one's data type, from the entity type version given and its parents, not the latest", () => {
    expect(settable(1)).toEqual({
      employees: {
        valueKind: { kind: "Number" },
        dataTypeId: `${acme}/data-type/integer/v/1`,
      },
      founded: {
        valueKind: { kind: "Text" },
        dataTypeId: `${acme}/data-type/text/v/1`,
      },
    });
    expect(settable(2)).toEqual({
      employees: {
        valueKind: { kind: "Number" },
        dataTypeId: `${acme}/data-type/number/v/1`,
      },
      founded: {
        valueKind: { kind: "Date" },
        dataTypeId: `${acme}/data-type/date/v/1`,
      },
      website: {
        valueKind: { kind: "Text" },
        dataTypeId: `${acme}/data-type/text/v/1`,
      },
    });
  });
});
