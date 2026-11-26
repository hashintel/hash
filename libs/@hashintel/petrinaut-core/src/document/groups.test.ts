import { describe, expect, test } from "vitest";

import {
  addGroupAround,
  commonGroup,
  dissolveGroup,
  groupNodes,
  moveIntoGroup,
  nextGroupName,
  outermostCollapsed,
  outermostMembers,
  readGroupTree,
  settleGroups,
} from "./groups";

import type { Group, Place, Transition } from "../types/sdcpn";
import type { GroupedNet } from "./groups";

const place = (id: string, groupId?: string): Place => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...(groupId === undefined ? {} : { groupId }),
});

const transition = (id: string, groupId?: string): Transition => ({
  id,
  name: id,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
  ...(groupId === undefined ? {} : { groupId }),
});

const group = (id: string, groupId?: string): Group => ({
  id,
  name: id,
  ...(groupId === undefined ? {} : { groupId }),
});

/**
 * line
 * ├── p1
 * └── station
 *     ├── p2
 *     └── t1
 * p3, t2 at the top level
 */
const nestedNet = (): GroupedNet => ({
  places: [place("p1", "line"), place("p2", "station"), place("p3")],
  transitions: [transition("t1", "station"), transition("t2")],
  groups: [group("line"), group("station", "line")],
});

const shape = (net: GroupedNet) => ({
  groups: (net.groups ?? []).map(({ id, groupId }) => [id, groupId ?? null]),
  nodes: [...net.places, ...net.transitions].map(({ id, groupId }) => [
    id,
    groupId ?? null,
  ]),
});

describe("readGroupTree", () => {
  test("resolves the nesting and the nodes of each group", () => {
    const tree = readGroupTree(nestedNet());

    expect(tree.roots.map(({ group: { id } }) => id)).toEqual(["line"]);
    const line = tree.byId.get("line")!;
    expect(line.depth).toBe(0);
    expect(line.nodes).toEqual([{ type: "place", id: "p1" }]);
    expect(line.groups.map(({ group: { id } }) => id)).toEqual(["station"]);

    const station = tree.byId.get("station")!;
    expect(station.depth).toBe(1);
    expect(station.parent).toBe(line);
    expect(station.nodes).toEqual([
      { type: "place", id: "p2" },
      { type: "transition", id: "t1" },
    ]);
    expect(groupNodes(line).map(({ id }) => id)).toEqual(["p1", "p2", "t1"]);
    expect(tree.groupOfNode.has("p3")).toBe(false);
  });

  test("reads a pointer to no group as absent", () => {
    const tree = readGroupTree({
      places: [place("p1", "gone")],
      transitions: [],
      groups: [group("a", "gone")],
    });

    expect(tree.roots.map(({ group: { id } }) => id)).toEqual(["a"]);
    expect(tree.groupOfNode.size).toBe(0);
  });

  test("reads the groups of a cycle as top-level groups", () => {
    const tree = readGroupTree({
      places: [place("p1", "c")],
      transitions: [],
      groups: [group("a", "b"), group("b", "a"), group("c", "a")],
    });

    expect(tree.roots.map(({ group: { id } }) => id)).toEqual(["a", "b"]);
    // A group that hangs off the cycle keeps its place under it.
    expect(tree.byId.get("c")!.parent?.group.id).toBe("a");
    expect(tree.byId.get("c")!.depth).toBe(1);
  });

  test("reads a group that names itself as a top-level group", () => {
    const tree = readGroupTree({
      places: [],
      transitions: [],
      groups: [group("a", "a")],
    });

    expect(tree.roots).toHaveLength(1);
  });
});

describe("outermostCollapsed", () => {
  test("is the collapsed group nearest the top level", () => {
    const tree = readGroupTree(nestedNet());
    const collapsed = new Set(["line", "station"]);

    expect(
      outermostCollapsed(tree.groupOfNode.get("p2"), collapsed)?.group.id,
    ).toBe("line");
    expect(
      outermostCollapsed(tree.groupOfNode.get("p2"), new Set(["station"]))
        ?.group.id,
    ).toBe("station");
    expect(
      outermostCollapsed(tree.groupOfNode.get("p3"), collapsed),
    ).toBeUndefined();
    expect(
      outermostCollapsed(tree.groupOfNode.get("p2"), new Set()),
    ).toBeUndefined();
  });
});

describe("outermostMembers and commonGroup", () => {
  test("drop a member that another member holds", () => {
    const tree = readGroupTree(nestedNet());

    expect(
      outermostMembers(tree, [
        { type: "place", id: "p2" },
        { type: "group", id: "station" },
        { type: "place", id: "p3" },
        { type: "place", id: "p3" },
      ]),
    ).toEqual([
      { type: "group", id: "station" },
      { type: "place", id: "p3" },
    ]);
  });

  test("find the deepest group holding every member", () => {
    const tree = readGroupTree(nestedNet());

    expect(
      commonGroup(tree, [
        { type: "place", id: "p2" },
        { type: "transition", id: "t1" },
      ])?.group.id,
    ).toBe("station");
    expect(
      commonGroup(tree, [
        { type: "place", id: "p1" },
        { type: "transition", id: "t1" },
      ])?.group.id,
    ).toBe("line");
    expect(
      commonGroup(tree, [
        { type: "place", id: "p1" },
        { type: "place", id: "p3" },
      ]),
    ).toBeNull();
    expect(
      commonGroup(tree, [{ type: "group", id: "station" }])?.group.id,
    ).toBe("line");
  });
});

