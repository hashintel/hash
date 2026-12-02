import {
  blockProtocolDataTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import {
  createSystemDataTypeIfNotExists,
  createSystemEntityTypeIfNotExists,
  createSystemPropertyTypeIfNotExists,
  getCurrentHashDataTypeId,
  getCurrentHashPropertyTypeId,
  getCurrentHashSystemEntityTypeId,
} from "../util";

import type { MigrationFunction } from "../types";
import type { EntityTypeDefinition, PropertyTypeDefinition } from "../util";
import type { PropertyTypeWithMetadata } from "@blockprotocol/type-system";
import type { ConstructDataTypeParams } from "@local/hash-graph-sdk/ontology";

/**
 * Adds the types that record which changes to entities in the graph trigger something. A `Graph Subscription`
 * filters the changes in the web it belongs to, and each of its subtypes says what a matching change triggers: a
 * `Flow Subscription` starts a run of a flow, and a `Webhook Subscription` delivers the change to a URL as a Standard
 * Webhooks event.
 *
 * A change is the entity's ID, the operation, the actor that made it and the time it happened, and carries none of the
 * entity's contents. Whatever a change triggers reads the entity at that time, and before it, from the graph. A purge
 * or an erase leaves nothing to read, because both remove the entity's editions and its types. Subscriptions that list
 * entity types therefore never match a purge or an erase. Changes to drafts are changes like any other, and their
 * entity IDs name the draft.
 */
const migrate: MigrationFunction = async ({
  context,
  authentication,
  migrationState,
}) => {
  const createDataType = (dataTypeDefinition: ConstructDataTypeParams) =>
    createSystemDataTypeIfNotExists(context, authentication, {
      dataTypeDefinition,
      conversions: {},
      webShortname: "h",
      migrationState,
    });

  const createPropertyType = (
    propertyTypeDefinition: Omit<PropertyTypeDefinition, "propertyTypeId">,
  ) =>
    createSystemPropertyTypeIfNotExists(context, authentication, {
      propertyTypeDefinition,
      webShortname: "h",
      migrationState,
    });

  const createEntityType = (
    entityTypeDefinition: Omit<EntityTypeDefinition, "entityTypeId">,
  ) =>
    createSystemEntityTypeIfNotExists(context, authentication, {
      entityTypeDefinition,
      webShortname: "h",
      migrationState,
    });

  const uriDataTypeId = getCurrentHashDataTypeId({
    dataTypeKey: "uri",
    migrationState,
  });

  /**
   * Step 1: Create the data types of the filter's fields.
   */
  const graphOperationDataType = await createDataType({
    allOf: [{ $ref: blockProtocolDataTypes.text.dataTypeId }],
    title: "Graph Operation",
    description: "An operation on an entity in the graph.",
    enum: ["create", "update", "archive", "unarchive", "purge", "erase"],
    type: "string",
  });

  const actorIdDataType = await createDataType({
    allOf: [{ $ref: blockProtocolDataTypes.text.dataTypeId }],
    title: "Actor ID",
    description:
      "The identifier of an actor, which is a user, a machine or an AI.",
    format: "uuid",
    type: "string",
  });

  const baseUrlDataType = await createDataType({
    allOf: [{ $ref: uriDataTypeId }],
    title: "Base URL",
    description: "The URL of an ontology type without its version.",
    format: "uri",
    maxLength: 2048,
    pattern: "/$",
    type: "string",
  });

  const versionedUrlDataType = await createDataType({
    allOf: [{ $ref: uriDataTypeId }],
    title: "Versioned URL",
    description: "The URL of one version of an ontology type.",
    format: "uri",
    maxLength: 2048,
    pattern: "/v/[1-9][0-9]*$",
    type: "string",
  });

  /**
   * Step 2: Create the `Subscription Filter`. Each field lists the values it accepts, and a change matches the filter
   * when it matches every field present. Lists cannot be empty, so leaving a field out is how a filter accepts any
   * value for it. Filters cannot negate a field, so matching a field is a membership test. For actors, a change matches
   * when a listed actor made it. For entity types, a change matches when its entity has a listed type or a type that
   * inherits from one. A base URL lists every version of a type, and a versioned URL lists one. The base URLs and the
   * versioned URLs are two fields, so a filter that has both matches an entity with a type from each. The filter has
   * no field for the web, because a subscription only sees changes in its own web.
   */
  const operationPropertyType = await createPropertyType({
    title: "Operation",
    description: "An operation on an entity in the graph.",
    possibleValues: [{ dataTypeId: graphOperationDataType.schema.$id }],
  });

  const actorIdPropertyType = await createPropertyType({
    title: "Actor ID",
    description:
      "The identifier of an actor, which is a user, a machine or an AI.",
    possibleValues: [{ dataTypeId: actorIdDataType.schema.$id }],
  });

  const entityTypeBaseUrlPropertyType = await createPropertyType({
    title: "Entity Type Base URL",
    description:
      "The base URL of an entity type, which identifies it across all of its versions.",
    possibleValues: [{ dataTypeId: baseUrlDataType.schema.$id }],
  });

  const entityTypeUrlPropertyType = await createPropertyType({
    title: "Entity Type URL",
    description:
      "The versioned URL of an entity type, which identifies one of its versions.",
    possibleValues: [{ dataTypeId: versionedUrlDataType.schema.$id }],
  });

  const nonEmptyListOf = (propertyType: PropertyTypeWithMetadata) =>
    [
      propertyType.metadata.recordId.baseUrl,
      { type: "array", items: { $ref: propertyType.schema.$id }, minItems: 1 },
    ] as const;

  const subscriptionFilterPropertyType = await createPropertyType({
    title: "Subscription Filter",
    description:
      "The changes a subscription reacts to. Each field that is present limits them to the values it lists. An actor matches the changes it made. Entity types listed by base URL match at every version, those listed by versioned URL match at one, and either kind matches its subtypes too.",
    possibleValues: [
      {
        propertyTypeObjectProperties: Object.fromEntries(
          [
            operationPropertyType,
            actorIdPropertyType,
            entityTypeBaseUrlPropertyType,
            entityTypeUrlPropertyType,
          ].map(nonEmptyListOf),
        ),
      },
    ],
  });

  /**
   * Step 3: Create the `Input Mapping` a flow subscription holds, which names the change field one of the flow's
   * inputs receives. One list of mappings serves every operation.
   *
   * The `properties` field is the changed entity's properties after the change. A purge or an erase leaves no
   * properties to read, so after either the input is not given, and a flow that either can start has to make that input
   * optional. A flow can read the properties even though a subscription's filter cannot match on them.
   */
  const changeFieldDataType = await createDataType({
    allOf: [{ $ref: blockProtocolDataTypes.text.dataTypeId }],
    title: "Change Field",
    description: "A value that a change to an entity in the graph determines.",
    enum: [
      "entity-id",
      "operation",
      "actor-id",
      "transaction-time",
      "decision-time",
      "properties",
    ],
    type: "string",
  });

  const inputNamePropertyType = await createPropertyType({
    title: "Input Name",
    description: "The name of an input.",
    possibleValues: [{ primitiveDataType: "text" }],
  });

  const changeFieldPropertyType = await createPropertyType({
    title: "Change Field",
    description: "A value that a change to an entity in the graph determines.",
    possibleValues: [{ dataTypeId: changeFieldDataType.schema.$id }],
  });

  const inputMappingPropertyType = await createPropertyType({
    title: "Input Mapping",
    description: "Which value of a change a flow input receives.",
    possibleValues: [
      {
        propertyTypeObjectProperties: {
          [inputNamePropertyType.metadata.recordId.baseUrl]: {
            $ref: inputNamePropertyType.schema.$id,
          },
          [changeFieldPropertyType.metadata.recordId.baseUrl]: {
            $ref: changeFieldPropertyType.schema.$id,
          },
        },
        propertyTypeObjectRequiredProperties: [
          inputNamePropertyType.metadata.recordId.baseUrl,
          changeFieldPropertyType.metadata.recordId.baseUrl,
        ],
      },
    ],
  });

  /**
   * Step 4: Create the properties of a webhook endpoint. Standard Webhooks advises HTTPS, and these types require it,
   * because a delivery's signature proves who sent it without hiding what it says.
   */
  const httpsUrlDataType = await createDataType({
    allOf: [{ $ref: uriDataTypeId }],
    title: "HTTPS URL",
    description: "A URL that uses HTTPS.",
    format: "uri",
    pattern: "^https://",
    type: "string",
  });

  const webhookUrlPropertyType = await createPropertyType({
    title: "Webhook URL",
    description: "The URL a webhook delivers to.",
    possibleValues: [{ dataTypeId: httpsUrlDataType.schema.$id }],
  });

  /**
   * A `Webhook Signature Scheme` has exactly one key, and the key names the scheme. Each scheme has a property type of
   * its own for that key, and its value is the configuration the scheme needs. A value therefore cannot name one
   * scheme and carry the configuration of another. A new scheme is a new property type and a new branch of the
   * `oneOf`.
   *
   * `v1` signs with HMAC-SHA256 and secrets the receiver also has. Its value lists the Vault path of each secret and
   * never a secret itself. It can list more than one, because a rotation signs with the current and the previous
   * secret for a while. Standard Webhooks requires a `v1` secret to belong to one endpoint, and no type can stop two
   * subscriptions from listing the same path.
   *
   * `v2a` signs with ed25519 and one key pair per environment that every subscription shares, so its value is empty.
   */
  const vaultPathBaseUrl = systemPropertyTypes.vaultPath.propertyTypeBaseUrl;

  const webhookSignatureSchemeV1PropertyType = await createPropertyType({
    title: "Webhook Signature Scheme V1",
    description:
      "The Standard Webhooks v1 scheme, which signs with HMAC-SHA256 and secrets the receiver also has.",
    possibleValues: [
      {
        propertyTypeObjectProperties: {
          [vaultPathBaseUrl]: {
            type: "array",
            items: {
              $ref: getCurrentHashPropertyTypeId({
                propertyTypeKey: "vaultPath",
                migrationState,
              }),
            },
            minItems: 1,
          },
        },
        propertyTypeObjectRequiredProperties: [vaultPathBaseUrl],
      },
    ],
  });

  const webhookSignatureSchemeV2aPropertyType = await createPropertyType({
    title: "Webhook Signature Scheme V2a",
    description:
      "The Standard Webhooks v2a scheme, which signs with ed25519 and a key pair that every webhook in an environment shares.",
    possibleValues: [{ propertyTypeObjectProperties: {} }],
  });

  const keyedBy = (propertyType: PropertyTypeWithMetadata) => ({
    propertyTypeObjectProperties: {
      [propertyType.metadata.recordId.baseUrl]: {
        $ref: propertyType.schema.$id,
      },
    },
    propertyTypeObjectRequiredProperties: [
      propertyType.metadata.recordId.baseUrl,
    ],
  });

  const webhookSignatureSchemePropertyType = await createPropertyType({
    title: "Webhook Signature Scheme",
    description:
      "The scheme a webhook signs its deliveries with. Its one key names the scheme, and the value of that key is the configuration the scheme needs.",
    possibleValues: [
      webhookSignatureSchemeV1PropertyType,
      webhookSignatureSchemeV2aPropertyType,
    ].map(keyedBy),
  });

  /**
   * Step 5: Create the `Subscription Status`, and the `Subscription Disabled State` that records when and why a
   * subscription stopped. A subscription whose status is `disabled` triggers nothing and stays in the graph, so that
   * its owner can enable it again. Enabling it removes its `Subscription Disabled State`. Standard Webhooks asks a
   * sender to disable an endpoint that answers `410 Gone` or keeps failing.
   */
  const subscriptionStatusDataType = await createDataType({
    allOf: [{ $ref: blockProtocolDataTypes.text.dataTypeId }],
    title: "Subscription Status",
    description: "Whether a subscription reacts to changes.",
    enum: ["enabled", "disabled"],
    type: "string",
  });

  const subscriptionStatusPropertyType = await createPropertyType({
    title: "Subscription Status",
    description: "Whether a subscription reacts to changes.",
    possibleValues: [{ dataTypeId: subscriptionStatusDataType.schema.$id }],
  });

  const disabledAtPropertyType = await createPropertyType({
    title: "Disabled At",
    description: "The time at which something stopped operating.",
    possibleValues: [
      {
        dataTypeId: getCurrentHashDataTypeId({
          dataTypeKey: "datetime",
          migrationState,
        }),
      },
    ],
  });

  const explanationBaseUrl =
    systemPropertyTypes.explanation.propertyTypeBaseUrl;

  const subscriptionDisabledStatePropertyType = await createPropertyType({
    title: "Subscription Disabled State",
    description: "When and why a subscription stopped reacting to changes.",
    possibleValues: [
      {
        propertyTypeObjectProperties: {
          [disabledAtPropertyType.metadata.recordId.baseUrl]: {
            $ref: disabledAtPropertyType.schema.$id,
          },
          [explanationBaseUrl]: {
            $ref: getCurrentHashPropertyTypeId({
              propertyTypeKey: "explanation",
              migrationState,
            }),
          },
        },
        propertyTypeObjectRequiredProperties: [
          disabledAtPropertyType.metadata.recordId.baseUrl,
          explanationBaseUrl,
        ],
      },
    ],
  });

  /**
   * Step 6: Create `Graph Subscription` and its subtypes. Every entity of this type or of a subtype is a
   * subscription, and one without a filter matches every change in its web, by the same rule as a filter without a
   * field. A draft subscription triggers nothing, because a draft can lack the properties its type requires.
   */
  const graphSubscriptionEntityType = await createEntityType({
    title: "Graph Subscription",
    titlePlural: "Graph Subscriptions",
    description:
      "Interest in changes to the entities of the web it belongs to.",
    properties: [
      { propertyType: subscriptionFilterPropertyType },
      { propertyType: subscriptionStatusPropertyType, required: true },
      { propertyType: subscriptionDisabledStatePropertyType },
    ],
  });

  /**
   * A flow subscription is also a `Flow Trigger`, as a `Flow Schedule` is. It inherits the trigger's `Uses` link to the
   * flow it starts, and its `Inputs`, which give some of the flow's inputs fixed values. An input mapping gives an
   * input a value from the change instead, and no input takes a value from both. Runs it starts link back to it through
   * `Triggered By`.
   *
   * The `Uses` link points at the flow definition entity rather than at one of its editions, so a run uses the flow as
   * it is when the run starts.
   */
  await createEntityType({
    allOf: [
      graphSubscriptionEntityType.schema.$id,
      getCurrentHashSystemEntityTypeId({
        entityTypeKey: "flowTrigger",
        migrationState,
      }),
    ],
    title: "Flow Subscription",
    titlePlural: "Flow Subscriptions",
    description:
      "A graph subscription that invokes a flow for each matching change.",
    properties: [{ propertyType: inputMappingPropertyType, array: true }],
  });

  /**
   * A webhook subscription is one Standard Webhooks endpoint. Subscriptions that share a URL are separate endpoints,
   * and each of them receives a matching change.
   *
   * Every delivery has the same payload: `type` is the operation's event type (`entity.created`, `entity.updated`,
   * `entity.archived`, `entity.unarchived`, `entity.purged` or `entity.erased`), `timestamp` is the time of the change,
   * and `data` holds the entity's ID.
   * Standard Webhooks ties each event type to one payload schema, so a webhook subscription has no input mapping.
   *
   * Each delivery's signature follows the subscription's `Webhook Signature Scheme`. Under `v1` the receiver verifies
   * with the same secrets the sender signs with. Under `v2a` it verifies with the environment's public key and cannot
   * sign a delivery itself.
   *
   * The endpoint ID a `v2a` signature covers is the subscription's web ID and entity UUID joined by `~`, which is
   * unique, never changes and contains no `.`. The subscription's owner already knows its ID, so no property holds
   * it. A `v1` signature covers no endpoint ID, because its secret already belongs to one endpoint.
   */
  await createEntityType({
    allOf: [graphSubscriptionEntityType.schema.$id],
    title: "Webhook Subscription",
    titlePlural: "Webhook Subscriptions",
    description:
      "A graph subscription that delivers each matching change to a URL.",
    properties: [
      { propertyType: webhookUrlPropertyType, required: true },
      { propertyType: webhookSignatureSchemePropertyType, required: true },
    ],
  });

  return migrationState;
};

export default migrate;
