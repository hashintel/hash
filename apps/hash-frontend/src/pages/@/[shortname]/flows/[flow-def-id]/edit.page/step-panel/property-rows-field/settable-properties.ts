import { typedEntries } from "@local/advanced-types/typed-entries";

import { getEntityProperties } from "../shared/condition-properties";

import type {
  ConditionOntology,
  EntityProperty,
} from "../shared/condition-properties";
import type { BaseUrl, VersionedUrl } from "@blockprotocol/type-system";

/** A property a row can set, with the data type its value is saved as. */
export type SettableProperty = EntityProperty & { dataTypeId: VersionedUrl };

const withDataTypeIds = (
  properties: EntityProperty[],
  dataTypeIds: ReadonlyMap<BaseUrl, VersionedUrl>,
): SettableProperty[] =>
  properties.flatMap((property) => {
    const dataTypeId = dataTypeIds.get(property.baseUrl);

    return dataTypeId ? [{ ...property, dataTypeId }] : [];
  });

/**
 * By base URL, the data type of each single-valued property of exactly these entity type versions and their parents,
 * from the property type version each refers to. The graph rejects a value saved as any other, version included.
 */
const getDataTypeIds = (
  { entityTypes, entityTypeParentIds, propertyTypes }: ConditionOntology,
  entityTypeIds: VersionedUrl[],
) => {
  const entityTypesById = new Map(
    entityTypes.map((entityType) => [entityType.schema.$id, entityType]),
  );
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

/** The properties rows can set on an entity of exactly these entity type versions. */
export const getSettableProperties = (
  ontology: ConditionOntology,
  entityTypeIds: VersionedUrl[],
): SettableProperty[] => {
  const dataTypeIds = getDataTypeIds(ontology, entityTypeIds);

  /* A date is told from these data types too, in place of the latest ones a condition reads. */
  return withDataTypeIds(
    getEntityProperties(
      { ...ontology, latestDataTypeIds: dataTypeIds },
      entityTypeIds,
    ),
    dataTypeIds,
  );
};

/**
 * The properties rows can set when the entity's type versions aren't known: those of these entity types, each with its
 * latest data type.
 */
export const getLatestSettableProperties = (
  ontology: ConditionOntology,
  entityTypeIds: VersionedUrl[],
): SettableProperty[] =>
  withDataTypeIds(
    getEntityProperties(ontology, entityTypeIds),
    ontology.latestDataTypeIds,
  );
