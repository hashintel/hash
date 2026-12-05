import { describe, expect, it } from "vitest";

import {
  buildConnectionIndex,
  buildDependentCounts,
  buildNetGraph,
  buildNodeNeighbourhood,
  buildNotebookCells,
  cellName,
  fuzzyMatchName,
} from "./notebook-model";

import type { ActiveNetDefinition } from "../../../react/document/active-net-context";
import type { NodeRef } from "./notebook-model";

const emptyNet: ActiveNetDefinition = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
  fusions: [],
};

const place = (
  id: string,
  overrides: Partial<ActiveNetDefinition["places"][number]> = {},
): ActiveNetDefinition["places"][number] => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...overrides,
});

const transition = (
  id: string,
  overrides: Partial<ActiveNetDefinition["transitions"][number]> = {},
): ActiveNetDefinition["transitions"][number] => ({
  id,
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
  name: string,
): ActiveNetDefinition["parameters"][number] => ({
  id,
  name,
  type: "real",
  defaultValue: "1",
});

const widgetType: ActiveNetDefinition["types"][number] = {
  id: "Widget",
  iconSlug: "circle",
  displayColor: "#000000",
  elements: [],
};

const names = (refs: { name: string }[]) => refs.map(({ name }) => name).sort();

describe("buildNotebookCells", () => {
  const net: ActiveNetDefinition = {
    ...emptyNet,
    places: [place("Source"), place("Sink")],
    transitions: [transition("Move")],
    parameters: [parameter("growth_rate", "Growth rate")],
  };

  it("calls a cell by the id of its entity, and a parameter by its name", () => {
    expect(buildNotebookCells(net).map(cellName)).toEqual([
      "Source",
      "Sink",
      "Move",
      "Growth rate",
    ]);
  });

  it("calls a parameter without a name by its id", () => {
    const [cell] = buildNotebookCells({
      ...emptyNet,
      parameters: [parameter("growth_rate", "")],
    });

    expect(cellName(cell!)).toBe("growth_rate");
  });

  it("keys a cell by its position, which a change of id leaves as it is", () => {
    const renamed: ActiveNetDefinition = {
      ...net,
      places: [place("Source"), place("Drain")],
    };

    const keys = buildNotebookCells(net).map(({ key }) => key);

    expect(new Set(keys).size).toBe(keys.length);
    expect(buildNotebookCells(renamed).map(({ key }) => key)).toEqual(keys);
    expect(buildNotebookCells(renamed).map(({ id }) => id)).toEqual([
      "Source",
      "Drain",
      "Move",
      "growth_rate",
    ]);
  });
});

describe("buildConnectionIndex", () => {
  it("links a transition to its input places upstream and output places downstream", () => {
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

    const index = buildConnectionIndex(net);

    expect(names(index.get("Move")!.upstream)).toEqual(["Source"]);
    expect(names(index.get("Move")!.downstream)).toEqual(["Sink"]);
    // The reverse direction is derived from the same edges.
    expect(names(index.get("Source")!.downstream)).toEqual(["Move"]);
    expect(names(index.get("Sink")!.upstream)).toEqual(["Move"]);
  });

  it("links a place to its token type and differential equation", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      places: [
        place("Stock", {
          colorId: "Widget",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "Decay" }],
        }),
      ],
      types: [widgetType],
      differentialEquations: [
        { arity: 1, id: "Decay", colorId: "Widget", code: "" },
      ],
    };

    const index = buildConnectionIndex(net);

    expect(names(index.get("Stock")!.upstream)).toEqual(["Decay", "Widget"]);
    expect(names(index.get("Widget")!.downstream)).toEqual(["Decay", "Stock"]);
    expect(names(index.get("Decay")!.upstream)).toEqual(["Widget"]);
    expect(names(index.get("Decay")!.downstream)).toEqual(["Stock"]);
  });

  it("links parameters to the transitions and equations whose code reads them", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      parameters: [parameter("growth_rate", "Growth rate")],
      transitions: [
        transition("Grow", { lambdaCode: "return parameters.growth_rate;" }),
        transition("Idle", { lambdaCode: "return 1;" }),
      ],
      differentialEquations: [
        {
          arity: 1,
          id: "Growth",
          colorId: null,
          code: "return growth_rate * x;",
        },
      ],
    };

    const index = buildConnectionIndex(net);

    expect(names(index.get("growth_rate")!.downstream)).toEqual([
      "Grow",
      "Growth",
    ]);
    // Code reads the parameter by its id; the list calls it by its name.
    expect(names(index.get("Grow")!.upstream)).toEqual(["Growth rate"]);
    expect(index.get("Idle")).toBeUndefined();
  });

  it("only counts parameter references bounded by non-identifier characters", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      parameters: [parameter("growth_rate", "Growth rate")],
      transitions: [
        transition("Longer", { lambdaCode: "return growth_rate2;" }),
        transition("Prefixed", { lambdaCode: "return my_growth_rate;" }),
        transition("Dollar", { lambdaCode: "return $growth_rate;" }),
        transition("Exact", {
          lambdaCode: "return growth_rate2 + growth_rate;",
        }),
      ],
    };

    const index = buildConnectionIndex(net);

    expect(names(index.get("growth_rate")!.downstream)).toEqual(["Exact"]);
  });

  it("records both directions when a place is an input and an output of one transition", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      places: [place("Pool")],
      transitions: [
        transition("Churn", {
          inputArcs: [{ placeId: "Pool", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Pool", weight: 1 }],
        }),
      ],
    };

    const index = buildConnectionIndex(net);

    expect(names(index.get("Churn")!.upstream)).toEqual(["Pool"]);
    expect(names(index.get("Churn")!.downstream)).toEqual(["Pool"]);
  });

  it("ignores component port arc endpoints", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      places: [place("Local")],
      transitions: [
        transition("Bridge", {
          inputArcs: [
            {
              endpoint: {
                kind: "componentPort",
                componentInstanceId: "Stage",
                portPlaceId: "In",
              },
              weight: 1,
              type: "standard",
            },
          ],
          outputArcs: [{ placeId: "Local", weight: 1 }],
        }),
      ],
    };

    const index = buildConnectionIndex(net);

    expect(index.get("Bridge")!.upstream).toEqual([]);
    expect(names(index.get("Bridge")!.downstream)).toEqual(["Local"]);
  });
});

