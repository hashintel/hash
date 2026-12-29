import { extractBaseUrl } from "@blockprotocol/type-system";
import { getEntityTypeById } from "@local/hash-graph-sdk/entity-type";
import { getPropertyTypeById } from "@local/hash-graph-sdk/property-type";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import { systemLinkEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import {
  getCurrentHashDataTypeId,
  getCurrentHashLinkEntityTypeId,
  getCurrentHashPropertyTypeId,
  getCurrentHashSystemEntityTypeId,
  updateSystemEntityType,
  updateSystemPropertyType,
} from "../util";
import { upgradeEntityTypeDependencies } from "./upgrade-entity-type-dependencies";

import type { MigrationFunction } from "../types";
import type {
  BaseUrl,
  EntityType,
  PropertyType,
  VersionedUrl,
} from "@blockprotocol/type-system";
import type {
  systemDataTypes,
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

export type EntityTypeKey =
  | keyof typeof systemEntityTypes
  | keyof typeof systemLinkEntityTypes;

const isLinkEntityTypeKey = (
  key: EntityTypeKey,
): key is keyof typeof systemLinkEntityTypes => key in systemLinkEntityTypes;

const replaceReferences = <Value>(
  value: Value,
  replacements: ReadonlyMap<BaseUrl, VersionedUrl>,
): Value =>
  JSON.parse(JSON.stringify(value), (key, nested: unknown) =>
    key === "$ref" && typeof nested === "string"
      ? (replacements.get(extractBaseUrl(nested as VersionedUrl)) ?? nested)
      : nested,
  ) as Value;

/**
 * Update properties before their dependent entity types. Callers list entities
 * in dependency order so every link destination exists when the graph checks it.
 */
export const upgradeUnitReferences = async (
  { context, authentication, migrationState }: Parameters<MigrationFunction>[0],
  {
    unitKeys,
    propertyTypeKeys,
    entityTypeKeys,
  }: {
    unitKeys: readonly (keyof typeof systemDataTypes)[];
    propertyTypeKeys: readonly (keyof typeof systemPropertyTypes)[];
    entityTypeKeys: readonly EntityTypeKey[];
  },
): Promise<void> => {
  const unitReplacements = new Map<BaseUrl, VersionedUrl>(
    unitKeys.map((dataTypeKey) => {
      const dataTypeId = getCurrentHashDataTypeId({
        dataTypeKey,
        migrationState,
      });
      return [extractBaseUrl(dataTypeId), dataTypeId];
    }),
  );

  const propertyTypeReplacements = new Map<BaseUrl, VersionedUrl>();

  for (const propertyTypeKey of propertyTypeKeys) {
    const currentPropertyTypeId = getCurrentHashPropertyTypeId({
      propertyTypeKey,
      migrationState,
    });

    const currentPropertyType = await getPropertyTypeById(
      context.graphApi,
      authentication,
      {
        propertyTypeId: currentPropertyTypeId,
        temporalAxes: currentTimeInstantTemporalAxes,
      },
    );

    if (!currentPropertyType) {
      throw new Error(
        `Expected property type ${currentPropertyTypeId} to exist`,
      );
    }

    const { $id: _, ...schema }: PropertyType = currentPropertyType.schema;

    const { updatedPropertyTypeId } = await updateSystemPropertyType(
      context,
      authentication,
      {
        currentPropertyTypeId,
        migrationState,
        newSchema: {
          ...schema,
          oneOf: replaceReferences(schema.oneOf, unitReplacements),
        },
      },
    );

    propertyTypeReplacements.set(
      extractBaseUrl(updatedPropertyTypeId),
      updatedPropertyTypeId,
    );
  }

  const upgradedEntityTypeIds: VersionedUrl[] = [];
  for (const key of entityTypeKeys) {
    const currentEntityTypeId = isLinkEntityTypeKey(key)
      ? getCurrentHashLinkEntityTypeId({
          linkEntityTypeKey: key,
          migrationState,
        })
      : getCurrentHashSystemEntityTypeId({
          entityTypeKey: key,
          migrationState,
        });
    const currentEntityType = await getEntityTypeById(
      context.graphApi,
      authentication,
      {
        entityTypeId: currentEntityTypeId,
        temporalAxes: currentTimeInstantTemporalAxes,
      },
    );

    if (!currentEntityType) {
      throw new Error(`Expected entity type ${currentEntityTypeId} to exist`);
    }

    const schema: EntityType = upgradeEntityTypeDependencies({
      schema: currentEntityType.schema,
      upgradedEntityTypeIds,
    });

    const { updatedEntityTypeId } = await updateSystemEntityType(
      context,
      authentication,
      {
        currentEntityTypeId,
        migrationState,
        newSchema: {
          ...schema,
          properties: replaceReferences(
            schema.properties,
            propertyTypeReplacements,
          ),
        },
      },
    );
    upgradedEntityTypeIds.push(updatedEntityTypeId);
  }
};
