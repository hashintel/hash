import type { Point } from "./geometry";

/**
 * The outline of a node: a box about `position`, with its four corners
 * rounded by `cornerRadius`. A radius of half the shorter side makes a pill,
 * or a circle when the sides are equal.
 */
export type OutlineNode = {
  position: Point;
  width: number;
  height: number;
  cornerRadius: number;
};

/** Where an arc meets an endpoint, and the direction it leaves in. */
export type FixedEndpoint = { point: Point; normal: Point };

/** What an arc ends at: the outline of a node, or a point. */
export type ArcEnd = OutlineNode | FixedEndpoint;

/** Whether two ends are one object, or two points with the same normal. */
export const sameEnd = (left: ArcEnd | null, right: ArcEnd | null): boolean =>
  left === right ||
  (left !== null &&
    right !== null &&
    "point" in left &&
    "point" in right &&
    left.point.x === right.point.x &&
    left.point.y === right.point.y &&
    left.normal.x === right.normal.x &&
    left.normal.y === right.normal.y);

/**
 * Where a ray from the centre of a node leaves its outline, and the outward
 * normal of the outline there.
 */
export const getOutlineAttachment = (
  node: OutlineNode,
  direction: Point,
): FixedEndpoint => {
  const length = Math.hypot(direction.x, direction.y);
  const unit =
    length > 0
      ? { x: direction.x / length, y: direction.y / length }
      : { x: 1, y: 0 };
  const halfWidth = Math.max(0, node.width / 2);
  const halfHeight = Math.max(0, node.height / 2);
  const radius = Math.max(
    0,
    Math.min(node.cornerRadius, halfWidth, halfHeight),
  );
  const horizontalDistance =
    unit.x === 0 ? Infinity : halfWidth / Math.abs(unit.x);
  const verticalDistance =
    unit.y === 0 ? Infinity : halfHeight / Math.abs(unit.y);
  let distance = Math.min(horizontalDistance, verticalDistance);
  let normal =
    horizontalDistance < verticalDistance
      ? { x: Math.sign(unit.x), y: 0 }
      : { x: 0, y: Math.sign(unit.y) };

  if (
    radius > 0 &&
    Math.abs(unit.x * distance) > halfWidth - radius &&
    Math.abs(unit.y * distance) > halfHeight - radius
  ) {
    const corner = {
      x: Math.sign(unit.x) * (halfWidth - radius),
      y: Math.sign(unit.y) * (halfHeight - radius),
    };
    const projection = unit.x * corner.x + unit.y * corner.y;
    distance =
      projection +
      Math.sqrt(
        Math.max(
          0,
          projection ** 2 - corner.x ** 2 - corner.y ** 2 + radius ** 2,
        ),
      );
    normal = {
      x: (unit.x * distance - corner.x) / radius,
      y: (unit.y * distance - corner.y) / radius,
    };
  }

  return {
    point: {
      x: node.position.x + unit.x * distance,
      y: node.position.y + unit.y * distance,
    },
    normal,
  };
};
