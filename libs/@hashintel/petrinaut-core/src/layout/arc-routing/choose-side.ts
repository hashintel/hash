import { measureSide, pointOnSide, type Side } from "./node-sides";

import type { Point } from "../geometry";
import type { OutlineNode } from "../outline";

/**
 * How far from straight left or straight right another node can be for the
 * left or right side of `node` to face it, in radians: half of the range of
 * directions that side takes on its own. The top and bottom sides take the
 * rest.
 */
export const sideReach = (node: OutlineNode): number => {
  const { point } = pointOnSide(node, measureSide(node, "right"), 0);
  return Math.atan2(node.position.y - point.y, point.x - node.position.x);
};

/**
 * The side of a node an end takes, for the direction of its other node.
 *
 * With no preference each side takes the directions it faces: the left and
 * right sides those within `reach` of straight left and straight right, the
 * top and bottom sides the rest. A preference widens the range of the
 * favoured side from `reach` towards a quarter turn, which is the whole half
 * of the canvas it faces, and the other sides share what is left in
 * proportion. The favoured side takes no direction from behind it, so no arc
 * goes round its own node.
 */
export const chooseSide = (
  toward: Point,
  favoured: "left" | "right",
  reach: number,
  preference: number,
): Side => {
  const facing = favoured === "right" ? 1 : -1;
  // How far the other node is from straight out of the favoured side: from
  // nothing to half a turn.
  const angle = Math.abs(Math.atan2(toward.y, facing * toward.x));
  const widened = reach + preference * Math.max(0, Math.PI / 2 - reach);
  // The angle a node with no preference would see: the widened range closes
  // up to the side's own, and the rest opens out over what remains.
  const seen =
    angle < widened
      ? (angle * reach) / widened
      : reach + ((angle - widened) * (Math.PI - reach)) / (Math.PI - widened);
  if (seen <= reach) {
    return favoured;
  }
  if (seen >= Math.PI - reach) {
    return favoured === "right" ? "left" : "right";
  }
  return toward.y > 0 ? "bottom" : "top";
};
