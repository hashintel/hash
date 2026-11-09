/**
 * Moving and resizing a floating window inside the workspace. Pure, so the
 * pointer gestures only feed deltas through them.
 */

import type { FloatingResizeDirection } from "../views/shared/floating-resize-handles";
import type { Rect, Size } from "@hashintel/petrinaut-core";

export const minFloatingSize: Size = { width: 220, height: 140 };

/** How much of a window's header stays inside the workspace when moved. */
const keptVisible = 48;

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

/**
 * The window moved by `delta`. It may hang off the right and bottom edges,
 * but enough of its header stays inside to grab it again, and it never goes
 * above the top edge, where the header would be out of reach.
 */
export const moveFloatingRect = (
  rect: Rect,
  delta: { x: number; y: number },
  bounds: Size,
): Rect => ({
  ...rect,
  x: clamp(
    rect.x + delta.x,
    keptVisible - rect.width,
    bounds.width - keptVisible,
  ),
  y: clamp(rect.y + delta.y, 0, bounds.height - keptVisible),
});

/** The window resized by dragging one of its edges or corners by `delta`. */
export const resizeFloatingRect = (
  rect: Rect,
  direction: FloatingResizeDirection,
  delta: { x: number; y: number },
  bounds: Size,
  min: Size = minFloatingSize,
): Rect => {
  let { x, y, width, height } = rect;
  if (direction.includes("left")) {
    const right = rect.x + rect.width;
    x = clamp(rect.x + delta.x, 0, right - min.width);
    width = right - x;
  } else if (direction.includes("right")) {
    width = clamp(rect.width + delta.x, min.width, bounds.width - rect.x);
  }
  if (direction.includes("top")) {
    const bottom = rect.y + rect.height;
    y = clamp(rect.y + delta.y, 0, bottom - min.height);
    height = bottom - y;
  } else if (direction.includes("bottom")) {
    height = clamp(rect.height + delta.y, min.height, bounds.height - rect.y);
  }
  return { x, y, width, height };
};
