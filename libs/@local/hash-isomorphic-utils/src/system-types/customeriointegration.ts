/**
 * This file was automatically generated – do not edit it.
 */

import type {
  ConnectionSourceNamePropertyValue,
  ConnectionSourceNamePropertyValueWithMetadata,
  DateTimeDataType,
  DateTimeDataTypeWithMetadata,
  ExpiredAtPropertyValue,
  ExpiredAtPropertyValueWithMetadata,
  Integration,
  IntegrationOutgoingLinkAndTarget,
  IntegrationOutgoingLinksByLinkEntityTypeId,
  IntegrationProperties,
  IntegrationPropertiesWithMetadata,
  Link,
  LinkOutgoingLinkAndTarget,
  LinkOutgoingLinksByLinkEntityTypeId,
  LinkProperties,
  LinkPropertiesWithMetadata,
  TextDataType,
  TextDataTypeWithMetadata,
  UserSecret,
  UserSecretOutgoingLinkAndTarget,
  UserSecretOutgoingLinksByLinkEntityTypeId,
  UserSecretProperties,
  UserSecretPropertiesWithMetadata,
  UsesUserSecret,
  UsesUserSecretOutgoingLinkAndTarget,
  UsesUserSecretOutgoingLinksByLinkEntityTypeId,
  UsesUserSecretProperties,
  UsesUserSecretPropertiesWithMetadata,
  ValueDataType,
  ValueDataTypeWithMetadata,
  VaultPathPropertyValue,
  VaultPathPropertyValueWithMetadata,
} from "./shared.js";
import type { ObjectMetadata } from "@blockprotocol/type-system";

export type {
  ConnectionSourceNamePropertyValue,
  ConnectionSourceNamePropertyValueWithMetadata,
  DateTimeDataType,
  DateTimeDataTypeWithMetadata,
  ExpiredAtPropertyValue,
  ExpiredAtPropertyValueWithMetadata,
  Integration,
  IntegrationOutgoingLinkAndTarget,
  IntegrationOutgoingLinksByLinkEntityTypeId,
  IntegrationProperties,
  IntegrationPropertiesWithMetadata,
  Link,
  LinkOutgoingLinkAndTarget,
  LinkOutgoingLinksByLinkEntityTypeId,
  LinkProperties,
  LinkPropertiesWithMetadata,
  TextDataType,
  TextDataTypeWithMetadata,
  UserSecret,
  UserSecretOutgoingLinkAndTarget,
  UserSecretOutgoingLinksByLinkEntityTypeId,
  UserSecretProperties,
  UserSecretPropertiesWithMetadata,
  UsesUserSecret,
  UsesUserSecretOutgoingLinkAndTarget,
  UsesUserSecretOutgoingLinksByLinkEntityTypeId,
  UsesUserSecretProperties,
  UsesUserSecretPropertiesWithMetadata,
  ValueDataType,
  ValueDataTypeWithMetadata,
  VaultPathPropertyValue,
  VaultPathPropertyValueWithMetadata,
};

/**
 * A user's connection to a Customer.io workspace, which holds people, their attributes and segments.
 */
export type CustomerIoIntegration = {
  entityTypeIds: [
    "https://hash.ai/@h/types/entity-type/customer-io-integration/v/1",
  ];
  properties: CustomerIoIntegrationProperties;
  propertiesWithMetadata: CustomerIoIntegrationPropertiesWithMetadata;
};

export type CustomerIoIntegrationOutgoingLinkAndTarget =
  CustomerIoIntegrationUsesUserSecretLink;

export type CustomerIoIntegrationOutgoingLinksByLinkEntityTypeId = {
  "https://hash.ai/@h/types/entity-type/uses-user-secret/v/1": CustomerIoIntegrationUsesUserSecretLink;
};

/**
 * A user's connection to a Customer.io workspace, which holds people, their attributes and segments.
 */
export type CustomerIoIntegrationProperties = IntegrationProperties & {};

export type CustomerIoIntegrationPropertiesWithMetadata =
  IntegrationPropertiesWithMetadata & {
    metadata?: ObjectMetadata;
    value: {};
  };

export type CustomerIoIntegrationUsesUserSecretLink = {
  linkEntity: UsesUserSecret;
  rightEntity: UserSecret;
};
