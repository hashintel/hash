import { describe, expect, it } from "vitest";

import { netOfStep } from "./net-of-step";

import type { SDCPN, SelectionItem } from "@hashintel/petrinaut-core";

const partsOf = (name: string) =>
  ({
    places: [{ id: `${name}-place` }],
    transitions: [{ id: `${name}-transition` }],
    types: [{ id: `${name}-type` }],
    differentialEquations: [{ id: `${name}-equation` }],
    parameters: [{ id: `${name}-parameter` }],
    componentInstances: [{ id: `${name}-instance` }],
    fusions: [{ id: `${name}-fusion` }],
    visualizers: [{ id: `${name}-visualizer` }],
  }) as unknown as SDCPN;

const definition: SDCPN = {
  ...partsOf("main"),
  metrics: [{ id: "metric", name: "Metric", code: "" }],
  components: [
    { id: "desk", name: "Desk", ...partsOf("desk") },
    { id: "store", name: "Store", ...partsOf("store") },
  ],
};

const step = (...items: SelectionItem[]) => ({ text: "", items });
const place = (id: string): SelectionItem => ({ type: "place", id });

const net = (
  steps: ReturnType<typeof step>[],
  { index = 0, open = null as string | null } = {},
) => netOfStep(definition, { tour: { title: "", steps }, index }, open);

describe("netOfStep", () => {
  it.each<SelectionItem>([
    place("desk-place"),
    { type: "transition", id: "desk-transition" },
    { type: "arc", id: "$A_place:desk-place___desk-transition" },
    { type: "arc", id: "$A_desk-transition___place:desk-place" },
    { type: "componentInstance", id: "desk-instance" },
    { type: "fusion", id: "desk-fusion" },
    { type: "type", id: "desk-type" },
    { type: "differentialEquation", id: "desk-equation" },
    { type: "parameter", id: "desk-parameter" },
    { type: "visualizer", id: "desk-visualizer" },
  ])("finds the component that holds a $type", (item) => {
    expect(net([step(item)])).toBe("desk");
  });

  it("is the main net for its own objects, from an open component too", () => {
    expect(net([step(place("main-place"))], { open: "desk" })).toBeNull();
  });

  it("keeps the open net when it holds one of the objects", () => {
    const both = step(place("main-place"), place("store-place"));

    expect(net([both], { open: "store" })).toBe("store");
    expect(net([both], { open: "desk" })).toBeNull();
  });

  it("takes the net of the step before for a step of no net, or else of the one after", () => {
    const steps = [
      step(),
      step(place("desk-place")),
      step({ type: "metric", id: "metric" }),
      step(place("store-place")),
    ];

    expect(net(steps, { index: 0 })).toBe("desk");
    expect(net(steps, { index: 2 })).toBe("desk");
  });

  it("is the main net for a tour that names no object of one", () => {
    const steps = [step(), step({ type: "metric", id: "metric" })];

    expect(net(steps, { open: "store" })).toBeNull();
    expect(net(steps)).toBeNull();
  });
});
