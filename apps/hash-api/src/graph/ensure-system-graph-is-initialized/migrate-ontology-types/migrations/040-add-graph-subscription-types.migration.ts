import {
  blockProtocolDataTypes,
  blockProtocolEntityTypes,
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
 * filters changes, and each of its subtypes says what a matching change triggers: a `Flow Subscription` starts a run
 * of a flow, and a `Webhook Subscription` delivers the change to a URL as a Standard Webhooks event.
 *
 * A change is the entity's ID, the operation and the time it happened, and carries none of the entity's contents.
 * Whatever a change triggers reads the entity at that time, and before it, from the graph.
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
    enum: ["create", "update", "archive", "delete"],
    type: "string",
  });

  const webIdDataType = await createDataType({
    allOf: [{ $ref: blockProtocolDataTypes.text.dataTypeId }],
    title: "Web ID",
    description: "The identifier of a web.",
    format: "uuid",
    type: "string",
  });

  const baseUrlDataType = await createDataType({
    allOf: [{ $ref: uriDataTypeId }],
    title: "Base URL",
    description: "The URL of an ontology type without its version.",
    format: "uri",
    pattern: "/$",
    type: "string",
  });

  /**
   * Step 2: Create the `Subscription Filter`. Each field lists the values it accepts, and a change matches the filter
   * when it matches every field present. A list cannot be empty, so leaving a field out is how a filter accepts any
   * value for it. No field can be negated, so matching a field is a membership test.
   */
  const operationPropertyType = await createPropertyType({
    title: "Operation",
    description: "An operation on an entity in the graph.",
    possibleValues: [{ dataTypeId: graphOperationDataType.schema.$id }],
  });

  const webIdPropertyType = await createPropertyType({
    title: "Web ID",
    description: "The web a change happened in.",
    possibleValues: [{ dataTypeId: webIdDataType.schema.$id }],
  });

  const entityTypeBaseUrlPropertyType = await createPropertyType({
    title: "Entity Type Base URL",
    description:
      "An entity type, at any version, that the changed entity has or that one of its types inherits from.",
    possibleValues: [{ dataTypeId: baseUrlDataType.schema.$id }],
  });

  const nonEmptyListOf = (propertyType: PropertyTypeWithMetadata) =>
    [
      propertyType.metadata.recordId.baseUrl,
      { type: "array", items: { $ref: propertyType.schema.$id }, minItems: 1 },
    ] as const;

  const subscriptionFilterPropertyType = await createPropertyType({
    title: "Subscription Filter",
    description: "The changes a subscription reacts to.",
    possibleValues: [
      {
        propertyTypeObjectProperties: Object.fromEntries(
          [
            operationPropertyType,
            webIdPropertyType,
            entityTypeBaseUrlPropertyType,
          ].map(nonEmptyListOf),
        ),
      },
    ],
  });

  /**
   * Step 3: Create the `Input Mapping` a flow subscription holds, which names the change field one of the flow's
   * inputs receives. The `properties` field is the changed entity's properties, so a flow can read them even though a
   * subscription's filter cannot match on them.
   */
  const changeFieldDataType = await createDataType({
    allOf: [{ $ref: blockProtocolDataTypes.text.dataTypeId }],
    title: "Change Field",
    description:
      "A value that a flow input can receive from a change in the graph.",
    enum: [
      "entity-id",
      "web-id",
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
    description: "The name of one of a flow's inputs.",
    possibleValues: [{ primitiveDataType: "text" }],
  });

  const changeFieldPropertyType = await createPropertyType({
    title: "Change Field",
    description:
      "A value that a flow input can receive from a change in the graph.",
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
   * Step 4: Create the properties of a webhook endpoint. Standard Webhooks advises HTTPS, and it is required here
   * because a delivery's signature proves who sent it without hiding what it says.
   */
  const httpsUrlDataType = await createDataType({
    allOf: [{ $ref: uriDataTypeId }],
    title: "HTTPS URL",
    description: "A URL that is reached over HTTPS.",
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
   * Standard Webhooks asks a sender to disable an endpoint that answers `410 Gone` or keeps failing. A disabled
   * subscription is not triggered, and stays in the graph so that its owner can see why and enable it again.
   */
  const webhookStatusDataType = await createDataType({
    allOf: [{ $ref: blockProtocolDataTypes.text.dataTypeId }],
    title: "Webhook Status",
    description: "Whether a webhook is delivered to.",
    enum: ["enabled", "disabled"],
    type: "string",
  });

  const webhookStatusPropertyType = await createPropertyType({
    title: "Webhook Status",
    description: "Whether a webhook is delivered to.",
    possibleValues: [{ dataTypeId: webhookStatusDataType.schema.$id }],
  });

  /**
   * Step 5: Create the link types a subscription has to what it triggers and to how it signs.
   */
  const runsLinkEntityType = await createEntityType({
    allOf: [blockProtocolEntityTypes.link.entityTypeId],
    title: "Runs",
    titlePlural: "Runs",
    inverse: { title: "Run By" },
    description: "Something that starts runs of something else.",
    properties: [],
  });

  const signsWithLinkEntityType = await createEntityType({
    allOf: [blockProtocolEntityTypes.link.entityTypeId],
    title: "Signs With",
    titlePlural: "Signs With",
    inverse: { title: "Signs For" },
    description: "Something that signs what it sends with a secret.",
    properties: [],
  });

  /**
   * A webhook secret's value is the `whsec_` secret itself, which is held in Vault and never stored as a property.
   */
  const webhookSecretEntityType = await createEntityType({
    title: "Webhook Secret",
    titlePlural: "Webhook Secrets",
    description:
      "Where the secret that signs a webhook's deliveries is stored.",
    properties: [
      {
        propertyType: getCurrentHashPropertyTypeId({
          propertyTypeKey: "vaultPath",
          migrationState,
        }),
        required: true,
      },
    ],
  });

  /**
   * Step 6: Create `Graph Subscription` and its subtypes. Every entity of this type or of a subtype is a
   * subscription, and one without a filter matches every change, by the same rule as a filter without a field.
   */
  const graphSubscriptionEntityType = await createEntityType({
    title: "Graph Subscription",
    titlePlural: "Graph Subscriptions",
    description: "Interest in changes to entities in the graph.",
    properties: [{ propertyType: subscriptionFilterPropertyType }],
  });

  /**
   * The `Runs` link points at the flow definition entity rather than at one of its editions, so a run starts the flow
   * as it is when the change happens.
   */
  await createEntityType({
    allOf: [graphSubscriptionEntityType.schema.$id],
    title: "Flow Subscription",
    titlePlural: "Flow Subscriptions",
    description:
      "A graph subscription that starts a run of a flow for each matching change.",
    properties: [{ propertyType: inputMappingPropertyType, array: true }],
    outgoingLinks: [
      {
        linkEntityType: runsLinkEntityType,
        destinationEntityTypes: [
          getCurrentHashSystemEntityTypeId({
            entityTypeKey: "flowDefinition",
            migrationState,
          }),
        ],
        minItems: 1,
        maxItems: 1,
      },
    ],
  });

  /**
   * A webhook subscription is one Standard Webhooks endpoint. Subscriptions that share a URL are separate endpoints,
   * and each of them receives a matching change.
   *
   * Every delivery has the same payload: `type` is the operation's event type (`entity.created`, `entity.updated`,
   * `entity.archived` or `entity.deleted`), `timestamp` is the time of the change, and `data` holds the entity's ID.
   * Standard Webhooks ties each event type to one payload schema, so a webhook subscription has no input mapping.
   *
   * Deliveries are signed with HMAC-SHA256 (the `v1` scheme), with a secret unique to the endpoint. During a
   * rotation, deliveries are signed with both the current and the previous secret, so a subscription can sign with
   * more than one.
   */
  await createEntityType({
    allOf: [graphSubscriptionEntityType.schema.$id],
    title: "Webhook Subscription",
    titlePlural: "Webhook Subscriptions",
    description:
      "A graph subscription that delivers each matching change to a URL.",
    properties: [
      { propertyType: webhookUrlPropertyType, required: true },
      { propertyType: webhookStatusPropertyType, required: true },
    ],
    outgoingLinks: [
      {
        linkEntityType: signsWithLinkEntityType,
        destinationEntityTypes: [webhookSecretEntityType],
        minItems: 1,
      },
    ],
  });

  return migrationState;
};

export default migrate;
