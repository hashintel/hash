/**
 * Seeds a made-up drinks manufacturer into the existing `example-org` web, to
 * try out the supply chain views in development: supplier shipments to its
 * plant, and a week of customer orders.
 *
 * Run with (graph + API must be running and migrated):
 *
 *   yarn workspace @apps/hash-api dev:seed-shipments
 *
 * Dates fall in the week of the run. Shipment S-184, a sugar delivery, was
 * planned for Monday and is then moved to Thursday, while 12 orders
 * are due between Monday and Friday. The script does nothing if S-184
 * already exists in the web.
 *
 * The other shipments cover the rest of the date statuses: a planned date that
 * moved earlier, shipments that left and arrived early, late and on schedule,
 * and one that should have arrived but has no actual date.
 */

import { createGraphClient } from "@local/hash-backend-utils/create-graph-client";
import { getRequiredEnv } from "@local/hash-backend-utils/environment";
import { queryEntities } from "@local/hash-graph-sdk/entity";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import {
  blockProtocolDataTypes,
  blockProtocolPropertyTypes,
  systemDataTypes,
  systemEntityTypes as types,
  systemLinkEntityTypes as links,
  systemPropertyTypes as properties,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import {
  createEntity,
  getLatestEntityById,
} from "../graph/knowledge/primitive/entity";
import { getOrgByShortname } from "../graph/knowledge/system-types/org";
import { getUser } from "../graph/knowledge/system-types/user";
import { logger } from "../logger";

import type {
  BaseUrl,
  EntityId,
  MachineId,
  PropertyValueWithMetadata,
  ProvidedEntityEditionProvenance,
  VersionedUrl,
} from "@blockprotocol/type-system";

type Property = { propertyTypeBaseUrl: BaseUrl };
type Value = [Property, PropertyValueWithMetadata];
type Link = [{ linkEntityTypeId: VersionedUrl }, EntityId];

const value =
  (dataTypeId: VersionedUrl) =>
  (property: Property, content: string | number): Value => [
    property,
    { value: content, metadata: { dataTypeId } },
  ];
const text = value(blockProtocolDataTypes.text.dataTypeId);
const euros = value(systemDataTypes.eur.dataTypeId);
const units = value(systemDataTypes.unit.dataTypeId);
const kilograms = value(systemDataTypes.kilograms.dataTypeId);
const tonnes = value(systemDataTypes.metricTonnes.dataTypeId);
const dateValue = value(systemDataTypes.date.dataTypeId);

/** A date in the week of the run, in days from Monday. */
const day = (property: Property, daysFromMonday: number): Value => {
  const date = new Date();
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday + daysFromMonday);
  return dateValue(property, date.toISOString().slice(0, 10));
};

const bottlesPerPallet = 1_728;

const drinks = {
  cola: { name: "Cola 500 ml PET", number: "MAT-A0001", price: 0.4 },
  orange: { name: "Orange 500 ml PET", number: "MAT-A0002", price: 0.4 },
  lemonade: { name: "Lemonade 500 ml PET", number: "MAT-A0003", price: 0.4 },
  sugarFree: {
    name: "Cola Zero Sugar 500 ml PET",
    number: "MAT-A0020",
    price: 0.4,
  },
};

const customers = {
  mainkauf: {
    name: "Mainkauf Lebensmittel GmbH",
    number: "CUST00001",
    city: "Frankfurt",
  },
  northgate: {
    name: "Northgate Wholesale Ltd",
    number: "CUST00002",
    city: "Manchester",
  },
  harborview: {
    name: "Harborview Beverage Distributors Inc.",
    number: "CUST00003",
    city: "Newark",
  },
  taunus: {
    name: "Taunus Getränkelogistik GmbH",
    number: "CUST00004",
    city: "Frankfurt",
  },
};

type Order = {
  customer: keyof typeof customers;
  drink: keyof typeof drinks;
  pallets: number;
  /** Days from Monday. */
  due: number;
};

const orders: Order[] = [
  { customer: "mainkauf", drink: "cola", pallets: 78, due: 0 },
  { customer: "northgate", drink: "lemonade", pallets: 52, due: 0 },
  { customer: "taunus", drink: "cola", pallets: 104, due: 1 },
  { customer: "harborview", drink: "orange", pallets: 78, due: 1 },
  { customer: "mainkauf", drink: "sugarFree", pallets: 78, due: 1 },
  { customer: "northgate", drink: "cola", pallets: 104, due: 2 },
  { customer: "taunus", drink: "lemonade", pallets: 52, due: 2 },
  { customer: "harborview", drink: "sugarFree", pallets: 104, due: 2 },
  { customer: "mainkauf", drink: "orange", pallets: 78, due: 3 },
  { customer: "northgate", drink: "cola", pallets: 78, due: 3 },
  { customer: "taunus", drink: "sugarFree", pallets: 52, due: 4 },
  { customer: "harborview", drink: "cola", pallets: 78, due: 4 },
];