describe("addGroupAround", () => {
  test("groups top-level nodes and names the group", () => {
    const net: GroupedNet = {
      places: [place("p1"), place("p2")],
      transitions: [transition("t1")],
    };

    addGroupAround(net, {
      id: "g",
      members: [
        { type: "place", id: "p1" },
        { type: "transition", id: "t1" },
      ],
    });

    expect(net.groups).toEqual([{ id: "g", name: "Group 1" }]);
    expect(shape(net).nodes).toEqual([
      ["p1", "g"],
      ["p2", null],
      ["t1", "g"],
    ]);
  });

  test("nests the group in the group that holds every member", () => {
    const net = nestedNet();

    addGroupAround(net, {
      id: "inner",
      name: "Inner",
      members: [
        { type: "place", id: "p2" },
        { type: "transition", id: "t1" },
      ],
    });

    expect(shape(net).groups).toEqual([
      ["line", null],
      ["station", "line"],
      ["inner", "station"],
    ]);
    expect(net.places[1]!.groupId).toBe("inner");
    expect(net.places[0]!.groupId).toBe("line");
  });

  test("groups a group with a node from elsewhere", () => {
    const net = nestedNet();

    addGroupAround(net, {
      id: "outer",
      members: [
        { type: "group", id: "station" },
        { type: "place", id: "p3" },
      ],
    });

    expect(shape(net).groups).toEqual([
      ["line", null],
      ["station", "outer"],
      ["outer", null],
    ]);
    expect(net.places[2]!.groupId).toBe("outer");
    // What the moved group holds stays in it.
    expect(net.places[1]!.groupId).toBe("station");
  });

  test("refuses no member, an unknown member and a taken id", () => {
    const net = nestedNet();

    expect(() => addGroupAround(net, { id: "g", members: [] })).toThrow(
      "at least one node",
    );
    expect(() =>
      addGroupAround(net, {
        id: "g",
        members: [{ type: "place", id: "nope" }],
      }),
    ).toThrow("Place ID `nope` does not exist");
    expect(() =>
      addGroupAround(net, {
        id: "line",
        members: [{ type: "place", id: "p3" }],
      }),
    ).toThrow("already exists");
    expect(shape(net)).toEqual(shape(nestedNet()));
  });
});

describe("dissolveGroup", () => {
  test("moves what the group holds to the group it was nested in", () => {
    const net = nestedNet();

    dissolveGroup(net, "station");

    expect(shape(net)).toEqual({
      groups: [["line", null]],
      nodes: [
        ["p1", "line"],
        ["p2", "line"],
        ["p3", null],
        ["t1", "line"],
        ["t2", null],
      ],
    });
  });

  test("lifts nested groups to the top level and drops the list when empty", () => {
    const net = nestedNet();

    dissolveGroup(net, "line");
    expect(shape(net).groups).toEqual([["station", null]]);
    expect(net.places[0]!.groupId).toBeUndefined();

    dissolveGroup(net, "station");
    expect(net.groups).toBeUndefined();
    expect(Object.hasOwn(net.places[1]!, "groupId")).toBe(false);
  });
});

describe("moveIntoGroup", () => {
  test("moves nodes into a group and out of every group", () => {
    const net = nestedNet();

    moveIntoGroup(net, [{ type: "place", id: "p3" }], "station");
    expect(net.places[2]!.groupId).toBe("station");

    moveIntoGroup(net, [{ type: "place", id: "p1" }], null);
    expect(Object.hasOwn(net.places[0]!, "groupId")).toBe(false);
  });

  test("removes a group left without a node", () => {
    const net = nestedNet();

    moveIntoGroup(
      net,
      [
        { type: "place", id: "p2" },
        { type: "transition", id: "t1" },
      ],
      null,
    );

    expect(shape(net).groups).toEqual([["line", null]]);
  });

  test("refuses to move a group into itself or a group nested in it", () => {
    const net = nestedNet();

    expect(() =>
      moveIntoGroup(net, [{ type: "group", id: "line" }], "station"),
    ).toThrow("cannot move into itself");
    expect(() =>
      moveIntoGroup(net, [{ type: "group", id: "line" }], "line"),
    ).toThrow("cannot move into itself");
    expect(() =>
      moveIntoGroup(net, [{ type: "place", id: "p1" }], "nope"),
    ).toThrow("Group ID `nope` does not exist");
    expect(shape(net)).toEqual(shape(nestedNet()));
  });
});

describe("settleGroups", () => {
  test("writes out the pointers that read as absent", () => {
    const net: GroupedNet = {
      places: [place("p1", "gone"), place("p2", "a"), place("p3", "b")],
      transitions: [],
      groups: [group("a", "b"), group("b", "a"), group("empty")],
    };

    settleGroups(net);

    expect(shape(net)).toEqual({
      groups: [
        ["a", null],
        ["b", null],
      ],
      nodes: [
        ["p1", null],
        ["p2", "a"],
        ["p3", "b"],
      ],
    });
  });

  test("clears every pointer of a net without a group list", () => {
    const net: GroupedNet = { places: [place("p1", "gone")], transitions: [] };

    settleGroups(net);

    expect(Object.hasOwn(net.places[0]!, "groupId")).toBe(false);
  });
});

describe("nextGroupName", () => {
  test("takes the lowest free number", () => {
    expect(nextGroupName([{ name: "Group 1" }, { name: "Group 3" }])).toBe(
      "Group 2",
    );
  });
});
