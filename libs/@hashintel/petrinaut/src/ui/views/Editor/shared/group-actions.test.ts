import { describe, expect, it } from "vitest";

import { groupMembersOf, planUngroup } from "./group-actions";

import type {
  GroupedNet,
  Place,
  SelectionItem,
  SelectionMap,
} from "@hashintel/petrinaut-core";

const place = (id: string, groupId?: string): Place => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...(groupId === undefined ? {} : { groupId }),
});

/** `a` is in `inner`, which is in `outer` with `b`; `c` is in no group. */
const net: GroupedNet = {
  places: [place("a", "inner"), place("b", "outer"), place("c")],
  transitions: [],
  groups: [
    { id: "outer", name: "Outer" },
    { id: "inner", name: "Inner", groupId: "outer" },
  ],
};

const selectionOf = (...items: SelectionItem[]): SelectionMap =>
  new Map(items.map((item) => [item.id, item]));

describe("groupMembersOf", () => {
  it("keeps the nodes and the groups of a selection", () => {
    expect(
      groupMembersOf(
        selectionOf(
          { type: "place", id: "a" },
          { type: "arc", id: "$A_a___t" },
          { type: "group", id: "inner" },
          { type: "parameter", id: "rate" },
        ),
      ),
    ).toEqual([
      { type: "place", id: "a" },
      { type: "group", id: "inner" },
    ]);
  });
});

describe("planUngroup", () => {
  it("removes a selected group and releases what it held", () => {
    expect(
      planUngroup(net, selectionOf({ type: "group", id: "outer" })),
    ).toEqual({
      kind: "dissolve",
      groupIds: ["outer"],
      released: [
        { type: "place", id: "b" },
        { type: "group", id: "inner" },
      ],
    });
  });

  it("releases no group that is removed with the group around it", () => {
    expect(
      planUngroup(
        net,
        selectionOf(
          { type: "group", id: "outer" },
          { type: "group", id: "inner" },
        ),
      ),
    ).toEqual({
      kind: "dissolve",
      groupIds: ["outer", "inner"],
      released: [
        { type: "place", id: "b" },
        { type: "place", id: "a" },
      ],
    });
  });

  it("moves selected nodes one group out, by the group they land in", () => {
    expect(
      planUngroup(
        net,
        selectionOf(
          { type: "place", id: "a" },
          { type: "place", id: "b" },
          { type: "place", id: "c" },
        ),
      ),
    ).toEqual({
      kind: "lift",
      moves: [
        { groupId: "outer", members: [{ type: "place", id: "a" }] },
        { groupId: null, members: [{ type: "place", id: "b" }] },
      ],
    });
  });

  it("is nothing for a selection that no group holds", () => {
    expect(
      planUngroup(net, selectionOf({ type: "place", id: "c" })),
    ).toBeNull();
    expect(planUngroup(net, selectionOf())).toBeNull();
  });
});
