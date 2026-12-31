/**
 * Viewport arithmetic shared by every renderer: fitting the net into the
 * container and bringing a selection into the part the panels leave visible.
 */

import { getMinZoomForBounds, ZOOM_PADDING } from "@hashintel/petrinaut-core";

import type { CanvasViewport } from "./canvas-renderer";
import type { Rect, Size } from "@hashintel/petrinaut-core";

export type CanvasViewportInsets = {
  readonly left?: number;
  readonly right?: number;
  readonly top?: number;
  readonly bottom?: number;
};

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

/** The screen rectangle of the container that `insets` leave uncovered. */
const uncoveredArea = (container: Size, insets: CanvasViewportInsets) => ({
  left: insets.left ?? 0,
  top: insets.top ?? 0,
  right: container.width - (insets.right ?? 0),
  bottom: container.height - (insets.bottom ?? 0),
});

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

/** Two viewports nearer than this, in pixels and in zoom, are the same view. */
const sameViewport = (a: CanvasViewport, b: CanvasViewport) =>
  Math.abs(a.x - b.x) < 0.5 &&
  Math.abs(a.y - b.y) < 0.5 &&
  Math.abs(a.zoom - b.zoom) < 0.001;

/**
 * The viewport that puts `bounds`, in scene coordinates, at the centre of the
 * part of the container that `insets` leave uncovered. Null when they are
 * there already, or when nothing is left uncovered.
 *
 * The zoom stays as it is between two limits. `context` holds the bounds and
 * what should show around them: where it would not fit, the view zooms out as
 * far as that takes, and no further than `readableZoom`, so a context that
 * needs an overview shows in part. Below `readableZoom` the view zooms in to
 * it. Between the two the user keeps the scale they chose.
 *
 * Only bounds too large to show whole at `readableZoom` take the view below
 * it, and no further than `minZoom`.
 */
export const centreOnBounds = ({
  bounds,
  context,
  viewport,
  container,
  insets,
  minZoom,
  readableZoom,
}: {
  bounds: Rect;
  context: Rect;
  viewport: CanvasViewport;
  container: Size;
  insets: CanvasViewportInsets;
  minZoom: number;
  readableZoom: number;
}): CanvasViewport | null => {
  const area = uncoveredArea(container, insets);
  const width = area.right - area.left;
  const height = area.bottom - area.top;
  if (width <= 0 || height <= 0) {
    return null;
  }

  const centre = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  /** The most zoom at which `rect` shows whole around the centre. */
  const zoomShowing = (rect: Rect) => {
    // A rectangle reaches further on one side of the centre than on the
    // other, and the view is as wide on both.
    const reachAcross = Math.max(
      centre.x - rect.x,
      rect.x + rect.width - centre.x,
    );
    const reachDown = Math.max(
      centre.y - rect.y,
      rect.y + rect.height - centre.y,
    );
    return Math.min(
      reachAcross > 0 ? width / (2 * reachAcross) : Infinity,
      reachDown > 0 ? height / (2 * reachDown) : Infinity,
    );
  };
  const leastZoom = Math.max(
    minZoom,
    Math.min(readableZoom, zoomShowing(bounds)),
  );
  const mostZoom = Math.max(zoomShowing(context), leastZoom);
  const zoom = clamp(viewport.zoom, leastZoom, mostZoom);

  const next = {
    zoom,
    x: area.left + width / 2 - centre.x * zoom,
    y: area.top + height / 2 - centre.y * zoom,
  };
  return sameViewport(next, viewport) ? null : next;
};
