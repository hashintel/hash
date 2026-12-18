import { describe, expect, it } from "vitest";

import {
  getConditionProperties,
  getEntityProperties,
  getLatestDataTypeIds,
  getReadableEntityProperties,
} from "./condition-properties";

import type { ConditionOntology } from "./condition-properties";
import type {
  DataType,
  DataTypeWithMetadata,
  EntityTypeWithMetadata,
  PropertyTypeWithMetadata,
  VersionedUrl,
} from "@blockprotocol/type-system";

const dataTypeId = (name: string) =>
  `https://example.com/@acme/types/data-type/${name}/v/1` as VersionedUrl;

const dataType = (
  name: string,
  schema: Partial<DataType>,
): [VersionedUrl, DataTypeWithMetadata] => [
  dataTypeId(name),
  { schema: { $id: dataTypeId(name), ...schema } } as DataTypeWithMetadata,
];

const dataTypes = Object.fromEntries([
  dataType("text", { type: "string" }),
  dataType("number", { type: "number" }),
  dataType("boolean", { type: "boolean" }),
  dataType("date", { type: "string", format: "date" }),
  dataType("datetime", { type: "string", format: "date-time" }),
  dataType("status", {
    type: "string",
    enum: ["Active", "Suspended"],
  }),
  dataType("shipment-status", { allOf: [{ $ref: dataTypeId("status") }] }),
  dataType("no-options", { type: "string", enum: [] as unknown as [string] }),
  dataType("date-or-text", {
    anyOf: [{ type: "string", format: "date" }, { type: "string" }],
  }),
  dataType("only-date", { anyOf: [{ type: "string", format: "date" }] }),
]);

const propertyTypeUrl = (name: string) =>
  `https://example.com/@acme/types/property-type/${name}/`;

const propertyType = (
  name: string,
  dataTypeNames: string[],
  version = 1,
): PropertyTypeWithMetadata =>
  ({
    metadata: { recordId: { baseUrl: propertyTypeUrl(name) } },
    schema: {
      $id: `${propertyTypeUrl(name)}v/${version}`,
      title: name,
      oneOf: dataTypeNames.map((dataTypeName) => ({
        $ref: dataTypeId(dataTypeName),
      })),
    },
  }) as unknown as PropertyTypeWithMetadata;

const entityTypeId = (name: string) =>
  `https://example.com/@acme/types/entity-type/${name}/v/1` as VersionedUrl;

/**
 * An entity type with each property as a single value, or as a list when its name is in `lists`, at version 1 unless
 * `versions` gives another.
 */
const entityType = (
  name: string,
  propertyNames: string[],
  lists: string[] = [],
  versions: Record<string, number> = {},
): EntityTypeWithMetadata =>
  ({
    schema: {
      $id: entityTypeId(name),
      properties: Object.fromEntries(
        propertyNames.map((propertyName) => {
          const reference = {
            $ref: `${propertyTypeUrl(propertyName)}v/${versions[propertyName] ?? 1}`,
          };

          return [
            propertyTypeUrl(propertyName),
            lists.includes(propertyName)
              ? { type: "array", items: reference }
              : reference,
          ];
        }),
      ),
    },
  }) as unknown as EntityTypeWithMetadata;

const ontologyOf = (
  propertyTypes: PropertyTypeWithMetadata[],
  entityTypes: EntityTypeWithMetadata[],
  entityTypeParentIds: Record<VersionedUrl, VersionedUrl[]> = {},
): ConditionOntology => ({
  entityTypes,
  entityTypeParentIds,
  propertyTypes: Object.fromEntries(
    propertyTypes.map((type) => [type.schema.$id, type]),
  ),
  latestDataTypeIds: getLatestDataTypeIds(propertyTypes),
  dataTypes,
});

const valueKindsOf = (ontology: ConditionOntology, typeNames: string[]) =>
  Object.fromEntries(
    getConditionProperties(ontology, typeNames.map(entityTypeId)).map(
      ({ title, valueKind }) => [title, valueKind],
    ),
  );