type Shipment = {
  number: string;
  supplier: string;
  material: { name: string; number: string };
  quantity: Value;
  /** Days from Monday. */
  departed?: number;
  planned: number;
  /** The new day, if the delivery has been rescheduled. */
  rescheduled?: number;
  arrived?: number;
};

const shipments: Shipment[] = [
  {
    number: "S-184",
    supplier: "Rheintal Beverage Supply GmbH",
    material: { name: "White sugar EC2, bulk", number: "MAT-R0005" },
    quantity: tonnes(properties.deliveredQuantity, 25),
    planned: 0,
    rescheduled: 3,
  },
  {
    number: "7000000001",
    supplier: "Neckar Industriegase GmbH",
    material: { name: "Liquid CO2, food grade", number: "MAT-R0003" },
    quantity: tonnes(properties.deliveredQuantity, 18),
    departed: -4,
    planned: -3,
    arrived: -3,
  },
  {
    number: "7000000002",
    supplier: "Donau Preform GmbH",
    material: { name: "PET preforms, 500 ml", number: "MAT-R0014" },
    quantity: units(properties.deliveredQuantity, 260_000),
    departed: -6,
    planned: -4,
    arrived: -5,
  },
  {
    number: "7000000003",
    supplier: "Bodensee Packaging GmbH",
    material: { name: "Shrink film, 24-pack", number: "MAT-R0015" },
    quantity: kilograms(properties.deliveredQuantity, 900),
    departed: -4,
    planned: -4,
    arrived: -2,
  },
  {
    number: "7000000004",
    supplier: "Alpenrohstoff Ingredients AG",
    material: { name: "Caramel colour E150d", number: "MAT-R0008" },
    quantity: kilograms(properties.deliveredQuantity, 1_200),
    planned: 4,
    rescheduled: 3,
  },
  {
    number: "7000000005",
    supplier: "Isar Cleaning Supplies GmbH",
    material: { name: "Bottle rinse concentrate", number: "MAT-R0019" },
    quantity: kilograms(properties.deliveredQuantity, 800),
    departed: -4,
    planned: -3,
  },
  {
    number: "7000000006",
    supplier: "Zoetmeer Sweeteners B.V.",
    material: { name: "Sweetener blend, Asp/Ace-K", number: "MAT-R0025" },
    quantity: kilograms(properties.deliveredQuantity, 500),
    planned: 7,
  },
  {
    number: "7000000009",
    supplier: "Pennine Closures & Labels Ltd",
    material: { name: "Wrap-around labels, cola 500 ml", number: "MAT-R0011" },
    quantity: units(properties.deliveredQuantity, 600_000),
    planned: 10,
  },
];

