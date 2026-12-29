import { isDeepStrictEqual } from "node:util";

import {
  extractBaseUrl,
  versionedUrlFromComponents,
} from "@blockprotocol/type-system";
import { getEntityTypeById } from "@local/hash-graph-sdk/entity-type";
import { getPropertyTypeById } from "@local/hash-graph-sdk/property-type";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";

import {
  getCurrentHashPropertyTypeId,
  getCurrentHashSystemEntityTypeId,
  updateSystemEntityType,
  updateSystemPropertyType,
} from "../util";
import { upgradeEntityTypeDependencies } from "../util/upgrade-entity-type-dependencies";

import type { MigrationFunction } from "../types";
import type {
  BaseUrl,
  PropertyValues,
  VersionedUrl,
} from "@blockprotocol/type-system";

const currencyProperties = [
  "netValue",
  "standardPrice",
  "movingAveragePrice",
  "stockValue",
  "futurePrice",
] as const;

// The graph requires every link destination to exist before its source is updated.
const dependentEntityTypes = [
  "materialValuation",
  "purchaseOrderItem",
  "salesOrderItem",
  "deliveryItem",
  "purchaseOrder",
  "salesOrder",
  "delivery",
  "materialDocument",
  "shipmentItem",
  "shipment",
] as const;

const migrate: MigrationFunction = async ({
  context,
  authentication,
  migrationState,
}) => {
  const propertyTypeIds = new Map<BaseUrl, VersionedUrl>();

  for (const propertyTypeKey of currencyProperties) {
    const currentPropertyTypeId = getCurrentHashPropertyTypeId({
      propertyTypeKey,
      migrationState,
    });
    const current = await getPropertyTypeById(
      context.graphApi,
      authentication,
      {
        propertyTypeId: currentPropertyTypeId,
        temporalAxes: currentTimeInstantTemporalAxes,
      },
    );
    if (!current) {
      throw new Error(
        `Expected property type ${currentPropertyTypeId} to exist`,
      );
    }

    const seen = new Set<VersionedUrl>();
    const oneOf: PropertyValues[] = [];
    for (const option of current.schema.oneOf) {
      if (!("$ref" in option)) {
        oneOf.push(option);
        continue;
      }
      const baseUrl = extractBaseUrl(option.$ref);
      const version = migrationState.dataTypeVersions[baseUrl];
      if (!version) {
        throw new Error(
          `Missing currency version for ${baseUrl} in ${currentPropertyTypeId}`,
        );
      }
      const $ref = versionedUrlFromComponents(baseUrl, version);
      if (!seen.has($ref)) {
        oneOf.push({ $ref });
        seen.add($ref);
      }
    }
    // Existing values carry the exact version of their currency in metadata.
    for (const option of current.schema.oneOf) {
      if ("$ref" in option && !seen.has(option.$ref)) {
        oneOf.push(option);
        seen.add(option.$ref);
      }
    }

    const baseUrl = extractBaseUrl(currentPropertyTypeId);
    if (isDeepStrictEqual(oneOf, current.schema.oneOf)) {
      propertyTypeIds.set(baseUrl, currentPropertyTypeId);
      continue;
    }

    const { updatedPropertyTypeId } = await updateSystemPropertyType(
      context,
      authentication,
      {
        currentPropertyTypeId,
        migrationState,
        newSchema: { ...current.schema, oneOf },
      },
    );
    propertyTypeIds.set(baseUrl, updatedPropertyTypeId);
  }

  const upgradedEntityTypeIds: VersionedUrl[] = [];
  for (const entityTypeKey of dependentEntityTypes) {
    const currentEntityTypeId = getCurrentHashSystemEntityTypeId({
      entityTypeKey,
      migrationState,
    });
    const current = await getEntityTypeById(context.graphApi, authentication, {
      entityTypeId: currentEntityTypeId,
      temporalAxes: currentTimeInstantTemporalAxes,
    });
    if (!current) {
      throw new Error(`Expected entity type ${currentEntityTypeId} to exist`);
    }

    const schema = upgradeEntityTypeDependencies({
      schema: current.schema,
      upgradedEntityTypeIds,
    });
    const properties = { ...schema.properties };
    for (const [baseUrl, propertyTypeId] of propertyTypeIds) {
      if (properties[baseUrl]) {
        properties[baseUrl] = { $ref: propertyTypeId };
      }
    }

    if (
      isDeepStrictEqual(properties, current.schema.properties) &&
      isDeepStrictEqual(schema.links, current.schema.links ?? {}) &&
      isDeepStrictEqual(schema.allOf, current.schema.allOf)
    ) {
      upgradedEntityTypeIds.push(currentEntityTypeId);
      continue;
    }

    const { updatedEntityTypeId } = await updateSystemEntityType(
      context,
      authentication,
      {
        currentEntityTypeId,
        migrationState,
        newSchema: { ...schema, properties },
      },
    );
    upgradedEntityTypeIds.push(updatedEntityTypeId);
  }

  return migrationState;
};

export default migrate;
