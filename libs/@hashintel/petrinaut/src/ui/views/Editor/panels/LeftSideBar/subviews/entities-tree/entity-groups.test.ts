import { describe, expect, it } from "vitest";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "@hashintel/petrinaut-core";

import { entitiesMountedFirst, entityGroups } from "./entity-groups";

import type { Place, Transition } from "@hashintel/petrinaut-core";

const place = (id: string): Place => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const transition = (id: string): Transition => ({
  id,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

const net = {
  places: [place("Stock"), place("Dock")],
  transitions: [transition("Ship"), transition("Unload")],
  types: [
    {
      id: "Pallet",
      iconSlug: "box",
      displayColor: "#f00",
      elements: [],
    },
  ],
  differentialEquations: [
    { id: "Decay", colorId: "Pallet", code: "", arity: 1 },
  ],
  parameters: [
    {
      id: "rate",
      name: "Rate",
      type: "real" as const,
      defaultValue: "1",
    },
  ],
};

const groupNames = (extensions: Partial<typeof DEFAULT_PETRINAUT_EXTENSIONS>) =>
  entityGroups(net, { ...DEFAULT_PETRINAUT_EXTENSIONS, ...extensions }).map(
    (group) => group.name,
  );

describe("entityGroups", () => {
  it("lists places before transitions under Nodes, each by its id", () => {
    const [nodes] = entityGroups(net, DEFAULT_PETRINAUT_EXTENSIONS);

    expect(nodes!.children).toEqual([
      { id: "Stock", type: "place", label: "Stock" },
      { id: "Dock", type: "place", label: "Dock" },
      { id: "Ship", type: "transition", label: "Ship" },
      { id: "Unload", type: "transition", label: "Unload" },
    ]);
  });

  it("gives a token type its colour and lists a parameter by its name", () => {
    const [, types, equations, parameters] = entityGroups(
      net,
      DEFAULT_PETRINAUT_EXTENSIONS,
    );

    expect(types!.children).toEqual([
      { id: "Pallet", type: "type", label: "Pallet", iconColor: "#f00" },
    ]);
    expect(equations!.children).toEqual([
      { id: "Decay", type: "differentialEquation", label: "Decay" },
    ]);
    expect(parameters!.children).toEqual([
      { id: "rate", type: "parameter", label: "Rate" },
    ]);
  });

  it("lists the document's metrics last, and no Metrics group where none are given", () => {
    const metrics = [
      { id: "stock_level", code: "return 0;" },
      { id: "throughput", code: "return 1;" },
    ];
    const groups = entityGroups(net, DEFAULT_PETRINAUT_EXTENSIONS, metrics);

    expect(groups.at(-1)).toMatchObject({
      id: "group-metrics",
      name: "Metrics",
      children: [
        { id: "stock_level", type: "metric", label: "stock_level" },
        { id: "throughput", type: "metric", label: "throughput" },
      ],
    });
    expect(
      entityGroups(net, DEFAULT_PETRINAUT_EXTENSIONS, []).at(-1)!.children,
    ).toEqual([]);
    expect(groupNames({})).not.toContain("Metrics");
  });

  it("leaves out the groups of an extension that is off", () => {
    expect(groupNames({})).toEqual([
      "Nodes",
      "Token Types",
      "Differential Equations",
      "Parameters",
    ]);
    expect(groupNames({ dynamics: false })).toEqual([
      "Nodes",
      "Token Types",
      "Parameters",
    ]);
    expect(groupNames({ parameters: false })).toEqual([
      "Nodes",
      "Token Types",
      "Differential Equations",
    ]);
    // Equations are written over token types, so they go with the colours.
    expect(groupNames({ colors: false })).toEqual(["Nodes", "Parameters"]);
  });
});

describe("entitiesMountedFirst", () => {
  const groups = entityGroups(net, DEFAULT_PETRINAUT_EXTENSIONS);
  const ids = (limit: number, collapsed: string[] = []) =>
    entitiesMountedFirst(groups, new Set(collapsed), limit).map((entities) =>
      entities.map((entity) => entity.id),
    );

  it("gives every entity of a list that fits", () => {
    expect(ids(7)).toEqual([
      ["Stock", "Dock", "Ship", "Unload"],
      ["Pallet"],
      ["Decay"],
      ["rate"],
    ]);
  });

  it("cuts the group that reaches the limit and gives the groups after it none", () => {
    expect(ids(3)).toEqual([["Stock", "Dock", "Ship"], [], [], []]);
    expect(ids(4)).toEqual([["Stock", "Dock", "Ship", "Unload"], [], [], []]);
    expect(ids(5)).toEqual([
      ["Stock", "Dock", "Ship", "Unload"],
      ["Pallet"],
      [],
      [],
    ]);
  });

  it("counts no entity of a collapsed group, and gives it none", () => {
    expect(ids(2, ["group-nodes"])).toEqual([[], ["Pallet"], ["Decay"], []]);
    expect(ids(5, ["group-types"])).toEqual([
      ["Stock", "Dock", "Ship", "Unload"],
      [],
      ["Decay"],
      [],
    ]);
  });
});
