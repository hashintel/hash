import { defaultDirectiveFormatter } from "@assistant-ui/core";
import { describe, expect, test } from "vitest";

import {
  canonicalizePetrinautIds,
  createJsonDocHandle,
  createPetrinaut,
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
            name: "Serve [fast]",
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
              { elementId: id("station-job-cost"), name: "cost", type: "real" },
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
            name: "Service rate",
            variableName: "service_rate",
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
    fusions: [
      {
        id: id("intake-fusion"),
        name: "Shared intake",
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
  test("offers every named element of the stored net by its kind, stored ID and name", () => {
    const net = stationNet();
    const items = allItems(netElementReferences(net));

    const expected = [
      ...net.places.map(({ id: placeId, name }) => ["place", placeId, name]),
      ...net.transitions.map(({ id: transitionId, name }) => [
        "transition",
        transitionId,
        name,
      ]),
      ...net.types.map(({ id: typeId, name }) => ["type", typeId, name]),
      ...net.types.flatMap(({ elements }) =>
        elements.map(({ elementId, name }) => ["typeElement", elementId, name]),
      ),
      ...net.differentialEquations.map(({ id: equationId, name }) => [
        "differentialEquation",
        equationId,
        name,
      ]),
      ...net.parameters.map(({ id: parameterId, name }) => [
        "parameter",
        parameterId,
        name,
      ]),
      ...(net.scenarios ?? []).map(({ id: scenarioId, name }) => [
        "scenario",
        scenarioId,
        name,
      ]),
      ...(net.metrics ?? []).map(({ id: metricId, name }) => [
        "metric",
        metricId,
        name,
      ]),
      ["componentInstance", id("station-one"), "StationOne"],
      ["fusion", id("intake-fusion"), "Shared intake"],
      ["component", id("station"), "Station"],
      ["place", id("station-intake"), "RawMaterials"],
      ["transition", id("station-serve"), "Serve [fast]"],
      ["type", id("station-job"), "Job"],
      ["typeElement", id("station-job-cost"), "cost"],
      ["differentialEquation", id("station-wear"), "Wear"],
      ["parameter", id("station-rate"), "Service rate"],
    ];
    expect(
      items.map(({ type, id: itemId, label }) => [type, itemId, label]),
    ).toEqual(expect.arrayContaining(expected));
    expect(items).toHaveLength(expected.length);
    // The example has every kind but components; their IDs are what it stores.
    expect(new Set(items.map(({ type }) => type))).toEqual(
      new Set([
        "place",
        "transition",
        "componentInstance",
        "fusion",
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

  test("offers no arc and no element without a name", () => {
    const items = allItems(netElementReferences(stationNet()));

    expect(items.some(({ type }) => type === "arc")).toBe(false);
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

  test("matches a query anywhere in a name, in any case, and every name without one", () => {
    const adapter = netElementReferences(stationNet());
    const items = allItems(adapter);

    expect(adapter.search?.("SUPPLIER a").map(({ label }) => label)).toEqual(
      items
        .filter(({ label }) => label.toLowerCase().includes("supplier a"))
        .map(({ label }) => label),
    );
    expect(adapter.search?.("supplier a").length).toBeGreaterThan(0);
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
