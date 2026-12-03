import type { CanvasNode, CanvasPoint } from "../../../../canvas-scene";
import type { Position } from "@xyflow/react";

export type OutlineNode = {
  position: CanvasPoint;
  width: number;
  height: number;
  cornerRadius: number;
};

/** Where an arc meets an endpoint, and the direction it leaves in. */
export type FixedEndpoint = { point: CanvasPoint; normal: CanvasPoint };

/** What an arc ends at: the outline of a node, or a point. */
export type ArcEnd = OutlineNode | FixedEndpoint;

/** A cubic curve, as its four points. */
export type ArcCurve = {
  start: CanvasPoint;
  firstControl: CanvasPoint;
  lastControl: CanvasPoint;
  end: CanvasPoint;
};

/**
 * The line an arc follows: a curve from its source, then a straight stretch
 * to its tip.
 */
export type ArcLine = {
  /** From the source to where the last stretch begins. */
  curve: ArcCurve;
  /** Where the arc ends, short of what it points at. */
  tip: CanvasPoint;
  /** The direction of the last stretch, as a unit vector. */
  arrival: CanvasPoint;
};

/**
 * How far short of an outline or a pin an arc stops. A node is drawn above
 * the arcs, and the gap keeps the head of an arc clear of a node at rest.
 * The two bands of a highlighted node, `nodeFocusStyle`, reach 7 units out
 * and lie over the tip of the head.
 */
export const arcTipGap = 4;

/**
 * How long the last stretch of an arc is. It is straight, so the head of a
 * standard arc lies along the line that runs into it, and it begins where the
 * line meets the head.
 */
export const arcLastStretch = 8.5;

// Keyed by React Flow's side names, so this module needs only its types.
const sideNormals: Record<`${Position}`, CanvasPoint> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

/**
 * A point an arc ends at rather than an outline: a component port's handle,
 * which the arc leaves along the side it sits on, or the pointer, which has
 * none.
 */
export const fixedEndpoint = (
  x: number,
  y: number,
  side?: Position,
): FixedEndpoint => ({
  point: { x, y },
  normal: side ? sideNormals[side] : { x: 0, y: 0 },
});

export const getOutlineNode = (node: CanvasNode): OutlineNode | null =>
  node.kind === "componentInstance"
    ? null
    : {
        position: node.position,
        width: node.width,
        height: node.height,
        cornerRadius:
          node.kind === "place" ? Math.min(node.width, node.height) / 2 : 0,
      };

export const getOutlineAttachment = (
  node: OutlineNode,
  direction: CanvasPoint,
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

const attach = (endpoint: ArcEnd, direction: CanvasPoint): FixedEndpoint =>
  "position" in endpoint ? getOutlineAttachment(endpoint, direction) : endpoint;

const centerOf = (endpoint: ArcEnd): CanvasPoint =>
  "position" in endpoint ? endpoint.position : endpoint.point;

/** The unit vector from one point towards another, or `null` for one point. */
const directionBetween = (
  from: CanvasPoint,
  to: CanvasPoint,
): CanvasPoint | null => {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return length > 0
    ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
    : null;
};

/**
 * The line of an arc between two ends. It leaves an outline where the line
 * between the two centres crosses it, along the outline's normal there, and
 * a fixed end along that end's own normal. It arrives the same way, and its
 * tip stops `arcTipGap` short of an outline or a pin. An end with no normal
 * is the pointer: the arc runs straight at it, and its tip is on it.
 *
 * An arc that has one running the other way between the same two nodes takes
 * a lane to one side, so the two do not lie on each other.
 */
export const getOutlineArcLine = (
  source: ArcEnd,
  target: ArcEnd,
  hasReverseArc = false,
): ArcLine => {
  const sourceCenter = centerOf(source);
  const targetCenter = centerOf(target);
  const direction = {
    x: targetCenter.x - sourceCenter.x,
    y: targetCenter.y - sourceCenter.y,
  };
  if (direction.x === 0 && direction.y === 0) {
    direction.x = 1;
  }
  const lane = hasReverseArc ? 0.3 : 0;
  const sourceAttachment = attach(source, {
    x: direction.x - direction.y * lane,
    y: direction.y + direction.x * lane,
  });
  const targetAttachment = attach(target, {
    x: -direction.x - direction.y * lane,
    y: -direction.y + direction.x * lane,
  });
  const start = sourceAttachment.point;
  const { point: aim, normal } = targetAttachment;
  // Two nodes that nearly touch leave less than the gap: the arc takes half
  // of what there is, so its tip stays on its own side of the middle.
  const gap = Math.min(
    arcTipGap,
    Math.hypot(aim.x - start.x, aim.y - start.y) / 2,
  );
  const tip = { x: aim.x + normal.x * gap, y: aim.y + normal.y * gap };
  const reach = Math.hypot(tip.x - start.x, tip.y - start.y);
  // An arc shorter than its last stretch is that stretch alone.
  const stretch = Math.min(arcLastStretch, reach);
  // The curve is shorter than the arc by the last stretch.
  const controlDistance = Math.min(80, (reach - stretch) * 0.35);
  const firstControl = {
    x: start.x + sourceAttachment.normal.x * controlDistance,
    y: start.y + sourceAttachment.normal.y * controlDistance,
  };
  const hasNormal = normal.x !== 0 || normal.y !== 0;
  // The way back along the last stretch, from the tip towards the curve.
  const back = hasNormal
    ? normal
    : (directionBetween(tip, firstControl) ??
      directionBetween(tip, start) ?? { x: -1, y: 0 });
  const end = { x: tip.x + back.x * stretch, y: tip.y + back.y * stretch };
  return {
    curve: {
      start,
      firstControl,
      // Towards the pointer the curve already ends along the last stretch.
      lastControl: hasNormal
        ? {
            x: end.x + back.x * controlDistance,
            y: end.y + back.y * controlDistance,
          }
        : end,
      end,
    },
    tip,
    // Subtracted from zero: negating a zero would give a negative zero.
    arrival: { x: 0 - back.x, y: 0 - back.y },
  };
};

/**
 * A number of path data to a hundredth of a unit. A net's arcs are written
 * out together, and the digits past that are most of what they would write.
 */
const rounded = (value: number): number => Math.round(value * 100) / 100;

/** A point as path data. */
export const pathPoint = ({ x, y }: CanvasPoint): string =>
  `${rounded(x)},${rounded(y)}`;

/** A curve as path data. */
export const curvePath = ({
  start,
  firstControl,
  lastControl,
  end,
}: ArcCurve): string =>
  `M${pathPoint(start)}C${pathPoint(firstControl)} ${pathPoint(lastControl)} ${pathPoint(end)}`;