const seedShipments = async () => {
  const graphApi = createGraphClient(logger, {
    host: getRequiredEnv("HASH_GRAPH_HTTP_HOST"),
    port: Number.parseInt(getRequiredEnv("HASH_GRAPH_HTTP_PORT"), 10),
  });
  const provenance: ProvidedEntityEditionProvenance = {
    actorType: "user",
    origin: { type: "api" },
  };
  const context = { graphApi, provenance };
  const botAuthentication = {
    actorId: (await graphApi.getOrCreateSystemMachine("h")) as MachineId,
  };

  const org = await getOrgByShortname(context, botAuthentication, {
    shortname: "example-org",
  });
  const alice = await getUser(context, botAuthentication, {
    shortname: "alice",
  });
  if (!org || !alice) {
    throw new Error(
      'Org "example-org" or user "alice" not found — run the dev environment, which seeds both, before seeding shipments.',
    );
  }
  const { webId } = org;
  const authentication = { actorId: alice.accountId };

  const { entities: existing } = await queryEntities(
    { graphApi },
    authentication,
    {
      filter: {
        all: [
          { equal: [{ path: ["webId"] }, { parameter: webId }] },
          { equal: [{ path: ["archived"] }, { parameter: false }] },
          {
            equal: [
              { path: ["type", "baseUrl"] },
              { parameter: types.shipment.entityTypeBaseUrl },
            ],
          },
          {
            equal: [
              {
                path: [
                  "properties",
                  properties.shipmentNumber.propertyTypeBaseUrl,
                ],
              },
              { parameter: "S-184" },
            ],
          },
        ],
      },
      temporalAxes: currentTimeInstantTemporalAxes,
      includeDrafts: false,
      includePermissions: false,
      limit: 1,
    },
  );
  if (existing.length > 0) {
    logger.info("Sample shipments already exist; nothing to do.");
    return;
  }

  const create = async (
    type: { entityTypeId: VersionedUrl },
    values: Value[],
    outgoing: Link[] = [],
  ): Promise<EntityId> => {
    const entity = await createEntity(context, authentication, {
      webId,
      entityTypeIds: [type.entityTypeId],
      properties: {
        value: Object.fromEntries(
          values.map(([property, content]) => [
            property.propertyTypeBaseUrl,
            content,
          ]),
        ),
      },
      outgoingLinks: outgoing.map(([link, rightEntityId]) => ({
        webId,
        entityTypeIds: [link.linkEntityTypeId],
        properties: { value: {} },
        linkData: { rightEntityId },
      })),
    });
    return entity.metadata.recordId.entityId;
  };

  const update = async (entityId: EntityId, values: Value[]) => {
    const entity = await getLatestEntityById(context, authentication, {
      entityId,
    });
    await entity.patch(graphApi, authentication, {
      provenance,
      propertyPatches: values.map(([property, content]) => ({
        op: "replace",
        path: [property.propertyTypeBaseUrl],
        property: content,
      })),
    });
  };

  const { name } = blockProtocolPropertyTypes;
  const createMaterial = (material: { name: string; number: string }) =>
    create(types.material, [
      text(name, material.name),
      text(properties.materialNumber, material.number),
    ]);

  const plant = await create(types.site, [
    text(name, "Stuttgart Bottling Plant"),
    text(properties.siteCode, "1000"),
    text(properties.city, "Stuttgart"),
  ]);

  const drinkIds = new Map<string, EntityId>();
  for (const [key, drink] of Object.entries(drinks)) {
    drinkIds.set(key, await createMaterial(drink));
  }
  const customerIds = new Map<string, EntityId>();
  for (const [key, customer] of Object.entries(customers)) {
    customerIds.set(
      key,
      await create(types.customer, [
        text(name, customer.name),
        text(properties.customerNumber, customer.number),
        text(properties.city, customer.city),
      ]),
    );
  }

  for (const [index, order] of orders.entries()) {
    const quantity = order.pallets * bottlesPerPallet;
    const net = Math.round(quantity * drinks[order.drink].price * 100) / 100;
    const item = await create(
      types.salesOrderItem,
      [
        text(properties.itemNumber, "10"),
        units(properties.orderQuantity, quantity),
        euros(properties.netValue, net),
      ],
      [
        [links.hasMaterial, drinkIds.get(order.drink)!],
        [links.locatedAt, plant],
      ],
    );
    await create(
      types.salesOrder,
      [
        text(properties.salesOrderNumber, String(1_000_000_001 + index)),
        day(properties.orderDate, -7),
        day(properties.requestedDeliveryDate, order.due),
        euros(properties.netValue, net),
        text(properties.currencyCode, "EUR"),
      ],
      [
        [links.hasCustomer, customerIds.get(order.customer)!],
        [links.hasLineItem, item],
      ],
    );
  }

  for (const shipment of shipments) {
    const { departed, planned, rescheduled, arrived } = shipment;
    const material = await createMaterial(shipment.material);
    const item = await create(
      types.deliveryItem,
      [text(properties.itemNumber, "10"), shipment.quantity],
      [
        [links.hasMaterial, material],
        [links.locatedAt, plant],
      ],
    );
    const delivery = await create(
      types.delivery,
      [
        text(properties.deliveryNumber, `DEL-${shipment.number}`),
        day(properties.scheduledDeliveryDate, planned),
        day(properties.plannedGoodsIssueDate, planned - 1),
        ...(departed === undefined
          ? []
          : [day(properties.actualGoodsIssueDate, departed)]),
      ],
      [[links.hasLineItem, item]],
    );
    if (rescheduled !== undefined) {
      await update(delivery, [
        day(properties.scheduledDeliveryDate, rescheduled),
        day(properties.plannedGoodsIssueDate, rescheduled - 1),
      ]);
    }
    const shipmentItem = await create(
      types.shipmentItem,
      [
        text(properties.shipmentItemNumber, "1"),
        text(properties.deliveryNumber, `DEL-${shipment.number}`),
      ],
      [[links.transports, delivery]],
    );
    const shipmentId = await create(
      types.shipment,
      [
        text(properties.shipmentNumber, shipment.number),
        text(properties.route, `${shipment.supplier} – Stuttgart plant`),
        day(properties.plannedShipmentEndDate, planned),
        ...(departed === undefined
          ? []
          : [day(properties.actualDepartureDate, departed)]),
        ...(arrived === undefined
          ? []
          : [day(properties.actualShipmentEndDate, arrived)]),
      ],
      [[links.hasLineItem, shipmentItem]],
    );
    if (rescheduled !== undefined) {
      await update(shipmentId, [
        day(properties.plannedShipmentEndDate, rescheduled),
      ]);
    }
  }

  logger.info(
    `Created ${orders.length} sales orders and ${shipments.length} shipments in the "example-org" web.`,
  );
};

await seedShipments();
