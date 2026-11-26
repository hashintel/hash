import { describe, expect, it } from "vitest";

import { readGroupTree } from "@hashintel/petrinaut-core";

import {
  collapsedGroupDimensions,
  groupBoxes,
  groupFrameHeaderHeight,
  groupFramePadding,
} from "./group-boxes";

import type { CanvasBox } from "./group-boxes";
import type { Group, Place } from "@hashintel/petrinaut-core";

const place = (id: string, groupId?: string): Place => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...(groupId === undefined ? {} : { groupId }),
});

/** Every node is 100 by 40. `a` and `b` are in `inner`, which is in `outer` with `c`. */
const boxes: Record<string, CanvasBox> = {
  a: { position: { x: 0, y: 0 }, width: 100, height: 40 },
  b: { position: { x: 200, y: 0 }, width: 100, height: 40 },
  c: { position: { x: 100, y: 300 }, width: 100, height: 40 },
};

const nested: Group[] = [
  { id: "outer", name: "Outer" },
  { id: "inner", name: "Inner", groupId: "outer" },
];

const boxesOf = (collapsed: string[] = [], groups: Group[] = nested) =>
  groupBoxes(
    readGroupTree({
      places: [place("a", "inner"), place("b", "inner"), place("c", "outer")],
      transitions: [],
      groups,
    }),
    (id) => boxes[id],
    new Set(collapsed),
  );

const pad = groupFramePadding;
const header = groupFrameHeaderHeight;

describe("groupBoxes", () => {
  it("frames what a group holds, with room for its label above", () => {
    const inner = boxesOf().get("inner")!;

    // The nodes span x -50..250 and y -20..20.
    expect(inner).toEqual({
      collapsed: false,
      position: { x: 100, y: -header / 2 },
      width: 300 + 2 * pad,
      height: 40 + 2 * pad + header,
    });
  });

  it("frames a group around the frames of the groups in it", () => {
    const drawn = boxesOf();
    const inner = drawn.get("inner")!;
    const outer = drawn.get("outer")!;

    const top = (box: CanvasBox) => box.position.y - box.height / 2;
    const left = (box: CanvasBox) => box.position.x - box.width / 2;
    expect(top(outer)).toBe(top(inner) - pad - header);
    expect(left(outer)).toBe(left(inner) - pad);
    // Down to `c`, which the outer group holds itself.
    expect(outer.position.y + outer.height / 2).toBe(320 + pad);
  });

  it("draws a collapsed group as a card at the centre of what it holds", () => {
    const inner = boxesOf(["inner"]).get("inner")!;

    expect(inner).toEqual({
      collapsed: true,
      position: { x: 100, y: 0 },
      ...collapsedGroupDimensions,
    });
  });

  it("draws no group inside a collapsed one, and none that holds no node", () => {
    const drawn = boxesOf(
      ["outer"],
      [...nested, { id: "empty", name: "Empty" }],
    );

    expect([...drawn.keys()]).toEqual(["outer"]);
  });
});
