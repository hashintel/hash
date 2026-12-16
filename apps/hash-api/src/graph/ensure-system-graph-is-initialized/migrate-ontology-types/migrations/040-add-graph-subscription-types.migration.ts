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
 * A `Graph Subscription` selects changes to entities in its own web. On a match, a `Flow Subscription` starts a
 * flow run and a `Webhook Subscription` sends a Standard Webhooks event.
 *
 * A change records the entity ID, operation, actor and time, not the entity's contents. Consumers read the relevant
 * editions from the graph when they need the state before or after a change.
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
   * Step 1: Define the filter data types.
   */
  const graphOperationDataType = await createDataType({
    allOf: [{ $ref: blockProtocolDataTypes.text.dataTypeId }],
    title: "Graph Operation",
    description: "An operation on an entity in the graph.",
    enum: ["create", "update", "archive", "unarchive", "delete"],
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
   * Step 2: Define the `Subscription Filter`.
   *
   * Each filter field accepts a nonempty list of allowed values. A change must match an entry in every specified
   * list, with no restriction on omitted fields. The filter supports neither negation nor conditions on entity
   * properties.
   *
   * The actor field refers to the author of the change. A base URL selects every version of an entity type and a
   * versioned URL selects one. Both selections include subtypes. If the filter specifies both lists, the entity
   * must match a type from each. A `delete` change cannot match a type filter because no entity editions remain.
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
   * Step 3: Define the `Input Mapping` for flow subscriptions.
   *
   * Each mapping selects one value for a flow input. Use `entity` for the whole entity as it stood immediately
   * after the change, or `properties` for its property object. A `Property Path` selects object fields by property
   * type base URL and array elements by zero-based index. The first step must be a base URL: the schema permits a
   * leading index, but the root is an object.
   *
   * After deletion, `entity-id` remains available, but `entity`, `properties` and property paths supply no value.
   * Inputs must be optional when deletion or an unresolved path can leave them without a value.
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
      "entity",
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

  const arrayIndexDataType = await createDataType({
    allOf: [
      {
        $ref: getCurrentHashDataTypeId({
          dataTypeKey: "integer",
          migrationState,
        }),
      },
    ],
    title: "Array Index",
    description: "The zero-based position of an element in an array.",
    type: "number",
    minimum: 0,
  });

  const propertyPathPropertyType = await createPropertyType({
    title: "Property Path",
    description:
      "A sequence of property type base URLs and zero-based array indices from the root of an entity's properties to a value.",
    possibleValues: [
      {
        type: "array",
        items: {
          oneOf: [
            { $ref: baseUrlDataType.schema.$id },
            { $ref: arrayIndexDataType.schema.$id },
          ],
        },
        minItems: 1,
      },
    ],
  });

  const inputMappingPropertyType = await createPropertyType({
    title: "Input Mapping",
    description: "Which value of a change a flow input receives.",
    possibleValues: [changeFieldPropertyType, propertyPathPropertyType].map(
      (sourcePropertyType) => ({
        propertyTypeObjectProperties: {
          [inputNamePropertyType.metadata.recordId.baseUrl]: {
            $ref: inputNamePropertyType.schema.$id,
          },
          [sourcePropertyType.metadata.recordId.baseUrl]: {
            $ref: sourcePropertyType.schema.$id,
          },
        },
        propertyTypeObjectRequiredProperties: [
          inputNamePropertyType.metadata.recordId.baseUrl,
          sourcePropertyType.metadata.recordId.baseUrl,
        ],
      }),
    ),
  });

  /**
   * Step 4: Define the webhook endpoint properties.
   *
   * Standard Webhooks recommends HTTPS. Subscriptions require it because a signature authenticates a delivery but
   * does not encrypt the payload.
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
   * Each `oneOf` branch of `Webhook Signature Scheme` accepts a single-property object. The property key identifies
   * the scheme and the property type defines its configuration.
   *
   * A `v1` subscription records Vault paths rather than the HMAC-SHA256 secrets shared with its receiver. During
   * rotation, a `v1` delivery carries a signature for each listed secret. Standard Webhooks prohibits sharing a
   * `v1` secret across endpoints, a restriction the schema cannot enforce.
   *
   * The sender signs all `v2a` deliveries in an environment with the same Ed25519 key pair. Receivers can verify
   * signatures with the public key but cannot produce them. A `v2a` subscription needs no key configuration of its
   * own.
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
   * Step 5: Define `Subscription Status` and `Subscription Disabled State`.
   *
   * A `disabled` subscription remains in the graph without starting runs or sending webhooks. Its optional
   * `Subscription Disabled State` records when and why it stopped. Re-enabling the subscription removes that
   * record. Standard Webhooks recommends disabling an endpoint after a `410 Gone` response or repeated delivery
   * failures.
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
   * Step 6: Define `Graph Subscription` and its subtypes.
   *
   * An absent filter and a filter with no fields both match every change in the subscription's web. Changes to
   * draft entities can trigger a subscription and carry the draft's entity ID. A draft subscription does not
   * trigger a run or delivery because it may lack required properties.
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
   * Like a `Flow Schedule`, a flow subscription inherits the `Uses` link and fixed `Inputs` from `Flow Trigger`.
   * Each input can have a fixed value or an input mapping, not both.
   *
   * The `Uses` link targets the flow definition entity rather than a specific edition. Each run uses the definition
   * in effect when it starts. Its `Triggered By` link identifies the subscription.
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
   * Each webhook subscription represents one Standard Webhooks endpoint. Subscriptions with the same URL receive
   * independent deliveries when their filters match.
   *
   * Webhook subscriptions have no input mappings because each Standard Webhooks event type has a fixed payload
   * schema. The `type` field identifies the operation (`entity.created`, `entity.updated`, `entity.archived`,
   * `entity.unarchived` or `entity.deleted`). The `timestamp` field records the time of the change and `data`
   * contains the entity ID.
   *
   * The `Webhook Signature Scheme` specifies how a signature binds a delivery to its endpoint. A `v2a` signature
   * covers the subscription's entity ID: the web ID and entity UUID joined by `~`. This existing ID is stable,
   * unique and contains no `.`. A `v1` signature omits the endpoint ID because its secret belongs to one endpoint.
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
