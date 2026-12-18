import { defaultDirectiveFormatter } from "@assistant-ui/core";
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

import { createTestEditorApi } from "../chat/testing/create-test-editor-api";
import { netElementReferences } from "./net-element-references";

import type { TriggerAdapter, TriggerItem } from "@assistant-ui/react";

const id = toPetrinautId;

/** The supply chain example as it is stored, with a station component of its own. */
const stationNet = (): SDCPN => {
  const net = canonicalizePetrinautIds(
    structuredClone(supplyChainWithDisruption.petriNetDefinition),
  );
  const rawMaterials = net.places.find(({ name }) => name === "RawMaterials");
  if (!rawMaterials) throw new Error("The example has no RawMaterials place.");
  return {
    ...net,
    components: [
      {
        id: id("station"),
        name: "Station",
        places: [
          {
            id: id("station-intake"),
            // The root net has a place of this name as well.
            name: "RawMaterials",
            colorId: null,
            dynamicsEnabled: false,
            isPort: true,
            x: 0,
            y: 0,
          },
          {
            id: id("station-unnamed"),
            name: "",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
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
        types: [
          {
            id: id("station-job"),
            name: "Job",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [
              { id: id("station-job-cost"), name: "cost", type: "real" },
            ],
          },
        ],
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

describe("netElementReferences", () => {
  test("offers every named element of the stored net by its kind, stored ID and label, its title or else its name", () => {
    const net = stationNet();
    const items = allItems(netElementReferences(net));

    const expected = [
      ...net.places.map((place) => ["place", place.id, entityLabel(place)]),
      ...net.transitions.map((transition) => [
        "transition",
        transition.id,
        entityLabel(transition),
      ]),
      ...net.types.map((type) => ["type", type.id, entityLabel(type)]),
      ...net.types.flatMap(({ elements }) =>
        elements.map((element) => [
          "typeElement",
          element.id,
          entityLabel(element),
        ]),
      ),
      ...net.differentialEquations.map((equation) => [
        "differentialEquation",
        equation.id,
        entityLabel(equation),
      ]),
      ...net.parameters.map((parameter) => [
        "parameter",
        parameter.id,
        entityLabel(parameter),
      ]),
      ...(net.scenarios ?? []).map((scenario) => [
        "scenario",
        scenario.id,
        entityLabel(scenario),
      ]),
      ...(net.metrics ?? []).map((metric) => [
        "metric",
        metric.id,
        entityLabel(metric),
      ]),
      ["componentInstance", id("station-one"), "StationOne"],
      ["component", id("station"), "Station"],
      ["place", id("station-intake"), "RawMaterials"],
      ["transition", id("station-serve"), "Serve [fast]"],
      ["type", id("station-job"), "Job"],
      ["typeElement", id("station-job-cost"), "cost"],
      ["differentialEquation", id("station-wear"), "Wear"],
      ["parameter", id("station-rate"), "Service rate"],
    ];
    // The example's transitions are titled, so the labels are not all names.
    expect(net.transitions.some(({ title }) => title !== undefined)).toBe(true);
    expect(
      items.map(({ type, id: itemId, label }) => [type, itemId, label]),
    ).toEqual(expect.arrayContaining(expected));
    expect(items).toHaveLength(expected.length);
    // The example has every named kind but components; their IDs are what it
    // stores.
    expect(new Set(items.map(({ type }) => type))).toEqual(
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
        "component",
      ]),
    );
    expect(items.every((item) => isPetrinautId(item.id))).toBe(true);
  });

  test("offers no arc, no fusion and no element without a name", () => {
    const items = allItems(netElementReferences(stationNet()));

    expect(items.some(({ type }) => type === "arc")).toBe(false);
    expect(items.some(({ type }) => type === "fusion")).toBe(false);
    expect(
      items.some(({ id: itemId }) => itemId === id("station-unnamed")),
    ).toBe(false);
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
    expect(adapter.search?.("serve [FAST]")).toEqual([
      {
        id: id("station-serve"),
        type: "transition",
        label: "Serve [fast]",
        description: "Station",
      },
    ]);
    expect(adapter.search?.("servefast")).toEqual(
      adapter.search?.("serve [FAST]"),
    );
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
    const before = netElementReferences(api.document.net.get());
    expect(before.search?.("LoadingDock")).toEqual([]);

    const edited = api.document.edit.updatePlace({
      placeId: id("station-intake"),
      update: { name: "LoadingDock" },
      targetComponentId: id("station"),
    });
    expect(edited.applied).toBe(true);

    const after = netElementReferences(api.document.net.get());
    expect(after.search?.("LoadingDock")).toEqual([
      {
        id: id("station-intake"),
        type: "place",
        label: "LoadingDock",
        description: "Station",
      },
    ]);
    expect(
      after.search?.("RawMaterials").map(({ id: itemId }) => itemId),
    ).not.toContain(id("station-intake"));

    // A title becomes the label; the name still finds it, under the same ID.
    const titled = api.document.edit.updatePlace({
      placeId: id("station-intake"),
      update: { title: "Loading dock" },
      targetComponentId: id("station"),
    });
    expect(titled.applied).toBe(true);
    const afterTitle = netElementReferences(api.document.net.get());
    const loadingDock = [
      {
        id: id("station-intake"),
        type: "place",
        label: "Loading dock",
        description: "Station",
      },
    ];
    expect(afterTitle.search?.("Loading dock")).toEqual(loadingDock);
    expect(afterTitle.search?.("LoadingDock")).toEqual(loadingDock);
  });

  test("names each element's name where rows of one kind, label and holder would otherwise read alike", () => {
    const place = (placeId: string, name: string, title?: string) => ({
      id: id(placeId),
      name,
      ...(title === undefined ? {} : { title }),
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    const adapter = netElementReferences({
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
      types: [],
      differentialEquations: [],
      parameters: [],
      components: [
        {
          id: id("station"),
          name: "Station",
          title: "Service station",
          places: [
            place("station-front", "FrontQueue", "Queue"),
            place("station-back", "BackQueue", "Queue"),
          ],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
        },
      ],
    });

    expect(adapter.search?.("queue")).toEqual([
      {
        id: id("front-queue"),
        type: "place",
        label: "Queue",
        description: "FrontQueue",
      },
      {
        id: id("back-queue"),
        type: "place",
        label: "Queue",
        description: "BackQueue",
      },
      { id: id("queue"), type: "place", label: "Queue", description: "Queue" },
      { id: id("waiting"), type: "place", label: "Queue time" },
      // Its kind already tells it apart.
      { id: id("queue-transition"), type: "transition", label: "Queue" },
      {
        id: id("station-front"),
        type: "place",
        label: "Queue",
        description: "Service station · FrontQueue",
      },
      {
        id: id("station-back"),
        type: "place",
        label: "Queue",
        description: "Service station · BackQueue",
      },
    ]);
  });

  test("names what holds an element by its code names where rows would read alike under the titles of their holders", () => {
    const place = (placeId: string, name: string) => ({
      id: id(placeId),
      name,
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    const type = (
      typeId: string,
      name: string,
      title: string | undefined,
      elementName: string,
    ) => ({
      id: id(typeId),
      name,
      ...(title === undefined ? {} : { title }),
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [
        {
          id: id(`${typeId}-${elementName}`),
          name: elementName,
          type: "real" as const,
        },
      ],
    });
    const component = (componentId: string, name: string, title: string) => ({
      id: id(componentId),
      name,
      title,
      places: [place(`${componentId}-inlet`, "Inlet")],
      transitions: [],
      types: [type(`${componentId}-fluid`, "Fluid", undefined, "rate")],
      differentialEquations: [],
      parameters: [],
    });
    const net: SDCPN = {
      places: [],
      transitions: [],
      types: [
        type("customer-a", "CustomerA", "Customer", "cost"),
        type("customer-b", "CustomerB", "Customer", "cost"),
        type("order", "Order", undefined, "cost"),
      ],
      differentialEquations: [],
      parameters: [],
      components: [
        component("pump-a", "PumpA", "Pump"),
        component("pump-b", "PumpB", "Pump"),
        component("tank", "Tank", "Tank"),
      ],
    };
    // Every name is valid and unique where it is held.
    expect(checkEntityNames(net)).toEqual([]);
    const adapter = netElementReferences(net);

    expect(adapter.search?.("inlet")).toEqual([
      {
        id: id("pump-a-inlet"),
        type: "place",
        label: "Inlet",
        description: "PumpA · Inlet",
      },
      {
        id: id("pump-b-inlet"),
        type: "place",
        label: "Inlet",
        description: "PumpB · Inlet",
      },
      // Its holder's title already tells it apart.
      {
        id: id("tank-inlet"),
        type: "place",
        label: "Inlet",
        description: "Tank",
      },
    ]);
    expect(adapter.search?.("cost")).toEqual([
      {
        id: id("customer-a-cost"),
        type: "typeElement",
        label: "cost",
        description: "CustomerA · cost",
      },
      {
        id: id("customer-b-cost"),
        type: "typeElement",
        label: "cost",
        description: "CustomerB · cost",
      },
      {
        id: id("order-cost"),
        type: "typeElement",
        label: "cost",
        description: "Order",
      },
    ]);
    expect(adapter.search?.("rate")).toEqual([
      {
        id: id("pump-a-fluid-rate"),
        type: "typeElement",
        label: "rate",
        description: "PumpA › Fluid · rate",
      },
      {
        id: id("pump-b-fluid-rate"),
        type: "typeElement",
        label: "rate",
        description: "PumpB › Fluid · rate",
      },
      {
        id: id("tank-fluid-rate"),
        type: "typeElement",
        label: "rate",
        description: "Tank › Fluid",
      },
    ]);
    // The holders themselves read apart by their names, as before.
    expect(adapter.search?.("customer")).toEqual([
      {
        id: id("customer-a"),
        type: "type",
        label: "Customer",
        description: "CustomerA",
      },
      {
        id: id("customer-b"),
        type: "type",
        label: "Customer",
        description: "CustomerB",
      },
    ]);
    expect(adapter.search?.("pump")).toEqual([
      {
        id: id("pump-a"),
        type: "component",
        label: "Pump",
        description: "PumpA",
      },
      {
        id: id("pump-b"),
        type: "component",
        label: "Pump",
        description: "PumpB",
      },
    ]);
    // No two rows read alike.
    const rows = allItems(adapter).map(({ type: kind, label, description }) =>
      JSON.stringify([kind, label, description]),
    );
    expect(new Set(rows).size).toBe(rows.length);
  });

  /** A small net of components, each with an inlet and a typed fluid. */
  const componentsNet = (
    components: readonly { id: string; name: string; title?: string }[],
  ): SDCPN => ({
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    components: components.map((component) => ({
      ...component,
      id: id(component.id),
      places: [
        {
          id: id(`${component.id}-inlet`),
          name: "Inlet",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      types: [
        {
          id: id(`${component.id}-fluid`),
          name: "Fluid",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [
            {
              id: id(`${component.id}-fluid-rate`),
              name: "rate",
              type: "real",
            },
          ],
        },
      ],
      differentialEquations: [],
      parameters: [],
    })),
  });

  test("hints at a long holder title by its ends, alike for all it holds, and keeps labels, IDs and search whole", () => {
    const title = (middle: string) =>
      `Cooling station of block ${middle.repeat(30)}of the east wing`;
    const net = componentsNet([
      { id: "cooling", name: "Cooling", title: title("north ") },
    ]);
    const items = allItems(netElementReferences(net));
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
        id: id("cooling-fluid-rate"),
        type: "typeElement",
        label: "rate",
        description: `${hint} › Fluid`,
      },
    ]);
    // The whole title still finds its component, anywhere in it.
    const adapter = netElementReferences(net);
    expect(adapter.search?.(title("north "))).toEqual([items[0]]);
    expect(
      adapter.search?.("NORTH NORTH north").map(({ id: itemId }) => itemId),
    ).toEqual([id("cooling")]);

    // Only the title's ends make the hint: what lies between is not read into it.
    const longer = allItems(
      netElementReferences(
        componentsNet([
          { id: "cooling", name: "Cooling", title: title("south-by-west ") },
        ]),
      ),
    );
    expect(longer.slice(1)).toEqual(items.slice(1));
  });

  test("numbers rows that read alike even by their holders' hinted names, in document order, apart from their descriptions", () => {
    // Alike at both ends, apart only in the middle.
    const longName = (middle: string) =>
      `${"Pump".repeat(7)}${middle}${"Unit".repeat(5)}`;
    const longTitle = (middle: string) =>
      `${"pump ".repeat(6)}${middle}${" unit".repeat(4)}`;
    const net = componentsNet([
      { id: "pump-a", name: longName("Alpha"), title: longTitle("alpha") },
      { id: "pump-b", name: longName("Bravo"), title: longTitle("bravo") },
      // A holder whose own title reads like a number is not one.
      { id: "hash-two", name: "HashTwo", title: "#2" },
    ]);
    // A valid name is short enough to show whole, so only names longer than a
    // valid one, as a saved document may still hold, can read alike this way.
    expect(
      checkEntityNames(net).map(({ name, reason }) => [name, reason]),
    ).toEqual([
      [longName("Alpha"), "invalid"],
      [longName("Bravo"), "invalid"],
    ]);
    const adapter = netElementReferences(net);
    const items = allItems(adapter);

    const inlets = adapter.search?.("inlet");
    expect(inlets).toEqual([
      {
        id: id("pump-a-inlet"),
        type: "place",
        label: "Inlet",
        description: "PumpPumpPumpPumpPumpPump…nitUnitUnitUnit · Inlet",
        metadata: { ordinal: 1 },
      },
      {
        id: id("pump-b-inlet"),
        type: "place",
        label: "Inlet",
        description: "PumpPumpPumpPumpPumpPump…nitUnitUnitUnit · Inlet",
        metadata: { ordinal: 2 },
      },
      {
        id: id("hash-two-inlet"),
        type: "place",
        label: "Inlet",
        description: "#2",
      },
    ]);
    // A narrower search keeps each row's number.
    expect(
      adapter.search?.("in").filter(({ type }) => type === "place"),
    ).toEqual(inlets);
    expect(
      items.find(({ id: itemId }) => itemId === id("pump-b-inlet")),
    ).toEqual(inlets?.[1]);
    // The components themselves read apart by their whole titles.
    expect(items.filter(({ type }) => type === "component")).toEqual([
      { id: id("pump-a"), type: "component", label: longTitle("alpha") },
      { id: id("pump-b"), type: "component", label: longTitle("bravo") },
      { id: id("hash-two"), type: "component", label: "#2" },
    ]);
    // Every description is a few hints long, and no two rows read alike.
    expect(
      items.every(({ description }) => (description ?? "").length <= 3 * 43),
    ).toBe(true);
    const rows = items.map(({ type, label, description, metadata }) =>
      JSON.stringify([type, label, description, metadata?.ordinal]),
    );
    expect(new Set(rows).size).toBe(rows.length);
    expect(new Set(items.map(({ id: itemId }) => itemId)).size).toBe(
      items.length,
    );
  });

  test("each element's directive reads back as its kind, ID and name", () => {
    const items = allItems(netElementReferences(stationNet()));

    for (const item of items) {
      expect(
        defaultDirectiveFormatter.parse(
          defaultDirectiveFormatter.serialize(item),
        ),
      ).toEqual([
        { kind: "mention", type: item.type, id: item.id, label: item.label },
      ]);
    }
  });
});
