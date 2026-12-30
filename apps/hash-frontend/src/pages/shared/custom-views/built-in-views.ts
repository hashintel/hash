import {
  blockProtocolPropertyTypes,
  systemEntityTypes as types,
  systemPropertyTypes as properties,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { viewId } from "./model";

import type { Lookup, Metric, Schedules, View, ViewTarget } from "./model";
import type { BaseUrl } from "@blockprotocol/type-system";

type Property = { propertyTypeBaseUrl: BaseUrl };
type BuiltInView = {
  directory: string;
  columns: Property[];
  metrics?: Metric[];
  detail: string;
  highlights: Property[];
  schedules?: Schedules;
  related?: Lookup;
};

const urls = (fields: Property[]) =>
  fields.map((field) => field.propertyTypeBaseUrl);
const flightBoard: Lookup = {
  typeBaseUrl: types.flight.entityTypeBaseUrl,
  direction: "incoming",
  columns: urls([
    properties.flightNumber,
    properties.flightDate,
    properties.flightStatus,
    properties.flightType,
  ]),
};

const layouts = new Map<BaseUrl, BuiltInView>([
  [
    types.company.entityTypeBaseUrl,
    {
      directory: "Company directory",
      columns: [
        properties.companyNumber,
        blockProtocolPropertyTypes.description,
      ],
      detail: "Company profile",
      highlights: [
        properties.companyNumber,
        blockProtocolPropertyTypes.description,
      ],
    },
  ],
  [
    types.airport.entityTypeBaseUrl,
    {
      directory: "Airport directory",
      columns: [
        properties.city,
        properties.iataCode,
        properties.icaoCode,
        properties.timezone,
      ],
      detail: "Airport and flights",
      highlights: [
        properties.city,
        properties.iataCode,
        properties.icaoCode,
        properties.timezone,
      ],
      related: flightBoard,
    },
  ],
  [
    types.airline.entityTypeBaseUrl,
    {
      directory: "Airline codes",
      columns: [properties.iataCode, properties.icaoCode],
      detail: "Airline and flights",
      highlights: [properties.iataCode, properties.icaoCode],
      related: flightBoard,
    },
  ],
  [
    types.flight.entityTypeBaseUrl,
    {
      directory: "Flight board",
      columns: [
        properties.flightNumber,
        properties.flightDate,
        properties.flightStatus,
        properties.flightType,
      ],
      detail: "Flight and airports",
      highlights: [
        properties.flightNumber,
        properties.flightDate,
        properties.flightStatus,
        properties.flightType,
      ],
      related: {
        typeBaseUrl: types.airport.entityTypeBaseUrl,
        direction: "outgoing",
        columns: urls([
          properties.iataCode,
          properties.city,
          properties.timezone,
        ]),
      },
    },
  ],
  [
    types.academicPaper.entityTypeBaseUrl,
    {
      directory: "Paper index",
      columns: [
        properties.publicationYear,
        properties.doi,
        properties.methodology,
      ],
      detail: "Research summary",
      highlights: [
        properties.publicationYear,
        properties.doi,
        properties.summary,
        properties.finding,
      ],
    },
  ],
  [
    types.studyRecord.entityTypeBaseUrl,
    {
      directory: "Study enrollment",
      columns: [
        properties.status,
        properties.studyType,
        properties.trialPhase,
        properties.estimatedEnrollment,
        properties.actualEnrollment,
      ],
      metrics: [
        { operation: "count" },
        {
          operation: "sum",
          property: properties.estimatedEnrollment.propertyTypeBaseUrl,
          label: "Planned enrollment",
        },
        {
          operation: "sum",
          property: properties.actualEnrollment.propertyTypeBaseUrl,
          label: "Actual enrollment",
        },
      ],
      detail: "Study progress",
      highlights: [
        properties.status,
        properties.trialPhase,
        properties.actualStudyStartDate,
        properties.estimatedEnrollment,
        properties.actualEnrollment,
      ],
    },
  ],
  [
    types.purchaseOrder.entityTypeBaseUrl,
    {
      directory: "Purchase orders",
      columns: [
        properties.orderDate,
        properties.purchasingOrganization,
        properties.currencyCode,
      ],
      detail: "Order and line items",
      highlights: [
        properties.purchaseOrderNumber,
        properties.orderDate,
        properties.purchasingOrganization,
        properties.currencyCode,
      ],
      related: {
        typeBaseUrl: types.purchaseOrderItem.entityTypeBaseUrl,
        direction: "outgoing",
        columns: urls([
          properties.itemNumber,
          properties.orderQuantity,
          properties.unitOfMeasure,
          properties.netValue,
        ]),
      },
    },
  ],
  [
    types.salesOrder.entityTypeBaseUrl,
    {
      directory: "Sales orders",
      columns: [
        properties.orderDate,
        properties.requestedDeliveryDate,
        properties.netValue,
      ],
      detail: "Order and line items",
      highlights: [
        properties.salesOrderNumber,
        properties.orderDate,
        properties.requestedDeliveryDate,
        properties.netValue,
        properties.currencyCode,
      ],
      related: {
        typeBaseUrl: types.salesOrderItem.entityTypeBaseUrl,
        direction: "outgoing",
        columns: urls([
          properties.itemNumber,
          properties.orderQuantity,
          properties.netValue,
        ]),
      },
    },
  ],
  [
    types.shipment.entityTypeBaseUrl,
    {
      directory: "Shipments",
      columns: [
        properties.actualDepartureDate,
        properties.plannedShipmentEndDate,
        properties.actualShipmentEndDate,
        properties.route,
      ],
      detail: "Shipment and deliveries",
      highlights: [
        properties.shipmentNumber,
        properties.actualDepartureDate,
        properties.plannedShipmentEndDate,
        properties.actualShipmentEndDate,
        properties.route,
      ],
      schedules: {
        [properties.actualDepartureDate.propertyTypeBaseUrl]: {
          property: properties.plannedGoodsIssueDate.propertyTypeBaseUrl,
          linked: true,
        },
        [properties.plannedShipmentEndDate.propertyTypeBaseUrl]: {
          property: properties.plannedShipmentEndDate.propertyTypeBaseUrl,
        },
        [properties.actualShipmentEndDate.propertyTypeBaseUrl]: {
          property: properties.plannedShipmentEndDate.propertyTypeBaseUrl,
        },
      },
      related: {
        typeBaseUrl: types.delivery.entityTypeBaseUrl,
        direction: "outgoing",
        through: {
          typeBaseUrl: types.shipmentItem.entityTypeBaseUrl,
          direction: "outgoing",
        },
        columns: urls([
          properties.scheduledDeliveryDate,
          properties.plannedGoodsIssueDate,
          properties.actualGoodsIssueDate,
        ]),
        columnSchedules: {
          [properties.scheduledDeliveryDate.propertyTypeBaseUrl]: {
            property: properties.scheduledDeliveryDate.propertyTypeBaseUrl,
          },
          [properties.actualGoodsIssueDate.propertyTypeBaseUrl]: {
            property: properties.plannedGoodsIssueDate.propertyTypeBaseUrl,
          },
        },
      },
    },
  ],
]);

// Use the same stable ID as a stored view so links survive the first shared edit.
export const builtInViews = (target: ViewTarget): View[] => {
  const typeBaseUrl = target.type.metadata.recordId.baseUrl;
  if (
    process.env.NODE_ENV === "production" &&
    [
      types.airport.entityTypeBaseUrl,
      types.airline.entityTypeBaseUrl,
      types.flight.entityTypeBaseUrl,
      types.studyRecord.entityTypeBaseUrl,
    ].some((devType) => devType === typeBaseUrl)
  ) {
    return [];
  }
  const definition = layouts.get(typeBaseUrl);
  if (!definition) {
    return [];
  }
  const directory = target.kind === "type";
  return [
    {
      ...target,
      id: viewId(target).entityUuid,
      name: directory ? definition.directory : definition.detail,
      isDefault: true,
      layout: directory
        ? {
            fields: [],
            lookup: {
              typeBaseUrl,
              direction: "instances",
              columns: urls(definition.columns),
              metrics: definition.metrics,
            },
          }
        : {
            fields: urls(definition.highlights),
            fieldSchedules: definition.schedules,
            lookup: definition.related,
          },
    },
  ];
};
