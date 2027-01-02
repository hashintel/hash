/**
 * Viewport arithmetic shared by every renderer: fitting the net into the
 * container and bringing a selection into the part the panels leave visible,
 * or the objects of a tour into the part the windows leave visible too.
 */

import { getMinZoomForBounds, ZOOM_PADDING } from "@hashintel/petrinaut-core";

import {
  BOTTOM_BAR_GAP,
  BOTTOM_BAR_HEIGHT,
  VIEWPORT_CONTROLS_CLEARANCE,
} from "../../shared/ui-constants";

import type { CanvasInsets } from "../../shared/use-canvas-insets";
import type { CanvasViewport } from "./canvas-renderer";
import type { Rect, Size } from "@hashintel/petrinaut-core";

export type CanvasViewportInsets = {
  readonly left?: number;
  readonly right?: number;
  readonly top?: number;
  readonly bottom?: number;
};

/** Screen pixels kept free around what is brought into view. */
const margin = 32;

/**
 * What an object brought into view keeps clear of: the panels, the controls
 * floating over the canvas, and a margin. The viewport controls run up the
 * right edge, and the bottom bar sits above the bottom panel.
 */
export const clearanceOf = (insets: CanvasInsets): CanvasViewportInsets => ({
  left: insets.left + margin,
  top: margin,
  right: insets.right + VIEWPORT_CONTROLS_CLEARANCE + margin,
  bottom: insets.bottom + BOTTOM_BAR_GAP + BOTTOM_BAR_HEIGHT + margin,
});

/** The canvas never zooms in past this when fitting the net into view. */
export const MAX_FIT_ZOOM = 1.1;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/**
 * The viewport that fits `bounds` into `container`: `padding` is the fraction
 * of the bounds left free around them, the zoom is clamped to the given
 * range, and the bounds sit centred.
 */
export const fitViewportToBounds = (
  bounds: Rect,
  container: Size,
  minZoom: number,
  maxZoom: number,
  padding: number,
  insets: CanvasViewportInsets = {},
): CanvasViewport => {
  const left = insets.left ?? 0;
  const right = insets.right ?? 0;
  const top = insets.top ?? 0;
  const bottom = insets.bottom ?? 0;
  const availableWidth = Math.max(1, container.width - left - right);
  const availableHeight = Math.max(1, container.height - top - bottom);
  const zoom = clamp(
    Math.min(
      availableWidth / (bounds.width * (1 + padding)),
      availableHeight / (bounds.height * (1 + padding)),
    ),
    minZoom,
    maxZoom,
  );
  return {
    zoom,
    x: left + availableWidth / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: top + availableHeight / 2 - (bounds.y + bounds.height / 2) * zoom,
  };
};

/**
 * The viewport centred on the given net bounds, respecting the same zoom
 * limits as the rest of the canvas. Null when there is nothing to fit.
 */
export const fitSceneViewport = (
  bounds: Rect | null,
  container: Size,
  insets: CanvasViewportInsets = {},
): CanvasViewport | null =>
  !bounds || bounds.width === 0 || bounds.height === 0
    ? null
    : fitViewportToBounds(
        bounds,
        container,
        getMinZoomForBounds(bounds, container),
        MAX_FIT_ZOOM,
        ZOOM_PADDING,
        insets,
      );

/** A rectangle by its edges, from the top left of the canvas container. */
export type ScreenArea = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

/** The screen rectangle of the container that `insets` leave uncovered. */
export const uncoveredArea = (
  container: Size,
  insets: CanvasViewportInsets,
): ScreenArea => ({
  left: insets.left ?? 0,
  top: insets.top ?? 0,
  right: container.width - (insets.right ?? 0),
  bottom: container.height - (insets.bottom ?? 0),
});

/** The insets that leave `area` uncovered: the way back from {@link uncoveredArea}. */
export const insetsAround = (
  area: ScreenArea,
  container: Size,
): CanvasViewportInsets => ({
  left: area.left,
  top: area.top,
  right: container.width - area.right,
  bottom: container.height - area.bottom,
});

/** Screen pixels kept free between a window and what is shown beside it. */
const windowGap = 16;

/** A part of the canvas with a shorter side than this has no room for an object. */
const minClearSide = 140;

/**
 * The largest rectangle of `area` that no window covers, or `area` itself when
 * the windows leave none with room for an object.
 */
