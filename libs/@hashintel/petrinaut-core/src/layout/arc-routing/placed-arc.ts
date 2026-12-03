import type { Point } from "../geometry";
import type { FixedEndpoint } from "../outline";

/** One end of an arc, where routing put it. */
export type PlacedArcEnd = {
  /** Where the arc meets the outline of its node, or the point it ends at. */
  point: Point;
  /** The outward normal of the outline there. */
  normal: Point;
  /**
   * The way the arc runs as it leaves the node, as a unit vector. At the end
   * an arc arrives by, it points back along the arc. An end with no
   * direction is the pointer, while an arc is being drawn.
   */
  direction: Point;
  /**
   * How far the end is from the middle of its side of the node, clockwise.
   * Zero for an end at a point.
   */
  fromMiddle: number;
};

/** An arc with both its ends placed. */
export type PlacedArc = {
  source: PlacedArcEnd;
  target: PlacedArcEnd;
  /** Whether an arc runs the other way between the same two nodes. */
  paired: boolean;
};

/** An end at a point, which the arc leaves along the normal there. */
export const arcEndAt = ({ point, normal }: FixedEndpoint): PlacedArcEnd => ({
  point,
  normal,
  direction: normal,
  fromMiddle: 0,
});

const samePoint = (left: Point, right: Point): boolean =>
  left === right || (left.x === right.x && left.y === right.y);

/** Whether two placed ends are equal, so an arc draws the same from either. */
export const samePlacedEnd = (
  left: PlacedArcEnd,
  right: PlacedArcEnd,
): boolean =>
  left === right ||
  (samePoint(left.point, right.point) &&
    samePoint(left.normal, right.normal) &&
    samePoint(left.direction, right.direction) &&
    left.fromMiddle === right.fromMiddle);
