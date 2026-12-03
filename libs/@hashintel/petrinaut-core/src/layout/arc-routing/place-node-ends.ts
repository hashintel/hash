import { chooseSide, sideReach } from "./choose-side";
import {
  angleOnSide,
  measureSide,
  pointOnSide,
  type Side,
  sides,
} from "./node-sides";

import type { Point } from "../geometry";
import type { ArcEnd, OutlineNode } from "../outline";
import type { ArcRoutingSettings } from "./settings";

/** One end of one arc at a node, as routing sees it. */
export type NodeEnd = {
  /** The index of the arc in the list being routed. */
  arc: number;
  /** Whether the arc leaves the node here, or arrives. */
  leaves: boolean;
  /** Whether an arc runs the other way between the same two nodes. */
  paired: boolean;
  /** What the arc ends at, at its other end. */
  other: ArcEnd;
};

/** An end at its point on one side of its node. */
export type SideEnd = {
  end: NodeEnd;
  side: Side;
  point: Point;
  /** The outward normal of the outline at `point`. */
  normal: Point;
  /** How far `point` is from the middle of its side, clockwise. */
  fromMiddle: number;
  /** Half the length of the side. */
  halfSide: number;
};

/** An end, and the direction of its other node as its side sees it. */
type Bearing = { end: NodeEnd; bearing: number };

const centreOf = (end: ArcEnd): Point =>
  "position" in end ? end.position : end.point;

/**
 * Clockwise by where the other node is. Two arcs between the same two nodes
 * have one bearing. The one that leaves comes first at both nodes, so the
 * two run side by side and do not cross.
 */
const clockwise = (one: Bearing, other: Bearing): number => {
  if (one.bearing !== other.bearing) {
    return one.bearing - other.bearing;
  }
  if (one.end.leaves !== other.end.leaves) {
    return one.end.leaves ? -1 : 1;
  }
  return one.end.leaves
    ? one.end.arc - other.end.arc
    : other.end.arc - one.end.arc;
};

/**
 * Gives every end at a node a side, and a point on that side. Returns the
 * sides that have an end, clockwise from the top, each with its ends in
 * clockwise order.
 *
 * The ends of a side stand at equal distances, centred on the side, in the
 * order of the nodes they go to, so two arcs of one side do not cross on
 * their way out.
 */
export const placeNodeEnds = (
  node: OutlineNode,
  ends: readonly NodeEnd[],
  {
    spacing,
    sidePreference,
  }: Pick<ArcRoutingSettings, "spacing" | "sidePreference">,
): SideEnd[][] => {
  const reach = sideReach(node);
  const bySide: Record<Side, Bearing[]> = {
    top: [],
    right: [],
    bottom: [],
    left: [],
  };

  for (const end of ends) {
    const other = centreOf(end.other);
    const toward = {
      x: other.x - node.position.x,
      y: other.y - node.position.y,
    };
    if (toward.x === 0 && toward.y === 0) {
      // Two nodes on one spot have no direction between them.
      toward.x = end.leaves ? 1 : -1;
    }
    // An arc that arrives is drawn to the left side, and one that leaves to
    // the right side. A two-way pair is drawn to both alike: it takes the
    // one that faces its other node, so the pair stays on one side.
    let favoured: "left" | "right" = end.leaves ? "right" : "left";
    if (end.paired) {
      favoured = toward.x < 0 ? "left" : "right";
    }
    const side = chooseSide(toward, favoured, reach, sidePreference);
    bySide[side].push({ end, bearing: angleOnSide(side, toward) });
  }

  return sides
    .filter((side) => bySide[side].length > 0)
    .map((side) => {
      const inOrder = bySide[side].sort(clockwise);
      const measured = measureSide(node, side);
      const halfSide = measured.length / 2;
      // A full side keeps a gap before its first arc and after its last, as
      // wide as the gaps between its arcs.
      const gap = Math.min(spacing, measured.length / (inOrder.length + 1));
      const first = halfSide - ((inOrder.length - 1) / 2) * gap;
      return inOrder.map(({ end }, rank): SideEnd => {
        const distance = first + rank * gap;
        const { point, normal } = pointOnSide(node, measured, distance);
        return {
          end,
          side,
          point,
          normal,
          fromMiddle: distance - halfSide,
          halfSide,
        };
      });
    });
};