const clearOfWindows = (
  area: ScreenArea,
  windows: readonly ScreenArea[],
): ScreenArea => {
  let clear = area;
  let clearSize = 0;
  const consider = (candidate: ScreenArea) => {
    const width = candidate.right - candidate.left;
    const height = candidate.bottom - candidate.top;
    if (Math.min(width, height) >= minClearSide && width * height > clearSize) {
      clear = candidate;
      clearSize = width * height;
    }
  };

  // Each side of the largest one is a side of the area or of a window. Between
  // a left and a right side, it is the highest gap over, under or between the
  // windows there.
  const byTop = windows.toSorted((a, b) => a.top - b.top);
  for (const left of [area.left, ...windows.map((window) => window.right)]) {
    for (const right of [area.right, ...windows.map((window) => window.left)]) {
      const column = {
        left: Math.max(left, area.left),
        right: Math.min(right, area.right),
      };
      let { top } = area;
      for (const window of byTop) {
        if (window.left < column.right && window.right > column.left) {
          consider({
            ...column,
            top,
            bottom: Math.min(window.top, area.bottom),
          });
          top = Math.max(top, window.bottom);
        }
      }
      consider({ ...column, top, bottom: area.bottom });
    }
  }

  return clear;
};

/**
 * The part of the canvas to show the objects of a tour in, from its top left:
 * clear of the panels, of the controls over the canvas, and of the windows over
 * the editor. `canvas` and `windows` are boxes on the page.
 */
export const clearAreaOf = (
  canvas: Rect,
  insets: CanvasInsets,
  windows: readonly Rect[],
): ScreenArea =>
  clearOfWindows(
    uncoveredArea(canvas, clearanceOf(insets)),
    windows.map(({ x, y, width, height }) => ({
      left: x - canvas.x - windowGap,
      top: y - canvas.y - windowGap,
      right: x - canvas.x + width + windowGap,
      bottom: y - canvas.y + height + windowGap,
    })),
  );

/** Whether a scene point shows through the part `insets` leave uncovered. */
export const isScenePointInView = (
  point: { x: number; y: number },
  viewport: CanvasViewport,
  container: Size,
  insets: CanvasViewportInsets,
): boolean => {
  const area = uncoveredArea(container, insets);
  const x = point.x * viewport.zoom + viewport.x;
  const y = point.y * viewport.zoom + viewport.y;
  return x >= area.left && x <= area.right && y >= area.top && y <= area.bottom;
};

/** How far a span has to move to lie inside a range it fits in. */
const shiftInto = (start: number, end: number, min: number, max: number) =>
  start < min ? min - start : end > max ? max - end : 0;

/**
 * The viewport that brings `bounds`, in scene coordinates, inside the part of
 * the container that `insets` leave uncovered. Null when they are there
 * already, or cannot be brought there.
 *
 * It pans as little as it can, so a node half under a panel slides just far
 * enough out. Bounds too large for the area stay put along the axis they
 * overflow while any of them shows, as when they were picked on the canvas,
 * where zooming out under the pointer would jolt. Out of view altogether,
 * they are fitted: centred, and zoomed out no further than `minZoom`.
 */
export const revealBounds = ({
  bounds,
  viewport,
  container,
  insets,
  minZoom,
}: {
  bounds: Rect;
  viewport: CanvasViewport;
  container: Size;
  insets: CanvasViewportInsets;
  minZoom: number;
}): CanvasViewport | null => {
  const area = uncoveredArea(container, insets);
  const width = area.right - area.left;
  const height = area.bottom - area.top;
  if (width <= 0 || height <= 0) {
    return null;
  }

  const { zoom } = viewport;
  const left = bounds.x * zoom + viewport.x;
  const top = bounds.y * zoom + viewport.y;
  const right = left + bounds.width * zoom;
  const bottom = top + bounds.height * zoom;

  const fitsAcross = right - left <= width;
  const fitsDown = bottom - top <= height;
  const shows =
    right > area.left &&
    left < area.right &&
    bottom > area.top &&
    top < area.bottom;
  if (!(fitsAcross && fitsDown) && !shows) {
    return fitViewportToBounds(bounds, container, minZoom, zoom, 0, insets);
  }

  const dx = fitsAcross ? shiftInto(left, right, area.left, area.right) : 0;
  const dy = fitsDown ? shiftInto(top, bottom, area.top, area.bottom) : 0;
  return dx === 0 && dy === 0
    ? null
    : { x: viewport.x + dx, y: viewport.y + dy, zoom };
};
