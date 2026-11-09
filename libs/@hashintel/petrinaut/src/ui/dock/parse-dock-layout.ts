/**
 * Reads a stored dock layout back. Storage is untrusted: anything that is not
 * the shape the dock writes is rejected whole, and the caller starts from its
 * default layout instead.
 */

import {
  dockSides,
  type DockArea,
  type DockGroup,
  type DockLayout,
} from "./dock-layout";

import type { Rect } from "@hashintel/petrinaut-core";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const parseGroup = (value: unknown): DockGroup | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.activeViewId !== "string" ||
    !isFiniteNumber(value.weight) ||
    value.weight <= 0 ||
    !Array.isArray(value.viewIds) ||
    !value.viewIds.every((viewId) => typeof viewId === "string")
  ) {
    return null;
  }
  return {
    id: value.id,
    viewIds: value.viewIds,
    activeViewId: value.activeViewId,
    weight: value.weight,
  };
};

const parseGroups = (value: unknown): DockGroup[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  const groups = value.map(parseGroup);
  return groups.every((group) => group !== null) ? groups : null;
};

const parseDock = (value: unknown): DockArea | null => {
  if (
    !isRecord(value) ||
    !isFiniteNumber(value.size) ||
    typeof value.open !== "boolean"
  ) {
    return null;
  }
  const groups = parseGroups(value.groups);
  return groups
    ? {
        size: value.size,
        open: value.open,
        // A borrowed dock is not worth restoring: it reopens when its view
        // is next revealed.
        openedFor: null,
        groups,
      }
    : null;
};

const parseRect = (value: unknown): Rect | null =>
  isRecord(value) &&
  isFiniteNumber(value.x) &&
  isFiniteNumber(value.y) &&
  isFiniteNumber(value.width) &&
  isFiniteNumber(value.height)
    ? { x: value.x, y: value.y, width: value.width, height: value.height }
    : null;

export const parseDockLayout = (value: unknown): DockLayout | null => {
  if (
    !isRecord(value) ||
    !isRecord(value.docks) ||
    !isFiniteNumber(value.nextId) ||
    !Array.isArray(value.floating)
  ) {
    return null;
  }
  const { docks } = value;
  const [left, right, bottom] = dockSides.map((side) => parseDock(docks[side]));
  if (!left || !right || !bottom) {
    return null;
  }
  const floating = value.floating.map((window: unknown) => {
    if (!isRecord(window) || typeof window.id !== "string") {
      return null;
    }
    const rect = parseRect(window.rect);
    const group = parseGroup(window.group);
    return rect && group ? { id: window.id, rect, group } : null;
  });
  if (!floating.every((window) => window !== null)) {
    return null;
  }
  return {
    docks: { left, right, bottom },
    floating,
    nextId: value.nextId,
  };
};
