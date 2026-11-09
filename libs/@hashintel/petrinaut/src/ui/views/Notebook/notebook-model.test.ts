import { describe, expect, it } from "vitest";

import { buildNetGraph, fuzzyMatchName } from "./notebook-model";

import type { ActiveNetDefinition } from "../../../react/state/active-net-context";

const emptyNet: ActiveNetDefinition = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
};

const place = (
  id: string,
  overrides: Partial<ActiveNetDefinition["places"][number]> = {},
): ActiveNetDefinition["places"][number] => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  differentialEquationId: null,
  x: 0,
  y: 0,
  ...overrides,
});

const transition = (
  id: string,
  overrides: Partial<ActiveNetDefinition["transitions"][number]> = {},
): ActiveNetDefinition["transitions"][number] => ({
  id,
  name: id,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "stochastic",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
  ...overrides,
});

const parameter = (
  id: string,
  variableName: string,
): ActiveNetDefinition["parameters"][number] => ({
  id,
  name: id,
  variableName,
  type: "real",
  defaultValue: "1",
});

describe("buildNetGraph", () => {
  it("turns input arcs into place -> transition and output arcs into transition -> place", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      places: [place("Source"), place("Sink")],
      transitions: [
        transition("Move", {
          inputArcs: [{ placeId: "Source", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Sink", weight: 1 }],
        }),
      ],
    };

    const graph = buildNetGraph(net);

    expect(graph.nodes.map(({ id }) => id)).toEqual(["Source", "Sink", "Move"]);
    expect(graph.edges).toEqual([
      { from: "Source", to: "Move" },
      { from: "Move", to: "Sink" },
    ]);
  });

  it("excludes types, parameters and equations", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      places: [place("Stock", { colorId: "colour" })],
      types: [
        {
          id: "colour",
          name: "Widget",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [],
        },
      ],
      parameters: [parameter("rate", "growth_rate")],
      differentialEquations: [
        { id: "decay", name: "Decay", colorId: null, code: "" },
      ],
    };

    expect(buildNetGraph(net).nodes.map(({ id }) => id)).toEqual(["Stock"]);
  });

  it("skips arcs naming a place that no longer exists", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      transitions: [
        transition("Orphan", {
          inputArcs: [{ placeId: "Missing", weight: 1, type: "standard" }],
        }),
      ],
    };

    expect(buildNetGraph(net).edges).toEqual([]);
  });
});
describe("fuzzyMatchName", () => {
  it("matches a subsequence case-insensitively and returns its indices", () => {
    expect(fuzzyMatchName("rwm", "RawMaterial")).toEqual([0, 2, 3]);
  });

  it("ignores whitespace in the query", () => {
    expect(fuzzyMatchName("raw mat", "RawMaterial")).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);
  });

  it("returns null when a character has no match after the previous one", () => {
    expect(fuzzyMatchName("lam", "Material")).toBeNull();
  });

  it("returns indices into the original string when lowercasing changes its length", () => {
    // "İ".toLowerCase() is two code units; the indices must still point into
    // the original string.
    expect(fuzzyMatchName("stan", "İstanbul")).toEqual([1, 2, 3, 4]);
  });

  it("matches a query character whose lowercase form expands", () => {
    // Lowercasing the whole query up front would split "İ" into "i" + a
    // combining dot and fail on the second step.
    expect(fuzzyMatchName("İst", "İstanbul")).toEqual([0, 1, 2]);
  });
});
