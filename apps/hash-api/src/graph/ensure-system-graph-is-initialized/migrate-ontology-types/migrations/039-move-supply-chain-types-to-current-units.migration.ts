import { versionedUrlFromComponents } from "@blockprotocol/type-system";
import { getDataTypeById } from "@local/hash-graph-sdk/data-type";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import { isSelfHostedInstance } from "@local/hash-isomorphic-utils/instance";

import { logger } from "../../../../logger";
import { archiveDataType } from "../../../ontology/primitive/data-type";
import { upgradeUnitReferences } from "../util/upgrade-unit-references";

import type { MigrationFunction } from "../types";
import type { EntityTypeKey } from "../util/upgrade-unit-references";
import type { BaseUrl } from "@blockprotocol/type-system";
import type {
  systemDataTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

/**
 * Abstract length groups from migration 000, which 034 replaced with `Length (Metric)` and `Length (Imperial)`.
 *
 * Archived types are left out of the generated `systemDataTypes`, so these are not looked up there.
 */
export const archivedLengthGroupBaseUrls = [
  "https://hash.ai/@h/types/data-type/metric-length-si/",
  "https://hash.ai/@h/types/data-type/imperial-length-uk/",
  "https://hash.ai/@h/types/data-type/imperial-length-us/",
] as BaseUrl[];

/**
 * Data types created before 034 that property types use, which 034 gave new versions: units it moved into its unit
 * groups, and `Duration`, which 034 made the quantity of its time units.
 */
export const upgradedUnitKeys = [
  "meters",
  "centimeters",
  "millimeters",
  "kilometers",
  "inches",
  "feet",
  "yards",
  "miles",
  "kilograms",
  "grams",
  "metricTonnes",
  "pounds",
  "litres",
  "millilitres",
  "cubicMetres",
  "cubicFeet",
  "squareMetres",
  "squareCentimetres",
  "squareFeet",
  "hours",
  "days",
  "millisecond",
  "duration",
] as const satisfies (keyof typeof systemDataTypes)[];

/**
 * Property types whose values include those data types: the supply chain property types from 026 and 028, and
 * `Schedule Catchup Window` from 024.
 */
export const upgradedPropertyTypeKeys = [
  "grossWeight",
  "netWeight",
  "baseQuantity",
  "minimumLotSize",
  "fixedLotSize",
  "maximumLotSize",
  "roundingValue",
  "reorderPoint",
  "safetyStock",
  "deliveredQuantity",
  "scheduledQuantity",
  "orderQuantity",
  "componentQuantity",
  "requirementQuantity",
  "withdrawnQuantity",
  "goodsReceiptQuantity",
  "productionQuantity",
  "movementQuantity",
  "stockQuantity",
  "qualityInspectionStock",
  "restricted-useStock",
  "blockedStock",
  "valuatedStockQuantity",
  "timePeriod",
  "scheduleCatchupWindow",
] as const satisfies (keyof typeof systemPropertyTypes)[];

/**
 * The entity and link types that use those property types, and the types that refer to those, such as orders that link
 * to their items. No type refers to the current `Flow Schedule`: `Flow Run` links to the `Flow Trigger` it is a kind of.
 *
 * A new version can only refer to types that exist, so each comes after every type it refers to.
 */
export const upgradedEntityTypeKeys = [
  "material",
  "purchaseOrderScheduleLine",
  "storedAt",
  "batch",
  "billOfMaterialsItem",
  "materialValuation",
  "productionOrderItem",
  "purchaseOrderItem",
  "salesOrderItem",
  "siteMaterialData",
  "billOfMaterials",
  "deliveryItem",
  "productionOrder",
  "purchaseOrder",
  "salesOrder",
  "delivery",
  "materialDocument",
  "materialReservation",
  "shipmentItem",
  "shipment",
  "supplyChainUserPreferences",
  "flowSchedule",
] as const satisfies EntityTypeKey[];

/**
 * Archives the length groups that 034 left without children, and moves the supply chain property types from 026 and
 * 028, and `Schedule Catchup Window` from 024, onto the versions of their units that 034 created, then the entity types
 * that use them, including `Flow Schedule`, onto those property types.
 *
 * Existing entities keep their types and values: the units they refer to are not archived. A flow schedule moves to the
 * new `Flow Schedule` when it is next updated.
 */
const migrate: MigrationFunction = async ({
  context,
  authentication,
  migrationState,
}) => {
  /**
   * A web administrator can archive its types, and a self-hosted instance holds system types as external types that no
   * web owns, so there they stay as they are.
   */
  if (!isSelfHostedInstance) {
    for (const dataTypeBaseUrl of archivedLengthGroupBaseUrls) {
      const dataTypeVersion = migrationState.dataTypeVersions[dataTypeBaseUrl];

      if (dataTypeVersion === undefined) {
        throw new Error(
          `Expected '${dataTypeBaseUrl}' data type to have been seeded`,
        );
      }

      const dataTypeId = versionedUrlFromComponents(
        dataTypeBaseUrl,
        dataTypeVersion,
      );

      const liveDataType = await getDataTypeById(
        context.graphApi,
        authentication,
        { dataTypeId, temporalAxes: currentTimeInstantTemporalAxes },
      );

      if (!liveDataType) {
        logger.debug(
          `Not archiving ${dataTypeId}, as it is already archived or does not exist`,
        );
        continue;
      }

      await archiveDataType(context, authentication, { dataTypeId });
    }
  }

  await upgradeUnitReferences(
    { context, authentication, migrationState },
    {
      unitKeys: upgradedUnitKeys,
      propertyTypeKeys: upgradedPropertyTypeKeys,
      entityTypeKeys: upgradedEntityTypeKeys,
    },
  );
  return migrationState;
};

export default migrate;
