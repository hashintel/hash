import { describe, expect, test } from "vitest";

import {
  canonicalizePetrinautIds,
  checkEntityNames,
  createJsonDocHandle,
  createPetrinaut,
  entityLabel,
  isPetrinautId,
  type SDCPN,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import { supplyChainWithDisruption } from "@hashintel/petrinaut-core/examples";

import {
  decodeTypeElementDirectiveId,
  directiveLabelMaxLength,
  referenceDirectiveFormatter,
  typeElementDirectiveId,
} from "../../../contracts/hosts/petrinaut/references";
import { createTestEditorApi } from "../../ui/testing/create-test-editor-api";
import { netElementReferences } from "./net-element-references";

import type { TriggerAdapter, TriggerItem } from "@assistant-ui/react";

const id = toPetrinautId;

type Net = SDCPN;
type Component = NonNullable<Net["components"]>[number];
type Place = Net["places"][number];
type Type = Net["types"][number];

const place = (placeId: string, name: string, title?: string): Place => ({
  id: id(placeId),
  name,
  ...(title === undefined ? {} : { title }),
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const type = (
  typeId: string,
  name: string,
  elementNames: readonly string[],
  title?: string,
): Type => ({
  id: id(typeId),
  name,
  ...(title === undefined ? {} : { title }),
  iconSlug: "circle",
  displayColor: "#000000",
  elements: elementNames.map((elementName) => ({
    id: id(`${typeId}-${elementName}`),
    name: elementName,
    type: "real" as const,
  })),
});

const emptyNet = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
} satisfies Omit<Component, "id" | "name">;

/** A component holding an inlet and a fluid type with a rate. */
const component = (
  componentId: string,
  name: string,
  title?: string,
): Component => ({
  ...emptyNet,
  id: id(componentId),
  name,
  ...(title === undefined ? {} : { title }),
  places: [place(`${componentId}-inlet`, "Inlet")],
  types: [type(`${componentId}-fluid`, "Fluid", ["rate"])],
});

/** The supply chain example as it is stored, with a station component of its own. */
const stationNet = (): Net => {
  const net = canonicalizePetrinautIds(
    structuredClone(supplyChainWithDisruption.petriNetDefinition),
  );
  const rawMaterials = net.places.find(({ name }) => name === "RawMaterials");
  if (!rawMaterials) throw new Error("The example has no RawMaterials place.");
  return {
    ...net,
    // One titled constraint, and one without a name, which is not offered.
    constraints: [
      {
        id: id("capacity-limit"),
        name: "capacity_limit",
        title: "Capacity limit",
        expression: "RawMaterials >= 0",
      },
      { id: id("unnamed-constraint"), name: "", expression: "true" },
    ],
    components: [
      {
        ...emptyNet,
        id: id("station"),
        name: "Station",
        // The root net has a place of this name as well.
        places: [
          { ...place("station-intake", "RawMaterials"), isPort: true },
          place("station-unnamed", ""),
        ],
        transitions: [
          {
            id: id("station-serve"),
            name: "ServeFast",
            title: "Serve [fast]",
            inputArcs: [
              {
                endpoint: { kind: "place", placeId: id("station-intake") },
                weight: 1,
                type: "standard",
              },
            ],
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          },
        ],
        types: [type("station-job", "Job", ["cost"])],
        differentialEquations: [
          {
            id: id("station-wear"),
            name: "Wear",
            colorId: id("station-job"),
            code: "",
            arity: 1,
          },
        ],
        parameters: [
          {
            id: id("station-rate"),
            name: "service_rate",
            title: "Service rate",
            type: "real",
            defaultValue: "1",
          },
        ],
      },
    ],
    componentInstances: [
      {
        id: id("station-one"),
        name: "StationOne",
        component: { id: id("station") },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
    // A fusion has no name, so it is not offered.
    fusions: [
      {
        id: id("intake-fusion"),
        members: [
          { kind: "place", placeId: rawMaterials.id },
          {
            kind: "componentPort",
            componentInstanceId: id("station-one"),
            portPlaceId: id("station-intake"),
          },
        ],
      },
    ],
  };
};

const allItems = (adapter: TriggerAdapter): readonly TriggerItem[] =>
  adapter.search?.("") ?? [];

/** A type element's item id, under the type that holds it. */
const typeElementId = (typeId: string, elementName: string) =>
  typeElementDirectiveId(id(typeId), id(`${typeId}-${elementName}`));

describe("netElementReferences", () => {
  test("offers every named element of the stored net by its kind, stored ID and label, and no arc, fusion or unnamed element", () => {
    const net = stationNet();
    const items = allItems(netElementReferences(net));
    const rows = (
      kind: string,
      elements: readonly { id: string; name: string; title?: string }[],
    ) => elements.map((element) => [kind, element.id, entityLabel(element)]);

    const expected = [
      ...rows("place", net.places),
      ...rows("transition", net.transitions),
      ...rows("type", net.types),
      ...net.types.flatMap(({ id: typeId, elements }) =>
        elements.map((element) => [
          "typeElement",
          typeElementDirectiveId(typeId, element.id),
          entityLabel(element),
        ]),
      ),
      ...rows("differentialEquation", net.differentialEquations),
      ...rows("parameter", net.parameters),
      ...rows("scenario", net.scenarios ?? []),
      ...rows("metric", net.metrics ?? []),
      ["constraint", id("capacity-limit"), "Capacity limit"],
      ["componentInstance", id("station-one"), "StationOne"],
      ["component", id("station"), "Station"],
      ["place", id("station-intake"), "RawMaterials"],
      ["transition", id("station-serve"), "Serve [fast]"],
      ["type", id("station-job"), "Job"],
      ["typeElement", typeElementId("station-job", "cost"), "cost"],
      ["differentialEquation", id("station-wear"), "Wear"],
      ["parameter", id("station-rate"), "Service rate"],
    ];
    // The example's transitions are titled, so the labels are not all names.
    expect(net.transitions.some(({ title }) => title !== undefined)).toBe(true);
    expect(
      items.map(({ type: kind, id: itemId, label }) => [kind, itemId, label]),
    ).toEqual(expect.arrayContaining(expected));
    expect(items).toHaveLength(expected.length);
    expect(new Set(items.map(({ type: kind }) => kind))).toEqual(
      new Set([
        "place",
        "transition",
        "componentInstance",
        "type",
        "typeElement",
        "differentialEquation",
        "parameter",
        "scenario",
        "metric",
        "constraint",
        "component",
      ]),
    );
    // Every id is what the net stores; a type element's names its type too.
    for (const item of items) {
      const stored =
        item.type === "typeElement"
          ? decodeTypeElementDirectiveId(item.id)
          : { id: item.id, typeId: undefined };
      expect(isPetrinautId(stored.id)).toBe(true);
      expect(stored.typeId === undefined || isPetrinautId(stored.typeId)).toBe(
        true,
      );
    }
    expect(
      items
        .filter(({ type: kind }) => kind === "typeElement")
        .every(
          ({ id: itemId }) =>
            decodeTypeElementDirectiveId(itemId).typeId !== undefined,
        ),
    ).toBe(true);
    expect(items.some(({ type: kind }) => kind === "arc")).toBe(false);
    expect(items.some(({ type: kind }) => kind === "fusion")).toBe(false);
    expect(items.map(({ id: itemId }) => itemId)).not.toContain(
      id("station-unnamed"),
    );
    expect(items.map(({ id: itemId }) => itemId)).not.toContain(
      id("unnamed-constraint"),
    );
    expect(items.every(({ label }) => label.length > 0)).toBe(true);
  });

  test("keeps elements of the same name apart by kind and ID, and says what holds each", () => {
    const net = stationNet();
    const adapter = netElementReferences(net);
    const rootRawMaterials = net.places.find(
      ({ name }) => name === "RawMaterials",
    );

    expect(adapter.search?.("RawMaterials")).toEqual([
      { id: rootRawMaterials?.id, type: "place", label: "RawMaterials" },
      {
        id: id("station-intake"),
        type: "place",
        label: "RawMaterials",
        description: "Station",
      },
    ]);
    const costs = adapter
      .search?.("cost")
      .filter(({ label }) => label === "cost");
    expect(costs?.map(({ description }) => description)).toEqual([
      "Shipment",
      "Production batch",
      "Station › Job",
    ]);
    expect(new Set(costs?.map(({ id: itemId }) => itemId)).size).toBe(3);
  });

  test("matches a query anywhere in a label or a name, in any case, and every element without one", () => {
    const adapter = netElementReferences(stationNet());
    const items = allItems(adapter);

    expect(adapter.search?.("SUPPLIER a").map(({ label }) => label)).toEqual(
      items
        .filter(({ label }) => label.toLowerCase().includes("supplier a"))
        .map(({ label }) => label),
    );
    expect(adapter.search?.("supplier a").length).toBeGreaterThan(0);
    // A titled element is found by its title and by its name alike.
    const serve = [
      {
        id: id("station-serve"),
        type: "transition",
        label: "Serve [fast]",
        description: "Station",
      },
    ];
    expect(adapter.search?.("serve [FAST]")).toEqual(serve);
    expect(adapter.search?.("servefast")).toEqual(serve);
    expect(
      adapter.search?.("service_RATE").map(({ id: itemId }) => itemId),
    ).toEqual([id("station-rate")]);
    expect(adapter.search?.("no such element")).toEqual([]);
    // More than any list cut short would show.
    expect(items.length).toBeGreaterThan(100);
    expect(adapter.categories()).toEqual([]);
  });

  test("reads the net the editor holds after an edit", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({ id: "station", initial: stationNet() }),
    });
    const api = createTestEditorApi(instance);
    expect(
      netElementReferences(api.document.net.get()).search?.("LoadingDock"),
    ).toEqual([]);

    const intake = (label: string) => [
      {
        id: id("station-intake"),
        type: "place",
        label,
        description: "Station",
      },
    ];
    const edit = (update: { name?: string; title?: string }) =>
      api.document.edit.updatePlace({
        placeId: id("station-intake"),
        update,
        targetComponentId: id("station"),
      });

    expect(edit({ name: "LoadingDock" }).applied).toBe(true);
    const after = netElementReferences(api.document.net.get());
    expect(after.search?.("LoadingDock")).toEqual(intake("LoadingDock"));
    expect(
      after.search?.("RawMaterials").map(({ id: itemId }) => itemId),
    ).not.toContain(id("station-intake"));

    // A title becomes the label; the name still finds it, under the same ID.
    expect(edit({ title: "Loading dock" }).applied).toBe(true);
    const afterTitle = netElementReferences(api.document.net.get());
    expect(afterTitle.search?.("Loading dock")).toEqual(intake("Loading dock"));
    expect(afterTitle.search?.("LoadingDock")).toEqual(intake("Loading dock"));
  });

  test("names each element's name where rows of one kind, label and holder would otherwise read alike", () => {
    const adapter = netElementReferences({
      ...emptyNet,
      places: [
        place("front-queue", "FrontQueue", "Queue"),
        place("back-queue", "BackQueue", "Queue"),
        place("queue", "Queue"),
        place("waiting", "Waiting", "Queue time"),
      ],
      transitions: [
        {
          id: id("queue-transition"),
          name: "QueueUp",
          title: "Queue",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
      components: [
        {
          ...emptyNet,
          id: id("station"),
          name: "Station",
          title: "Service station",
          places: [
            place("station-front", "FrontQueue", "Queue"),
            place("station-back", "BackQueue", "Queue"),
          ],
        },
      ],
    });
    const queue = (placeId: string, description?: string) => ({
      id: id(placeId),
      type: "place",
      label: "Queue",
      ...(description === undefined ? {} : { description }),
    });

    expect(adapter.search?.("queue")).toEqual([
      queue("front-queue", "FrontQueue"),
      queue("back-queue", "BackQueue"),
      queue("queue", "Queue"),
      { id: id("waiting"), type: "place", label: "Queue time" },
      // Its kind already tells it apart.
      { id: id("queue-transition"), type: "transition", label: "Queue" },
      queue("station-front", "Service station · FrontQueue"),
      queue("station-back", "Service station · BackQueue"),
    ]);
  });

  test("names what holds an element by its code names where rows would read alike under the titles of their holders", () => {
    const net: Net = {
      ...emptyNet,
      types: [
        type("customer-a", "CustomerA", ["cost"], "Customer"),
        type("customer-b", "CustomerB", ["cost"], "Customer"),
        type("order", "Order", ["cost"]),
      ],
      components: [
        component("pump-a", "PumpA", "Pump"),
        component("pump-b", "PumpB", "Pump"),
        component("tank", "Tank", "Tank"),
      ],
    };
    // Every name is valid and unique where it is held.
    expect(checkEntityNames(net)).toEqual([]);
    const adapter = netElementReferences(net);
    const described = (query: string) =>
      adapter
        .search?.(query)
        .map(({ id: itemId, description }) => [itemId, description]);

    expect(described("inlet")).toEqual([
      [id("pump-a-inlet"), "PumpA · Inlet"],
      [id("pump-b-inlet"), "PumpB · Inlet"],
      // Its holder's title already tells it apart.
      [id("tank-inlet"), "Tank"],
    ]);
    expect(described("cost")).toEqual([
      [typeElementId("customer-a", "cost"), "CustomerA · cost"],
      [typeElementId("customer-b", "cost"), "CustomerB · cost"],
      [typeElementId("order", "cost"), "Order"],
    ]);
    expect(described("rate")).toEqual([
      [typeElementId("pump-a-fluid", "rate"), "PumpA › Fluid · rate"],
      [typeElementId("pump-b-fluid", "rate"), "PumpB › Fluid · rate"],
      [typeElementId("tank-fluid", "rate"), "Tank › Fluid"],
    ]);
    // The holders themselves read apart by their names.
    expect(described("customer")).toEqual([
      [id("customer-a"), "CustomerA"],
      [id("customer-b"), "CustomerB"],
    ]);
    expect(described("pump")).toEqual([
      [id("pump-a"), "PumpA"],
      [id("pump-b"), "PumpB"],
    ]);
    // No two rows read alike.
    const rows = allItems(adapter).map(({ type: kind, label, description }) =>
      JSON.stringify([kind, label, description]),
    );
    expect(new Set(rows).size).toBe(rows.length);
  });

  test("keeps promoting descriptions across cascading collisions until no distinguishable rows read alike, leaving bystanders untouched", () => {
    const net: Net = {
      ...emptyNet,
      components: [
        component("pump-a", "PumpA", "Pump"),
        component("pump-b", "PumpB", "Pump"),
        component("pump-c", "PumpC", "Pump · Inlet"),
        component("pump-d", "PumpD", "Pump · Inlet · Inlet"),
        component("pump-e", "PumpE", "Pump · Inlet · Inlet · Inlet"),
        component("tank", "Tank", "Tank"),
      ],
    };
    expect(checkEntityNames(net)).toEqual([]);
    const adapter = netElementReferences(net);
    const inlets = adapter
      .search?.("Inlet")
      .filter(({ type: kind }) => kind === "place")
      .map(({ id: itemId, description }) => [itemId, description]);

    expect(inlets).toEqual([
      [id("pump-a-inlet"), "PumpA · Inlet"],
      [id("pump-b-inlet"), "PumpB · Inlet"],
      [id("pump-c-inlet"), "PumpC · Inlet"],
      [id("pump-d-inlet"), "PumpD · Inlet"],
      [id("pump-e-inlet"), "Pump · Inlet · Inlet · Inlet · Inlet"],
      [id("tank-inlet"), "Tank"],
    ]);
    const rows = allItems(adapter).map(({ type: kind, label, description }) =>
      JSON.stringify([kind, label, description]),
    );
    expect(new Set(rows).size).toBe(rows.length);
  });

  test("hints at a long holder title by its ends, alike for all it holds, never splitting a character, and keeps labels, IDs and search whole", () => {
    const title = (middle: string) =>
      `Cooling station of block ${middle.repeat(30)}of the east wing`;
    const net = {
      ...emptyNet,
      components: [component("cooling", "Cooling", title("north "))],
    };
    const adapter = netElementReferences(net);
    const items = allItems(adapter);
    const hint = "Cooling station of block…f the east wing";

    expect(hint).toHaveLength(40);
    expect(items).toEqual([
      { id: id("cooling"), type: "component", label: title("north ") },
      {
        id: id("cooling-inlet"),
        type: "place",
        label: "Inlet",
        description: hint,
      },
      {
        id: id("cooling-fluid"),
        type: "type",
        label: "Fluid",
        description: hint,
      },
      {
        id: typeElementId("cooling-fluid", "rate"),
        type: "typeElement",
        label: "rate",
        description: `${hint} › Fluid`,
      },
    ]);
    // The whole title still finds its component, anywhere in it.
    expect(adapter.search?.(title("north "))).toEqual([items[0]]);
    expect(
      adapter.search?.("NORTH NORTH north").map(({ id: itemId }) => itemId),
    ).toEqual([id("cooling")]);
    // Only the title's ends make the hint: what lies between is not read into it.
    const longer = allItems(
      netElementReferences({
        ...emptyNet,
        components: [component("cooling", "Cooling", title("south-by-west "))],
      }),
    );
    expect(longer.slice(1)).toEqual(items.slice(1));

    // A character outside the BMP where the hint's head or tail is cut stays whole.
    const astral = "😀";
    const astralTitle = `${"a".repeat(23)}${astral}${"b".repeat(30)}${astral}${"c".repeat(14)}`;
    const [, inlet] = allItems(
      netElementReferences({
        ...emptyNet,
        components: [component("cooling", "Cooling", astralTitle)],
      }),
    );
    expect(inlet?.description?.isWellFormed()).toBe(true);
    expect(inlet?.description).toBe(`${"a".repeat(23)}…${"c".repeat(14)}`);
  });

  test("still offers rows that read alike even by their holders' hinted names, each under its own ID", () => {
    // Alike at both ends, apart only in the middle.
    const longName = (middle: string) =>
      `${"Pump".repeat(7)}${middle}${"Unit".repeat(5)}`;
    const longTitle = (middle: string) =>
      `${"pump ".repeat(6)}${middle}${" unit".repeat(4)}`;
    const net = {
      ...emptyNet,
      components: [
        component("pump-a", longName("Alpha"), longTitle("alpha")),
        component("pump-b", longName("Bravo"), longTitle("bravo")),
      ],
    };
    // A valid name is short enough to show whole, so only names longer than a
    // valid one, as a saved document may still hold, can read alike this way.
    expect(
      checkEntityNames(net).map(({ name, reason }) => [name, reason]),
    ).toEqual([
      [longName("Alpha"), "invalid"],
      [longName("Bravo"), "invalid"],
    ]);
    const items = allItems(netElementReferences(net));
    const description = "PumpPumpPumpPumpPumpPump…nitUnitUnitUnit · Inlet";

    expect(items.filter(({ type: kind }) => kind === "place")).toEqual([
      { id: id("pump-a-inlet"), type: "place", label: "Inlet", description },
      { id: id("pump-b-inlet"), type: "place", label: "Inlet", description },
    ]);
    // Every description is a few hints long, and every ID is its own.
    expect(
      items.every(({ description: text }) => (text ?? "").length <= 3 * 43),
    ).toBe(true);
    expect(new Set(items.map(({ id: itemId }) => itemId)).size).toBe(
      items.length,
    );
  });

  test("tells same-named type elements of different types apart by their owning type", () => {
    const owned = (typeId: string, name: string): Type => ({
      ...type(typeId, name, []),
      elements: [{ id: "active", name: "Active", type: "boolean" }],
    });
    const items = netElementReferences({
      ...emptyNet,
      types: [owned("customer", "Customer"), owned("order", "Order")],
    }).search?.("active");

    expect(items).toEqual([
      {
        id: typeElementDirectiveId(id("customer"), "active"),
        type: "typeElement",
        label: "Active",
        description: "Customer",
      },
      {
        id: typeElementDirectiveId(id("order"), "active"),
        type: "typeElement",
        label: "Active",
        description: "Order",
      },
    ]);
    expect(
      items?.map(({ id: itemId }) => decodeTypeElementDirectiveId(itemId)),
    ).toEqual([
      { typeId: id("customer"), id: "active" },
      { typeId: id("order"), id: "active" },
    ]);
  });

  test("bounds a label longer than a directive carries, keeping the element's ID and its search whole", () => {
    const longTitle = `Queue ${"long ".repeat(250)}end`;
    expect(longTitle.length).toBeGreaterThan(directiveLabelMaxLength);
    const adapter = netElementReferences({
      ...emptyNet,
      places: [place("long-queue", "LongQueue", longTitle)],
    });
    const [item] = allItems(adapter);

    expect(item?.id).toBe(id("long-queue"));
    expect(item?.label.length).toBeLessThanOrEqual(directiveLabelMaxLength);
    expect(item?.label.endsWith("…")).toBe(true);
    expect(adapter.search?.("long end")).toEqual([item]);
  });

  test("tells apart rows whose titles read alike only once bounded to a directive's label", () => {
    const atLimit = "a".repeat(directiveLabelMaxLength);
    const boundedA = `${"a".repeat(directiveLabelMaxLength - 1)}…`;
    // Each case's query finds only the first row, by its raw title or name.
    for (const [firstTitle, secondTitle, shownLabel, firstQuery] of [
      ["Queue\nreview", "Queue review", "Queue review", "first_place"],
      [`${atLimit}X`, `${atLimit}Y`, boundedA, "aX"],
    ] as const) {
      const adapter = netElementReferences({
        ...emptyNet,
        places: [
          place("first", "first_place", firstTitle),
          place("second", "second_place", secondTitle),
        ],
      });
      const items = allItems(adapter);

      expect(items).toEqual([
        {
          id: id("first"),
          type: "place",
          label: shownLabel,
          description: "first_place",
        },
        {
          id: id("second"),
          type: "place",
          label: shownLabel,
          description: "second_place",
        },
      ]);
      expect(adapter.search?.(firstQuery)).toEqual([items[0]]);
    }
  });

  test("each element's directive reads back as its kind, ID and name", () => {
    const items = allItems(netElementReferences(stationNet()));

    for (const item of items) {
      expect(
        referenceDirectiveFormatter.parse(
          referenceDirectiveFormatter.serialize(item),
        ),
      ).toEqual([
        { kind: "mention", type: item.type, id: item.id, label: item.label },
      ]);
    }
  });
});
