import { describe, expect, it } from "vitest";

import {
  dropPreviewRect,
  type DropGeometry,
  resolveDropTarget,
} from "./dock-drop";

const workspace = { x: 0, y: 50, width: 1200, height: 800 };

const geometry: DropGeometry = {
  workspace,
  groups: [
    {
      groupId: "floating",
      side: null,
      rect: { x: 500, y: 200, width: 300, height: 200 },
      header: { x: 500, y: 200, width: 300, height: 32 },
      tabs: [{ x: 504, y: 204, width: 80, height: 24 }],
    },
    {
      groupId: "left",
      side: "left",
      rect: { x: 0, y: 50, width: 280, height: 800 },
      header: { x: 0, y: 50, width: 280, height: 32 },
      tabs: [
        { x: 4, y: 54, width: 80, height: 24 },
        { x: 88, y: 54, width: 60, height: 24 },
      ],
    },
    {
      groupId: "bottom",
      side: "bottom",
      rect: { x: 280, y: 670, width: 920, height: 180 },
      header: { x: 280, y: 670, width: 920, height: 32 },
      tabs: [{ x: 284, y: 674, width: 90, height: 24 }],
    },
  ],
};

const anywhere = () => true;
const floatingSize = { width: 300, height: 240 };

describe("resolveDropTarget", () => {
  it("inserts a tab between the tabs it lands between", () => {
    expect(
      resolveDropTarget({
        pointer: { x: 90, y: 60 },
        geometry,
        canDockAt: anywhere,
        floatingSize,
      }),
    ).toEqual({ kind: "group", groupId: "left", index: 1 });
  });

  it("splits a side dock near a group's top or bottom", () => {
    expect(
      resolveDropTarget({
        pointer: { x: 100, y: 800 },
        geometry,
        canDockAt: anywhere,
        floatingSize,
      }),
    ).toEqual({ kind: "split", groupId: "left", edge: "after" });
  });

  it("splits the bottom dock across, near a group's left or right", () => {
    expect(
      resolveDropTarget({
        pointer: { x: 300, y: 760 },
        geometry,
        canDockAt: anywhere,
        floatingSize,
      }),
    ).toEqual({ kind: "split", groupId: "bottom", edge: "before" });
  });

  it("prefers the floating window in front of a dock", () => {
    expect(
      resolveDropTarget({
        pointer: { x: 600, y: 300 },
        geometry,
        canDockAt: anywhere,
        floatingSize,
      }),
    ).toEqual({ kind: "group", groupId: "floating", index: 1 });
  });

  it("docks along an empty workspace edge", () => {
    expect(
      resolveDropTarget({
        pointer: { x: 1180, y: 300 },
        geometry,
        canDockAt: anywhere,
        floatingSize,
      }),
    ).toEqual({ kind: "dock", side: "right" });
  });

  it("floats a view that may not dock where it is dropped", () => {
    const target = resolveDropTarget({
      pointer: { x: 100, y: 400 },
      geometry,
      canDockAt: (side) => side === "bottom",
      floatingSize,
    });

    expect(target).toEqual({
      kind: "float",
      rect: { x: 0, y: 334, width: 300, height: 240 },
    });
  });
});

describe("dropPreviewRect", () => {
  it("previews a split as the half of the group it takes", () => {
    expect(
      dropPreviewRect({
        target: { kind: "split", groupId: "bottom", edge: "after" },
        geometry,
        dockSize: () => 300,
      }),
    ).toEqual({ x: 740, y: 670, width: 460, height: 180 });
  });

  it("previews a floating window in client coordinates", () => {
    expect(
      dropPreviewRect({
        target: {
          kind: "float",
          rect: { x: 10, y: 20, width: 100, height: 100 },
        },
        geometry,
        dockSize: () => 300,
      }),
    ).toEqual({ x: 10, y: 70, width: 100, height: 100 });
  });
});
