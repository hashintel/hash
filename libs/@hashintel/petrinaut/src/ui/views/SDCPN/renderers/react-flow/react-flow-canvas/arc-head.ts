/**
 * The stroke of an arc and the arrowhead of a standard arc.
 *
 * The head is one filled outline with sharp corners: a triangle whose back
 * is cut in a little at the middle, where the line runs into it. It lies
 * along the last stretch of its arc, which is straight, so head and line
 * share one axis. A faded head, filled once, has one strength all over.
 */

import { arcLastStretch } from "@hashintel/petrinaut-core";

import { pathPoint } from "./shared/outline-arcs";

import type { CanvasPoint } from "../../../canvas-scene";

/** The width of an arc's stroke. */
export const ARC_STROKE_WIDTH = 2;

/** The dots of a read arc's line: its dashes, under round caps. */
export const READ_ARC_DASH = "2 6";

/**
 * A head, with its tip at the origin and the arc arriving from the left:
 * how far back its two outer corners are, how far apart, and how far back
 * the middle of its back is.
 */
type HeadShape = { length: number; width: number; middle: number };

/** The back of the head is cut in by half a unit, to where the line ends. */
const plainHead: HeadShape = {
  length: arcLastStretch + 0.5,
  width: 10.5,
  middle: arcLastStretch,
};

/**
 * The head of an arc that wears a casing. The casing is 10 units wide and
 * runs to where the line ends, so this head is wide enough there to hold it.
 */
const casedHead: HeadShape = { length: 13, width: 16.5, middle: 12.25 };

/**
 * How far before the tip of its arc the whole line stops, under the head:
 * where the head is twice as wide as the line. The line runs on under the
 * head so that no gap shows where the two meet. Any nearer the tip and it
 * would show beside the head, so the stop follows from the shape of the
 * head. The line ends round, in a circle of its own width, which is inside
 * any head that is narrower than 120 degrees at its tip.
 */
export const arcLineStop =
  (2 * ARC_STROKE_WIDTH * plainHead.length) / plainHead.width;

const headPath =
  ({ length, width, middle }: HeadShape) =>
  (tip: CanvasPoint, arrival: CanvasPoint): string => {
    const place = (back: number, across: number) =>
      pathPoint({
        x: tip.x - back * arrival.x - across * arrival.y,
        y: tip.y - back * arrival.y + across * arrival.x,
      });
    return `M${place(0, 0)}L${place(length, -width / 2)}L${place(middle, 0)}L${place(length, width / 2)}Z`;
  };

/**
 * The head of one arc as path data, with its tip where the arc ends, turned
 * the way the arc arrives. `arrival` is a unit vector.
 */
export const arcHeadPath = headPath(plainHead);

/** The head of an arc in its casing, as `arcHeadPath` gives a plain one. */
export const casedArcHeadPath = headPath(casedHead);
