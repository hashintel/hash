/**
 * Where a dragged tab lands, worked out from the pointer and the measured
 * geometry of the workspace. Pure, so the drag gesture only measures, asks,
 * and draws the answer.
 */

import type { DockDropTarget, DockSide } from "./dock-layout";
import type { Rect, Size } from "@hashintel/petrinaut-core";

type Point = { readonly x: number; readonly y: number };

/** One tab group as measured on screen, in client coordinates. */
export type DropGroupGeometry = {
  readonly groupId: string;
  /** The dock holding the group, or null for a floating window. */
  readonly side: DockSide | null;
  readonly rect: Rect;
  /** The header strip that holds the tabs. */
  readonly header: Rect;
  /** The group's tabs, in order. */
  readonly tabs: readonly Rect[];
};

export type DropGeometry = {
  readonly workspace: Rect;
  /** Front to back: floating windows first, frontmost first, then docks. */
  readonly groups: readonly DropGroupGeometry[];
};

/** How close to a workspace edge the pointer docks a view along it. */
export const dockEdgeZone = 56;

/** The fraction of a docked group, at each end, that splits it. */
const splitZone = 0.28;

const contains = (rect: Rect, point: Point) =>
  point.x >= rect.x &&
  point.x <= rect.x + rect.width &&
  point.y >= rect.y &&
  point.y <= rect.y + rect.height;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

/** The index a tab dropped at `x` takes among `tabs`. */
const tabIndexAt = (tabs: readonly Rect[], x: number) =>
  tabs.filter((tab) => tab.x + tab.width / 2 < x).length;

/** A floating window of `size` under the pointer, kept inside the workspace. */
export const floatingRectAt = (
  pointer: Point,
  workspace: Rect,
  size: Size,
): Rect => {
  const width = Math.min(size.width, workspace.width);
  const height = Math.min(size.height, workspace.height);
  return {
    x: clamp(pointer.x - workspace.x - width / 2, 0, workspace.width - width),
    // The pointer holds the window by its header, as it held the tab.
    y: clamp(pointer.y - workspace.y - 16, 0, workspace.height - height),
    width,
    height,
  };
};

const resolveOverGroup = (
  group: DropGroupGeometry,
  pointer: Point,
): DockDropTarget => {
  if (contains(group.header, pointer) || group.side === null) {
    return {
      kind: "group",
      groupId: group.groupId,
      index: contains(group.header, pointer)
        ? tabIndexAt(group.tabs, pointer.x)
        : group.tabs.length,
    };
  }
  // Groups stack down the side docks and run across the bottom one, so a
  // split happens along that axis.
  const along =
    group.side === "bottom"
      ? (pointer.x - group.rect.x) / group.rect.width
      : (pointer.y - group.rect.y) / group.rect.height;
  if (along < splitZone) {
    return { kind: "split", groupId: group.groupId, edge: "before" };
  }
  if (along > 1 - splitZone) {
    return { kind: "split", groupId: group.groupId, edge: "after" };
  }
  return { kind: "group", groupId: group.groupId, index: group.tabs.length };
};

const edgeSideAt = (workspace: Rect, pointer: Point): DockSide | null => {
  if (pointer.x - workspace.x < dockEdgeZone) {
    return "left";
  }
  if (workspace.x + workspace.width - pointer.x < dockEdgeZone) {
    return "right";
  }
  if (workspace.y + workspace.height - pointer.y < dockEdgeZone) {
    return "bottom";
  }
  return null;
};

/**
 * The target under the pointer. A group the view may not dock in, or a dock
 * edge it may not take, falls through to a floating window, so every drop
 * lands somewhere the view can live.
 */
export const resolveDropTarget = ({
  pointer,
  geometry,
  canDockAt,
  floatingSize,
}: {
  pointer: Point;
  geometry: DropGeometry;
  canDockAt: (side: DockSide) => boolean;
  floatingSize: Size;
}): DockDropTarget => {
  const group = geometry.groups.find((candidate) =>
    contains(candidate.rect, pointer),
  );
  if (group && (group.side === null || canDockAt(group.side))) {
    return resolveOverGroup(group, pointer);
  }
  const edge = group ? null : edgeSideAt(geometry.workspace, pointer);
  if (edge && canDockAt(edge)) {
    return { kind: "dock", side: edge };
  }
  return {
    kind: "float",
    rect: floatingRectAt(pointer, geometry.workspace, floatingSize),
  };
};

/**
 * Where the drop preview is drawn for a target, in client coordinates: the
 * group a tab joins, the half of a group a split takes, the band a new dock
 * fills, or the floating window itself.
 */
export const dropPreviewRect = ({
  target,
  geometry,
  dockSize,
}: {
  target: DockDropTarget;
  geometry: DropGeometry;
  dockSize: (side: DockSide) => number;
}): Rect | null => {
  const { workspace } = geometry;
  switch (target.kind) {
    case "group":
      return (
        geometry.groups.find((group) => group.groupId === target.groupId)
          ?.rect ?? null
      );
    case "split": {
      const group = geometry.groups.find(
        (candidate) => candidate.groupId === target.groupId,
      );
      if (!group) {
        return null;
      }
      const { rect } = group;
      if (group.side === "bottom") {
        const width = rect.width / 2;
        return {
          ...rect,
          x: target.edge === "before" ? rect.x : rect.x + width,
          width,
        };
      }
      const height = rect.height / 2;
      return {
        ...rect,
        y: target.edge === "before" ? rect.y : rect.y + height,
        height,
      };
    }
    case "dock": {
      if (target.side === "bottom") {
        const height = Math.min(dockSize("bottom"), workspace.height / 3);
        return {
          x: workspace.x,
          y: workspace.y + workspace.height - height,
          width: workspace.width,
          height,
        };
      }
      const width = Math.min(dockSize(target.side), workspace.width / 3);
      return {
        x:
          target.side === "left"
            ? workspace.x
            : workspace.x + workspace.width - width,
        y: workspace.y,
        width,
        height: workspace.height,
      };
    }
    case "float":
      return {
        ...target.rect,
        x: target.rect.x + workspace.x,
        y: target.rect.y + workspace.y,
      };
  }
};
