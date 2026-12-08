import { typedEntries } from "@local/advanced-types/typed-entries";
import {
  isIsoDate,
  parseDateTime,
} from "@local/hash-isomorphic-utils/flows/datetime";

import { deriveFilterableProperties } from "../../../../../../../shared/entities-visualizer/shared/property-filters/derive-filterable-properties";

import type { FilterMetadataForProperty } from "../../../../../../../shared/entities-visualizer/shared/property-filters/property-filter";
import type { ConditionValueKind } from "../../shared/query-form";
import type {
  BaseUrl,
  DataTypeWithMetadata,
  EntityTypeWithMetadata,
  PropertyTypeWithMetadata,
  VersionedUrl,
} from "@blockprotocol/type-system";
import type { PayloadKind } from "@local/hash-isomorphic-utils/flows/types";

/** What a property's single value is, as a flow condition reads it. A text with options is a status. */
export type PropertyValueKind =
  | { kind: "Text"; options?: string[] }
  | { kind: "Number" }
  | { kind: "Date" }
  | { kind: "DateTime" }
  | { kind: "Boolean" };

/** Whether a value is one of a kind's: a number, true or false, a date, an instant, a status's option, or any text. */
export const isValueOfKind = (
  valueKind: PropertyValueKind,
  value: unknown,
): value is string | number | boolean => {
  switch (valueKind.kind) {
    case "Number":
      return typeof value === "number" && Number.isFinite(value);
    case "Boolean":
      return typeof value === "boolean";
    case "Date":
      return typeof value === "string" && isIsoDate(value);
    case "DateTime":
      return typeof parseDateTime(value) === "number";
    case "Text":
      return (
        typeof value === "string" &&
        (!valueKind.options || valueKind.options.includes(value))
      );
  }
};

/** A property a condition can check: one with a single value of a kind it compares. */
export type EntityProperty = {
  baseUrl: BaseUrl;
  title: string;
  valueKind: PropertyValueKind;
};

/** A property Find entities' conditions can be on: one whose value is a date or a status. */
export type ConditionProperty = {
  baseUrl: BaseUrl;
  title: string;
  valueKind: ConditionValueKind;
};

export type ConditionOntology = {
  entityTypes: EntityTypeWithMetadata[];
  entityTypeParentIds: Record<VersionedUrl, VersionedUrl[]>;
  /** Every version, as the entity types refer to them. */
  propertyTypes: Record<VersionedUrl, PropertyTypeWithMetadata>;
  /** From {@link getLatestDataTypeIds}. */
  latestDataTypeIds: Map<BaseUrl, VersionedUrl>;
  dataTypes: Record<VersionedUrl, DataTypeWithMetadata>;
};

/** By base URL, the data type of the latest version of each property whose value is a single data type. */
export const getLatestDataTypeIds = (
  latestPropertyTypes: PropertyTypeWithMetadata[],
) => {
  const dataTypeIds = new Map<BaseUrl, VersionedUrl>();

  for (const { schema, metadata } of latestPropertyTypes) {
    const [only, ...others] = schema.oneOf;

    if (others.length === 0 && "$ref" in only) {
      dataTypeIds.set(metadata.recordId.baseUrl, only.$ref);
    }
  }

  return dataTypeIds;
};

/**
 * By base URL, the data type of each single-valued property of exactly these entity type versions and their parents,
 * from the property type version each refers to.
 */
export const getEntityTypeDataTypeIds = (
  { entityTypes, entityTypeParentIds, propertyTypes }: ConditionOntology,
  entityTypeIds: VersionedUrl[],
  entityTypesById = new Map(
    entityTypes.map((entityType) => [entityType.schema.$id, entityType]),
  ),
): Map<BaseUrl, VersionedUrl> => {
  const dataTypeIds = new Map<BaseUrl, VersionedUrl>();

  for (const entityTypeId of entityTypeIds) {
    for (const id of [
      entityTypeId,
      ...(entityTypeParentIds[entityTypeId] ?? []),
    ]) {
      for (const [baseUrl, reference] of typedEntries(
        entityTypesById.get(id)?.schema.properties ?? {},
      )) {
        const [only, ...others] =
          "$ref" in reference
            ? (propertyTypes[reference.$ref]?.schema.oneOf ?? [])
            : [];

        if (
          !dataTypeIds.has(baseUrl) &&
          only &&
          others.length === 0 &&
          "$ref" in only
        ) {
          dataTypeIds.set(baseUrl, only.$ref);
        }
      }
    }
  }

  return dataTypeIds;
};

/** The `date` or `date-time` format a data type, or one it inherits from, has. */
const getDateFormat = (
  dataTypeId: VersionedUrl,
  dataTypes: Record<VersionedUrl, DataTypeWithMetadata>,
  seen = new Set<VersionedUrl>(),
): "date" | "date-time" | undefined => {
  const schema = dataTypes[dataTypeId]?.schema;

  if (!schema || seen.has(dataTypeId)) {
    return undefined;
  }

  seen.add(dataTypeId);

  const [only, ...others] = "anyOf" in schema ? schema.anyOf : [schema];
  const format =
    others.length === 0 && "format" in only ? only.format : undefined;

  if (format === "date" || format === "date-time") {
    return format;
  }

  if ("anyOf" in schema) {
    return undefined;
  }

  for (const { $ref } of schema.allOf ?? []) {
    const inherited = getDateFormat($ref, dataTypes, seen);

    if (inherited) {
      return inherited;
    }
  }

  return undefined;
};

