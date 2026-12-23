/**
 * This file was automatically generated – do not edit it.
 */

import type {
  NamePropertyValue,
  NamePropertyValueWithMetadata,
  ObjectDataType,
  ObjectDataTypeWithMetadata,
  TextDataType,
  TextDataTypeWithMetadata,
  ValueDataType,
  ValueDataTypeWithMetadata,
} from "./shared.js";
import type { ObjectMetadata } from "@blockprotocol/type-system";

export type {
  NamePropertyValue,
  NamePropertyValueWithMetadata,
  ObjectDataType,
  ObjectDataTypeWithMetadata,
  TextDataType,
  TextDataTypeWithMetadata,
  ValueDataType,
  ValueDataTypeWithMetadata,
};

/**
 * A shared view of an entity type or of its entities.
 */
export type CustomView = {
  entityTypeIds: ["https://hash.ai/@h/types/entity-type/custom-view/v/1"];
  properties: CustomViewProperties;
  propertiesWithMetadata: CustomViewPropertiesWithMetadata;
};

export type CustomViewOutgoingLinkAndTarget = never;

export type CustomViewOutgoingLinksByLinkEntityTypeId = {};

/**
 * A shared view of an entity type or of its entities.
 */
export type CustomViewProperties = {
  "https://hash.ai/@h/types/property-type/view-configuration/": ViewConfigurationPropertyValue;
  "https://blockprotocol.org/@blockprotocol/types/property-type/name/": NamePropertyValue;
};

export type CustomViewPropertiesWithMetadata = {
  metadata?: ObjectMetadata;
  value: {
    "https://hash.ai/@h/types/property-type/view-configuration/": ViewConfigurationPropertyValueWithMetadata;
    "https://blockprotocol.org/@blockprotocol/types/property-type/name/": NamePropertyValueWithMetadata;
  };
};

/**
 * The fields, query and metrics to show in a shared view.
 */
export type ViewConfigurationPropertyValue = ObjectDataType;

export type ViewConfigurationPropertyValueWithMetadata =
  ObjectDataTypeWithMetadata;
