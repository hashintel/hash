import { describe, expect, it } from "vitest";

import { DEFAULT_PETRINAUT_EXTENSIONS } from "@hashintel/petrinaut-core";

import {
  entitiesInSight,
  entitiesMountedFirst,
  entityGroups,
  groupsWithin,
} from "./entity-groups";

import type { Place, Transition } from "@hashintel/petrinaut-core";

const place = (id: string, name: string): Place => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const transition = (id: string, name: string): Transition => ({
  id,
  name,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

const net = {
  places: [place("p1", "Stock"), place("p2", "")],
  transitions: [transition("t1", "Ship"), transition("t2", "")],
  types: [
    {
      id: "c1",
      name: "Pallet",
      iconSlug: "box",
      displayColor: "#f00",
      elements: [],
    },
  ],
  differentialEquations: [
    { id: "e1", name: "Decay", colorId: "c1", code: "", arity: 1 },
  ],
  parameters: [
    {
      id: "r1",
      name: "Rate",
      variableName: "rate",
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
  it("lists places before transitions under Nodes, naming the unnamed by their id", () => {
    const [nodes] = entityGroups(net, DEFAULT_PETRINAUT_EXTENSIONS);

    expect(nodes!.children).toEqual([
      { id: "p1", type: "place", name: "Stock" },
      { id: "p2", type: "place", name: "Place p2" },
      { id: "t1", type: "transition", name: "Ship" },
      { id: "t2", type: "transition", name: "Transition t2" },
    ]);
  });

  it("gives a token type its colour and a parameter its variable name", () => {
    const [, types, equations, parameters] = entityGroups(
      net,
      DEFAULT_PETRINAUT_EXTENSIONS,
    );

    expect(types!.children).toEqual([
      { id: "c1", type: "type", name: "Pallet", iconColor: "#f00" },
    ]);
    expect(equations!.children).toEqual([
      { id: "e1", type: "differentialEquation", name: "Decay" },
    ]);
    expect(parameters!.children).toEqual([
      { id: "r1", type: "parameter", name: "Rate", variableName: "rate" },
    ]);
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
    expect(ids(7)).toEqual([["p1", "p2", "t1", "t2"], ["c1"], ["e1"], ["r1"]]);
  });

  it("cuts the group that reaches the limit and gives the groups after it none", () => {
    expect(ids(3)).toEqual([["p1", "p2", "t1"], [], [], []]);
    expect(ids(4)).toEqual([["p1", "p2", "t1", "t2"], [], [], []]);
    expect(ids(5)).toEqual([["p1", "p2", "t1", "t2"], ["c1"], [], []]);
  });

  it("counts no entity of a collapsed group, and gives it none", () => {
    expect(ids(2, ["group-nodes"])).toEqual([[], ["c1"], ["e1"], []]);
    expect(ids(5, ["group-types"])).toEqual([
      ["p1", "p2", "t1", "t2"],
      [],
      ["e1"],
      [],
    ]);
  });
});

describe("the nodes of a net with groups", () => {
  /**
   * line
   * ├── station
   * │   └── Load
   * └── Supply
   * Stock and the instance Cell are in no group.
   */
  const grouped = {
    ...net,
    places: [
      { ...place("supply", "Supply"), groupId: "line" },
      place("stock", "Stock"),
    ],
    transitions: [{ ...transition("load", "Load"), groupId: "station" }],
    componentInstances: [
      {
        id: "cell",
        name: "Cell",
        component: { id: "machine" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
    groups: [
      { id: "line", name: "Line" },
      { id: "station", name: "Station", groupId: "line" },
    ],
  };
  const [nodes] = entityGroups(grouped, DEFAULT_PETRINAUT_EXTENSIONS);
  const rows = nodes!.children;

  it("lists each group before what it holds, one level in, then the nodes in no group", () => {
    expect(rows).toEqual([
      { id: "line", type: "group", name: "Line" },
      {
        id: "station",
        type: "group",
        name: "Station",
        depth: 1,
        groupId: "line",
      },
      {
        id: "load",
        type: "transition",
        name: "Load",
        depth: 2,
        groupId: "station",
      },
      {
        id: "supply",
        type: "place",
        name: "Supply",
        depth: 1,
        groupId: "line",
      },
      { id: "stock", type: "place", name: "Stock" },
      { id: "cell", type: "componentInstance", name: "Cell" },
    ]);
  });

  it("lists no component instance with the components extension off", () => {
    const [withoutComponents] = entityGroups(grouped, {
      ...DEFAULT_PETRINAUT_EXTENSIONS,
      components: false,
    });

    expect(withoutComponents!.children.map(({ id }) => id)).toEqual([
      "line",
      "station",
      "load",
      "supply",
      "stock",
    ]);
  });

  it("shows no row under a group that is closed in the list", () => {
    const ids = (...closed: string[]) =>
      entitiesInSight(rows, new Set(closed)).map(({ id }) => id);

    expect(ids()).toEqual([
      "line",
      "station",
      "load",
      "supply",
      "stock",
      "cell",
    ]);
    expect(ids("station")).toEqual([
      "line",
      "station",
      "supply",
      "stock",
      "cell",
    ]);
    expect(ids("line")).toEqual(["line", "stock", "cell"]);
    // The id of a closed header, which closes no group of nodes.
    expect(ids("group-types")).toHaveLength(6);
  });

  it("counts only the rows in sight among those that mount first", () => {
    const groups = entityGroups(grouped, DEFAULT_PETRINAUT_EXTENSIONS);

    expect(
      entitiesMountedFirst(groups, new Set(["line"]), 2)[0]!.map(
        ({ id }) => id,
      ),
    ).toEqual(["line", "stock"]);
  });

  it("finds the groups a group cannot move into: itself and those nested in it", () => {
    expect([...groupsWithin(rows, new Set(["line"]))]).toEqual([
      "line",
      "station",
    ]);
    expect([...groupsWithin(rows, new Set(["station"]))]).toEqual(["station"]);
    expect([...groupsWithin(rows, new Set(["supply"]))]).toEqual([]);
  });
});