describe("buildNodeNeighbourhood", () => {
  const ref = (
    type: "place" | "transition" | "parameter",
    id: string,
  ): NodeRef => ({ type, id, name: id });

  it("keeps only places and transitions", () => {
    const neighbourhood = buildNodeNeighbourhood({
      upstream: [ref("place", "Source"), ref("parameter", "rate")],
      downstream: [ref("transition", "Move")],
    });

    expect(names(neighbourhood.dependencies)).toEqual(["Source"]);
    expect(names(neighbourhood.dependents)).toEqual(["Move"]);
    expect(neighbourhood.bidirectional).toEqual([]);
  });

  it("moves a neighbour reachable both ways into the bidirectional bucket", () => {
    const neighbourhood = buildNodeNeighbourhood({
      upstream: [ref("place", "Pool"), ref("place", "Source")],
      downstream: [ref("place", "Pool"), ref("place", "Sink")],
    });

    expect(names(neighbourhood.bidirectional)).toEqual(["Pool"]);
    expect(names(neighbourhood.dependencies)).toEqual(["Source"]);
    expect(names(neighbourhood.dependents)).toEqual(["Sink"]);
  });

  it("deduplicates repeated refs", () => {
    const neighbourhood = buildNodeNeighbourhood({
      upstream: [ref("place", "Source"), ref("place", "Source")],
      downstream: [],
    });

    expect(neighbourhood.dependencies).toHaveLength(1);
  });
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
      places: [place("Stock", { colorId: "Widget" })],
      types: [widgetType],
      parameters: [parameter("growth_rate", "Growth rate")],
      differentialEquations: [
        { arity: 1, id: "Decay", colorId: null, code: "" },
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

describe("buildDependentCounts", () => {
  it("counts direct and transitive dependents down a chain", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      places: [place("Source"), place("Middle"), place("Sink")],
      transitions: [
        transition("First", {
          inputArcs: [{ placeId: "Source", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Middle", weight: 1 }],
        }),
        transition("Second", {
          inputArcs: [{ placeId: "Middle", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Sink", weight: 1 }],
        }),
      ],
    };

    const counts = buildDependentCounts(buildConnectionIndex(net));

    // Source -> First -> Middle -> Second -> Sink
    expect(counts.get("Source")).toEqual({ direct: 1, transitive: 4 });
    expect(counts.get("Middle")).toEqual({ direct: 1, transitive: 2 });
    expect(counts.get("Sink")).toEqual({ direct: 0, transitive: 0 });
  });

  it("excludes the cell itself when it sits in a cycle", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      places: [place("Pool")],
      transitions: [
        transition("Churn", {
          inputArcs: [{ placeId: "Pool", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Pool", weight: 1 }],
        }),
      ],
    };

    const counts = buildDependentCounts(buildConnectionIndex(net));

    expect(counts.get("Pool")).toEqual({ direct: 1, transitive: 1 });
    expect(counts.get("Churn")).toEqual({ direct: 1, transitive: 1 });
  });

  it("counts a declaration's users across kinds", () => {
    const net: ActiveNetDefinition = {
      ...emptyNet,
      places: [place("Stock", { colorId: "Widget" })],
      types: [widgetType],
      differentialEquations: [
        { arity: 1, id: "Decay", colorId: "Widget", code: "" },
      ],
    };

    const counts = buildDependentCounts(buildConnectionIndex(net));

    // The type is used by the place and the equation directly.
    expect(counts.get("Widget")).toEqual({ direct: 2, transitive: 2 });
  });
});

describe("fuzzyMatchName", () => {
  it.each([
    ["a subsequence, whatever its case", "rwm", "RawMaterial", [0, 2, 3]],
    ["past query whitespace", "raw mat", "RawMaterial", [0, 1, 2, 3, 4, 5]],
    ["nothing out of order", "lam", "Material", null],
    // "İ".toLowerCase() is two code units; the indices must still point
    // into the original string.
    ["by indices into the original string", "stan", "İstanbul", [1, 2, 3, 4]],
    // Lowercasing the whole query up front would split "İ" into "i" + a
    // combining dot and fail on the second step.
    ["a query character whose lowercase expands", "İst", "İstanbul", [0, 1, 2]],
  ])("matches %s", (_title, query, name, indices) => {
    expect(fuzzyMatchName(query, name)).toEqual(indices);
  });
});
