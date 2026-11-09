import { describe, expect, it } from "vitest";

import {
  closeWindow,
  concealView,
  type DockLayout,
  findView,
  getDockInsets,
  moveView,
  placedViewIds,
  reconcileLayout,
  revealView,
  setDockOpen,
  shownViewId,
} from "./dock-layout";
import { canDockAt, createDefaultLayout } from "./dock-view";
import { parseDockLayout } from "./parse-dock-layout";

const views = [
  { id: "entities", home: "left" },
  { id: "nets", home: "left" },
  { id: "properties", home: "right" },
  { id: "diagnostics", home: "bottom" },
  { id: "timeline", home: "bottom" },
] as const;

const initial = (): DockLayout =>
  createDefaultLayout(views, {
    left: { size: 280, open: true },
    right: { size: 450, open: true },
    bottom: { size: 180, open: false },
  });

const groupIdOf = (layout: DockLayout, viewId: string) => {
  const placement = findView(layout, viewId);
  if (!placement) {
    throw new Error(`${viewId} should be placed`);
  }
  return placement.group.id;
};

const always = () => true;

describe("moveView", () => {
  it("joins a view to another group as its shown tab", () => {
    const layout = initial();
    const moved = moveView(layout, "diagnostics", {
      kind: "group",
      groupId: groupIdOf(layout, "properties"),
      index: 0,
    });

    expect(moved.docks.right.groups[0]?.viewIds).toEqual([
      "diagnostics",
      "properties",
    ]);
    expect(moved.docks.right.groups[0]?.activeViewId).toBe("diagnostics");
    expect(moved.docks.bottom.groups[0]?.viewIds).toEqual(["timeline"]);
  });

  it("reorders a tab inside its own group", () => {
    const layout = initial();
    const moved = moveView(layout, "entities", {
      kind: "group",
      groupId: groupIdOf(layout, "entities"),
      index: 2,
    });

    expect(moved.docks.left.groups[0]?.viewIds).toEqual(["nets", "entities"]);
  });

  it("splits a dock, sharing the weight of the group it splits", () => {
    const layout = initial();
    const moved = moveView(layout, "nets", {
      kind: "split",
      groupId: groupIdOf(layout, "entities"),
      edge: "after",
    });

    expect(moved.docks.left.groups.map((group) => group.viewIds)).toEqual([
      ["entities"],
      ["nets"],
    ]);
    expect(moved.docks.left.groups.map((group) => group.weight)).toEqual([
      0.5, 0.5,
    ]);
  });

  it("leaves a lone view where it is when split against its own group", () => {
    const layout = initial();
    const moved = moveView(layout, "properties", {
      kind: "split",
      groupId: groupIdOf(layout, "properties"),
      edge: "before",
    });

    expect(moved).toBe(layout);
  });

  it("drops the group a move empties and opens the dock it lands in", () => {
    const layout = initial();
    const moved = moveView(layout, "properties", {
      kind: "dock",
      side: "bottom",
    });

    expect(moved.docks.right.groups).toEqual([]);
    expect(moved.docks.bottom.groups.map((group) => group.viewIds)).toEqual([
      ["diagnostics", "timeline"],
      ["properties"],
    ]);
    expect(moved.docks.bottom.open).toBe(true);
  });

  it("floats a view in a window of its own, and closing it docks it home", () => {
    const rect = { x: 100, y: 80, width: 360, height: 320 };
    const floated = moveView(initial(), "nets", { kind: "float", rect });

    expect(floated.floating).toHaveLength(1);
    expect(floated.floating[0]?.rect).toEqual(rect);
    expect(floated.docks.left.groups[0]?.viewIds).toEqual(["entities"]);

    const windowId = floated.floating[0]?.id ?? "";
    const closed = closeWindow(floated, windowId, () => "left");

    expect(closed.floating).toEqual([]);
    expect(closed.docks.left.groups[0]?.viewIds).toEqual(["entities", "nets"]);
  });

  it("mints distinct ids for every group and window it creates", () => {
    const rect = { x: 0, y: 0, width: 300, height: 200 };
    const once = moveView(initial(), "nets", { kind: "float", rect });
    const twice = moveView(once, "timeline", { kind: "float", rect });
    const ids = twice.floating.flatMap((window) => [
      window.id,
      window.group.id,
    ]);

    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("revealView and concealView", () => {
  it("opens a closed dock for a view and closes it once the view goes", () => {
    const revealed = revealView(initial(), "timeline");

    expect(revealed.docks.bottom.open).toBe(true);
    expect(revealed.docks.bottom.openedFor).toBe("timeline");
    expect(revealed.docks.bottom.groups[0]?.activeViewId).toBe("timeline");
    expect(concealView(revealed, "timeline").docks.bottom.open).toBe(false);
  });

  it("keeps a dock the user opened when the revealed view goes", () => {
    const opened = setDockOpen(initial(), "bottom", true);
    const revealed = revealView(opened, "timeline");

    expect(revealed.docks.bottom.openedFor).toBeNull();
    expect(concealView(revealed, "timeline").docks.bottom.open).toBe(true);
  });
});

describe("shownViewId", () => {
  it("falls back to the first available tab and returns to the chosen one", () => {
    const layout = revealView(initial(), "timeline");
    const [group] = layout.docks.bottom.groups;
    if (!group) {
      throw new Error("the bottom dock should hold a group");
    }

    expect(shownViewId(group, (id) => id !== "timeline")).toBe("diagnostics");
    expect(shownViewId(group, always)).toBe("timeline");
    expect(shownViewId(group, () => false)).toBeNull();
  });
});

describe("reconcileLayout", () => {
  it("drops unknown views and places new ones in their home dock", () => {
    const stored = moveView(initial(), "nets", {
      kind: "float",
      rect: { x: 0, y: 0, width: 300, height: 200 },
    });
    const reconciled = reconcileLayout(stored, [
      { id: "entities", home: "left" },
      { id: "properties", home: "right" },
      { id: "diagnostics", home: "bottom" },
      { id: "timeline", home: "bottom" },
      { id: "search", home: "left" },
    ]);

    expect(reconciled.floating).toEqual([]);
    expect(reconciled.docks.left.groups[0]?.viewIds).toEqual([
      "entities",
      "search",
    ]);
    expect(placedViewIds(reconciled).toSorted()).toEqual(
      [
        "diagnostics",
        "entities",
        "properties",
        "search",
        "timeline",
      ].toSorted(),
    );
  });

  it("starts a group for a new view whose home dock is empty", () => {
    const emptied = moveView(initial(), "properties", {
      kind: "dock",
      side: "left",
    });
    const reconciled = reconcileLayout(emptied, [
      ...views,
      { id: "inspector", home: "right" },
    ]);

    expect(reconciled.docks.right.groups.map((group) => group.viewIds)).toEqual(
      [["inspector"]],
    );
  });
});

describe("getDockInsets", () => {
  it("counts only docks that are open and have an available view", () => {
    const layout = initial();

    expect(getDockInsets(layout, always, 8)).toEqual({
      left: 288,
      right: 458,
      bottom: 0,
    });
    expect(getDockInsets(layout, (id) => id !== "properties", 0)).toMatchObject(
      { right: 0 },
    );
  });
});

describe("canDockAt", () => {
  it("keeps horizontal views on the bottom and vertical ones on the sides", () => {
    expect(canDockAt({ orientation: "horizontal" }, "bottom")).toBe(true);
    expect(canDockAt({ orientation: "horizontal" }, "left")).toBe(false);
    expect(canDockAt({ orientation: "vertical" }, "bottom")).toBe(false);
    expect(canDockAt({}, "right")).toBe(true);
  });
});

describe("parseDockLayout", () => {
  it("reads back what the dock writes, dropping a borrowed dock", () => {
    const revealed = revealView(initial(), "timeline");
    const stored: unknown = JSON.parse(JSON.stringify(revealed));

    expect(parseDockLayout(stored)).toEqual({
      ...revealed,
      docks: {
        ...revealed.docks,
        bottom: { ...revealed.docks.bottom, openedFor: null },
      },
    });
  });

  it("rejects anything else whole", () => {
    expect(parseDockLayout(null)).toBeNull();
    expect(parseDockLayout({ docks: {}, floating: [], nextId: 0 })).toBeNull();
    const broken: unknown = JSON.parse(
      JSON.stringify({
        ...initial(),
        floating: [{ id: "window-1", rect: { x: 0 }, group: {} }],
      }),
    );
    expect(parseDockLayout(broken)).toBeNull();
  });
});