const toEntityProperty = (
  property: FilterMetadataForProperty,
  { latestDataTypeIds, dataTypes }: ConditionOntology,
): EntityProperty | undefined => {
  if (!property.filterable) {
    return undefined;
  }

  const { baseUrl, title } = property;

  switch (property.kind) {
    case "enum":
      return property.enumOptions
        ? {
            baseUrl,
            title,
            valueKind: { kind: "Text", options: property.enumOptions },
          }
        : undefined;
    case "number":
      return { baseUrl, title, valueKind: { kind: "Number" } };
    case "boolean":
      return { baseUrl, title, valueKind: { kind: "Boolean" } };
    case "string": {
      const dataTypeId = latestDataTypeIds.get(baseUrl);
      const format = dataTypeId && getDateFormat(dataTypeId, dataTypes);

      return {
        baseUrl,
        title,
        valueKind: {
          kind:
            format === "date"
              ? "Date"
              : format === "date-time"
                ? "DateTime"
                : "Text",
        },
      };
    }
    /* A list, or a value of several shapes, has no single value to compare. */
    case "textList":
    case "opaque":
      return undefined;
  }
};

/**
 * Each property `toProperty` keeps for entities of any of the given types, by title. One type at a time: across several,
 * the first type whose property it keeps decides its shape, so a list or an unsupported version on one type doesn't
 * hide the value another has.
 */
const collectProperties = <
  Property extends { baseUrl: BaseUrl; title: string },
>(
  ontology: ConditionOntology,
  entityTypeIds: VersionedUrl[],
  toProperty: (property: FilterMetadataForProperty) => Property | undefined,
): Property[] => {
  const properties = new Map<BaseUrl, Property>();

  for (const entityTypeId of entityTypeIds) {
    for (const property of deriveFilterableProperties({
      dataTypes: ontology.dataTypes,
      entityTypeIds: [entityTypeId],
      entityTypeParentIds: ontology.entityTypeParentIds,
      entityTypes: ontology.entityTypes,
      propertyTypes: ontology.propertyTypes,
    })) {
      const kept = toProperty(property);

      if (kept && !properties.has(kept.baseUrl)) {
        properties.set(kept.baseUrl, kept);
      }
    }
  }

  return [...properties.values()].sort((left, right) =>
    left.title.localeCompare(right.title),
  );
};

/** The properties a condition can check: a single number, text, date, date and time, true/false or status. */
export const getEntityProperties = (
  ontology: ConditionOntology,
  entityTypeIds: VersionedUrl[],
): EntityProperty[] =>
  collectProperties(ontology, entityTypeIds, (property) =>
    toEntityProperty(property, ontology),
  );

/**
 * Each property of `entityTypeIds` whose value kind is in `allowedKinds` (or any single-valued kind when omitted),
 * telling each string's date format from the property type version that entity type (or its parent) refers to rather
 * than the property's latest version. Resolved one entity type at a time before deduplicating, so a disallowed version
 * on one type doesn't hide an allowed version on another.
 */
export const getReadableEntityProperties = (
  ontology: ConditionOntology,
  entityTypeIds: VersionedUrl[],
  allowedKinds?: readonly PayloadKind[],
): EntityProperty[] => {
  const entityTypesById = new Map(
    ontology.entityTypes.map((entityType) => [
      entityType.schema.$id,
      entityType,
    ]),
  );
  const properties = new Map<BaseUrl, EntityProperty>();

  for (const entityTypeId of entityTypeIds) {
    const versionedOntology = {
      ...ontology,
      latestDataTypeIds: getEntityTypeDataTypeIds(
        ontology,
        [entityTypeId],
        entityTypesById,
      ),
    };

    for (const property of deriveFilterableProperties({
      dataTypes: ontology.dataTypes,
      entityTypeIds: [entityTypeId],
      entityTypeParentIds: ontology.entityTypeParentIds,
      /* Only this type and its parents, so a long list of types isn't indexed again for each one. */
      entityTypes: [
        entityTypeId,
        ...(ontology.entityTypeParentIds[entityTypeId] ?? []),
      ].flatMap((id) => entityTypesById.get(id) ?? []),
      propertyTypes: ontology.propertyTypes,
    })) {
      const kept = toEntityProperty(property, versionedOntology);

      if (
        kept &&
        (!allowedKinds || allowedKinds.includes(kept.valueKind.kind)) &&
        !properties.has(kept.baseUrl)
      ) {
        properties.set(kept.baseUrl, kept);
      }
    }
  }

  return [...properties.values()].sort((left, right) =>
    left.title.localeCompare(right.title),
  );
};

/** The properties a Find entities condition can be on: a single status, or a date by its latest data type. */
export const getConditionProperties = (
  ontology: ConditionOntology,
  entityTypeIds: VersionedUrl[],
): ConditionProperty[] =>
  collectProperties(
    ontology,
    entityTypeIds,
    (property): ConditionProperty | undefined => {
      const entityProperty = toEntityProperty(property, ontology);

      if (!entityProperty) {
        return undefined;
      }

      const { valueKind } = entityProperty;

      if (valueKind.kind === "Date") {
        return { ...entityProperty, valueKind: { kind: "date" } };
      }

      return valueKind.kind === "Text" && valueKind.options
        ? {
            ...entityProperty,
            valueKind: { kind: "status", options: valueKind.options },
          }
        : undefined;
    },
  );