describe("getConditionProperties", () => {
  it("keeps properties whose single data type is a date or a status, including one inherited", () => {
    const properties = [
      propertyType("received", ["date"]),
      propertyType("state", ["shipment-status"]),
      propertyType("note", ["text"]),
      propertyType("received-or-note", ["date", "text"]),
      propertyType("blank", ["no-options"]),
    ];
    const shipment = entityType(
      "shipment",
      properties.map(({ schema }) => schema.title),
    );

    expect(
      valueKindsOf(ontologyOf(properties, [shipment]), ["shipment"]),
    ).toEqual({
      received: { kind: "date" },
      state: { kind: "status", options: ["Active", "Suspended"] },
    });
  });

  it("reads a data type that allows one set of constraints, not one that allows several", () => {
    const properties = [
      propertyType("sent", ["only-date"]),
      propertyType("sent-or-note", ["date-or-text"]),
    ];
    const report = entityType("report", ["sent", "sent-or-note"]);

    expect(
      Object.keys(valueKindsOf(ontologyOf(properties, [report]), ["report"])),
    ).toEqual(["sent"]);
  });

  it("offers the properties of the given types and their parents, not those they only have as a list", () => {
    const properties = [
      propertyType("received", ["date"]),
      propertyType("sent", ["date"]),
      propertyType("state", ["status"]),
    ];
    const ontology = ontologyOf(
      properties,
      [
        entityType("item", ["state"]),
        entityType("shipment", ["received"]),
        entityType("report", ["sent"], ["sent"]),
      ],
      { [entityTypeId("shipment")]: [entityTypeId("item")] },
    );

    expect(Object.keys(valueKindsOf(ontology, ["shipment"]))).toEqual([
      "received",
      "state",
    ]);
    expect(valueKindsOf(ontology, ["report"])).toEqual({});
  });

  it("offers a property one type has as a single value even when a type before it has it as a list", () => {
    const properties = [propertyType("sent", ["date"])];
    const ontology = ontologyOf(properties, [
      entityType("report", ["sent"], ["sent"]),
      entityType("letter", ["sent"]),
    ]);

    expect(valueKindsOf(ontology, ["report", "letter"])).toEqual({
      sent: { kind: "date" },
    });
  });
  it("offers a status one type has even when a type before it has a text version of it", () => {
    const properties = [
      propertyType("state", ["text"]),
      propertyType("state", ["status"], 2),
    ];
    const ontology = ontologyOf(properties, [
      entityType("report", ["state"]),
      entityType("letter", ["state"], [], { state: 2 }),
    ]);

    expect(valueKindsOf(ontology, ["report", "letter"])).toEqual({
      state: { kind: "status", options: ["Active", "Suspended"] },
    });
  });
});

describe("getEntityProperties", () => {
  it("reads each single value as the kind a flow condition compares, and leaves out lists", () => {
    const properties = [
      propertyType("note", ["text"]),
      propertyType("score", ["number"]),
      propertyType("verified", ["boolean"]),
      propertyType("received", ["date"]),
      propertyType("sent", ["datetime"]),
      propertyType("state", ["status"]),
      propertyType("tags", ["text"]),
    ];
    const shipment = entityType(
      "shipment",
      properties.map(({ schema }) => schema.title),
      ["tags"],
    );

    expect(
      Object.fromEntries(
        getEntityProperties(ontologyOf(properties, [shipment]), [
          entityTypeId("shipment"),
        ]).map(({ title, valueKind }) => [title, valueKind]),
      ),
    ).toEqual({
      note: { kind: "Text" },
      score: { kind: "Number" },
      verified: { kind: "Boolean" },
      received: { kind: "Date" },
      sent: { kind: "DateTime" },
      state: { kind: "Text", options: ["Active", "Suspended"] },
    });
  });
});

describe("getReadableEntityProperties", () => {
  it("resolves each string's date format from the version the entity type or its parent refers to, not the latest", () => {
    const properties = [
      propertyType("founded", ["text"], 1),
      propertyType("founded", ["date"], 2),
      propertyType("sent", ["datetime"], 1),
      propertyType("sent", ["text"], 2),
    ];
    const organization = entityType("organization", ["founded"], [], {
      founded: 1,
    });
    const company = entityType("company", ["sent"], [], { sent: 1 });
    const ontology: ConditionOntology = {
      ...ontologyOf(properties, [organization, company], {
        [entityTypeId("company")]: [entityTypeId("organization")],
      }),
      latestDataTypeIds: getLatestDataTypeIds(
        properties.filter(({ schema }) => schema.$id.endsWith("/v/2")),
      ),
    };

    expect(
      Object.fromEntries(
        getReadableEntityProperties(
          ontology,
          [entityTypeId("company")],
          ["Text", "Number", "Boolean", "Date"],
        ).map(({ title, valueKind }) => [title, valueKind]),
      ),
    ).toEqual({
      founded: { kind: "Text" },
    });
  });

  it("filters by each entity type's referenced version before deduplicating across types", () => {
    const properties = [
      propertyType("when", ["date"], 1),
      propertyType("when", ["datetime"], 2),
    ];
    const event = entityType("event", ["when"], [], { when: 2 });
    const project = entityType("project", ["when"], [], { when: 1 });
    const ontology: ConditionOntology = {
      ...ontologyOf(properties, [event, project]),
      latestDataTypeIds: getLatestDataTypeIds(
        properties.filter(({ schema }) => schema.$id.endsWith("/v/2")),
      ),
    };

    expect(
      Object.fromEntries(
        getReadableEntityProperties(
          ontology,
          [entityTypeId("event"), entityTypeId("project")],
          ["Text", "Number", "Boolean", "Date"],
        ).map(({ title, valueKind }) => [title, valueKind]),
      ),
    ).toEqual({
      when: { kind: "Date" },
    });
  });

  it("skips a list property whose items allow no value instead of failing", () => {
    const tags = {
      metadata: { recordId: { baseUrl: propertyTypeUrl("tags") } },
      schema: {
        $id: `${propertyTypeUrl("tags")}v/1`,
        title: "tags",
        oneOf: [{ type: "array", items: { oneOf: [] } }],
      },
    } as unknown as PropertyTypeWithMetadata;
    const properties = [tags, propertyType("name", ["text"])];
    const label = entityType("label", ["tags", "name"]);

    expect(
      getReadableEntityProperties(
        ontologyOf(properties, [label]),
        [entityTypeId("label")],
        ["Text", "Number", "Boolean", "Date"],
      ).map(({ title }) => title),
    ).toEqual(["name"]);
  });
});
