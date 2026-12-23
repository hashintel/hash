import type { Point } from "../geometry";
import type { FixedEndpoint, OutlineNode } from "../outline";

/** The four sides of a node, clockwise on screen from the top. */
export const sides = ["top", "right", "bottom", "left"] as const;

export type Side = (typeof sides)[number];

/**
 * The two directions a side is measured in: `along` runs clockwise round the
 * node, and `out` points away from it.
 */
const frames: Record<Side, { along: Point; out: Point }> = {
  top: { along: { x: 1, y: 0 }, out: { x: 0, y: -1 } },
  right: { along: { x: 0, y: 1 }, out: { x: 1, y: 0 } },
  bottom: { along: { x: -1, y: 0 }, out: { x: 0, y: 1 } },
  left: { along: { x: 0, y: -1 }, out: { x: -1, y: 0 } },
};

/**
 * The angle of a direction as a side sees it, in radians: zero straight out
 * of the side, and growing clockwise.
 */
export const angleOnSide = (side: Side, direction: Point): number => {
  const { along, out } = frames[side];
  return Math.atan2(
    direction.x * along.x + direction.y * along.y,
    direction.x * out.x + direction.y * out.y,
  );
};

/**
 * One side of an outline, measured. A side is a flat part with, at each end,
 * the share of a round corner that belongs to it. A corner belongs to the
 * side with the shorter flat part, so the round end of a pill is one side,
 * and two sides with equal flat parts take half of it each.
 */
export type MeasuredSide = {
  side: Side;
  /** How far the flat part is from the centre of the node. */
  depth: number;
  radius: number;
  /** The length of the flat part. */
  flat: number;
  /** How much of each corner belongs to the side, as the angle it turns by. */
  cornerTurn: number;
  /** The length of the side: its flat part and its share of both corners. */
  length: number;
};

/** The slack within which two flat parts count as equal. */
const equalFlats = 1e-9;

export const measureSide = (node: OutlineNode, side: Side): MeasuredSide => {
  const horizontal = side === "top" || side === "bottom";
  const halfSpan = Math.max(0, (horizontal ? node.width : node.height) / 2);
  const depth = Math.max(0, (horizontal ? node.height : node.width) / 2);
  const radius = Math.max(0, Math.min(node.cornerRadius, halfSpan, depth));
  const flat = 2 * (halfSpan - radius);
  const otherFlat = 2 * (depth - radius);
  let cornerTurn = Math.PI / 4;
  if (radius === 0 || flat > otherFlat + equalFlats) {
    cornerTurn = 0;
  } else if (flat < otherFlat - equalFlats) {
    cornerTurn = Math.PI / 2;
  }
  return {
    side,
    depth,
    radius,
    flat,
    cornerTurn,
    length: flat + 2 * radius * cornerTurn,
  };
};

/**
 * The point of an outline that is `distance` along a side, clockwise from
 * where the side begins, and the outward normal there.
 */
export const pointOnSide = (
  node: OutlineNode,
  { side, depth, radius, flat, cornerTurn }: MeasuredSide,
  distance: number,
): FixedEndpoint => {
  const corner = radius * cornerTurn;
  // In the frame of the side: `along` from its middle, `out` from the centre
  // of the node. The flat part is the default, and a corner overrides it.
  let along = distance - corner - flat / 2;
  let out = depth;
  let normalAlong = 0;
  let normalOut = 1;
  if (cornerTurn > 0 && distance < corner) {
    // The corner the side begins with: the normal still leans back.
    const turn = cornerTurn - distance / radius;
    normalAlong = -Math.sin(turn);
    normalOut = Math.cos(turn);
    along = -flat / 2 + radius * normalAlong;
    out = depth - radius + radius * normalOut;
  } else if (cornerTurn > 0 && distance > corner + flat) {
    // The corner the side ends with: the normal leans on.
    const turn = (distance - corner - flat) / radius;
    normalAlong = Math.sin(turn);
    normalOut = Math.cos(turn);
    along = flat / 2 + radius * normalAlong;
    out = depth - radius + radius * normalOut;
  }
  const frame = frames[side];
  return {
    point: {
      x: node.position.x + along * frame.along.x + out * frame.out.x,
      y: node.position.y + along * frame.along.y + out * frame.out.y,
    },
    normal: {
      x: normalAlong * frame.along.x + normalOut * frame.out.x,
      y: normalAlong * frame.along.y + normalOut * frame.out.y,
    },
  };
};
