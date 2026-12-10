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
 * A user's connection to Clay, a provider of data about companies and people.
 */
export type ClayIntegration = {
  entityTypeIds: ["https://hash.ai/@h/types/entity-type/clay-integration/v/1"];
  properties: ClayIntegrationProperties;
  propertiesWithMetadata: ClayIntegrationPropertiesWithMetadata;
};

export type ClayIntegrationOutgoingLinkAndTarget =
  ClayIntegrationUsesUserSecretLink;

export type ClayIntegrationOutgoingLinksByLinkEntityTypeId = {
  "https://hash.ai/@h/types/entity-type/uses-user-secret/v/1": ClayIntegrationUsesUserSecretLink;
};

/**
 * A user's connection to Clay, a provider of data about companies and people.
 */
export type ClayIntegrationProperties = IntegrationProperties & {};

export type ClayIntegrationPropertiesWithMetadata =
  IntegrationPropertiesWithMetadata & {
    metadata?: ObjectMetadata;
    value: {};
  };

export type ClayIntegrationUsesUserSecretLink = {
  linkEntity: UsesUserSecret;
  rightEntity: UserSecret;
};
