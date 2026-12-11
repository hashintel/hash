import {
  getEntityProperties,
  getEntityTypeDataTypeIds,
} from "../shared/condition-properties";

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

/** The properties rows can set on an entity of exactly these entity type versions. */
export const getSettableProperties = (
  ontology: ConditionOntology,
  entityTypeIds: VersionedUrl[],
): SettableProperty[] => {
  const dataTypeIds = getEntityTypeDataTypeIds(ontology, entityTypeIds);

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
