import type { Point } from "../geometry";
import type { PlacedArc, PlacedArcEnd } from "./placed-arc";
import type { ArcRoutingSettings } from "./settings";

/** A cubic curve, as its four points. */
export type ArcCurve = {
  start: Point;
  firstControl: Point;
  lastControl: Point;
  end: Point;
};

/**
 * The line an arc follows: a curve from its source, then a straight stretch
 * to its tip.
 */
export type ArcLine = {
  /** From the source to where the last stretch begins. */
  curve: ArcCurve;
  /** Where the arc ends, short of what it points at. */
  tip: Point;
  /** The direction of the last stretch, as a unit vector. */
  arrival: Point;
};

/**
 * How far short of an outline or a pin an arc stops, measured square to the
 * outline. A node is drawn above the arcs, and the gap keeps the head of an
 * arc clear of a node at rest.
 */
export const arcTipGap = 4;

/**
 * How long the last stretch of an arc is. It is straight, so the head of a
 * standard arc lies along the line that runs into it, and it begins where the
 * line meets the head.
 */
export const arcLastStretch = 8.5;

/** The longest a handle of the curve is. */
const longestHandle = 80;

/** How long a handle of the curve is, as a share of the length of the arc. */
const handleShare = 0.35;

/**
 * How far to its own left each arc of a two-way pair moves the handles of
 * its curve, for each unit of `stagger`.
 */
const pairBow = 6;

const between = (least: number, value: number, most: number): number =>
  Math.max(least, Math.min(most, value));

/** The unit vector from one point towards another, or `null` for one point. */
const directionBetween = (from: Point, to: Point): Point | null => {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return length > 0
    ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
    : null;
};

/**
 * How much shorter the handle of an arc is at one of its ends, so that the
 * arc turns sooner there. `other` is where the arc is heading from that end.
 *
 * An end that sits towards where its arc turns is on the inside of the bend.
 * It turns sooner, and its neighbour on the outside turns later, so the two
 * stay apart between their nodes.
 */
const turnsSooner = (
  end: PlacedArcEnd,
  other: Point,
  stagger: number,
): number => {
  const toward = { x: other.x - end.point.x, y: other.y - end.point.y };
  const distance = Math.hypot(toward.x, toward.y);
  const cross = end.direction.x * toward.y - end.direction.y * toward.x;
  const dot = end.direction.x * toward.x + end.direction.y * toward.y;
  // The tangent of half the angle the arc turns by. It passes through zero
  // smoothly, and keeps growing past a quarter turn, where a sine falls.
  const halfTurn =
    distance + dot > 1e-9
      ? between(-1, cross / (distance + dot), 1)
      : Math.sign(cross);
  return stagger * end.fromMiddle * halfTurn;
};

/**
 * The line of an arc between its two placed ends. It leaves its source in
 * the direction of that end, and its last stretch runs into its target
 * against the direction of that end. Its tip stops `arcTipGap` short of the
 * target. A target with no direction is the pointer: the arc runs straight
 * at it, and its tip is on it.
 *
 * `stagger` keeps arcs that head the same way apart: an arc on the inside of
 * a bend turns sooner than its neighbour, and the two arcs of a two-way pair
 * each bow to their own left.
 */
export const getArcLine = (
  { source, target, paired }: PlacedArc,
  { stagger }: Pick<ArcRoutingSettings, "stagger">,
): ArcLine => {
  const start = source.point;
  const aim = target.point;
  const hasDirection = target.direction.x !== 0 || target.direction.y !== 0;
  // The gap is measured square to the outline. An arc that arrives at an
  // angle runs further to cover it, up to twice as far.
  const squareness =
    target.direction.x * target.normal.x + target.direction.y * target.normal.y;
  // Two nodes that nearly touch leave less than the gap: the arc takes half
  // of what there is, so its tip stays on its own side of the middle.
  const gap = Math.min(
    arcTipGap / Math.max(squareness, 0.5),
    Math.hypot(aim.x - start.x, aim.y - start.y) / 2,
  );
  const tip = {
    x: aim.x + target.direction.x * gap,
    y: aim.y + target.direction.y * gap,
  };
  const reach = Math.hypot(tip.x - start.x, tip.y - start.y);
  // An arc shorter than its last stretch is that stretch alone.
  const stretch = Math.min(arcLastStretch, reach);
  // The curve is shorter than the arc by the last stretch.
  const handle = Math.min(longestHandle, (reach - stretch) * handleShare);
  const handleAt = (end: PlacedArcEnd, other: Point): number =>
    between(
      0.3 * handle,
      handle - turnsSooner(end, other, stagger),
      2.2 * handle,
    );
  // One arc of a two-way pair bows to its own left: both handles move to the
  // left of the way from its start to its tip.
  const bow = paired && reach > 0 ? (stagger * pairBow) / reach : 0;
  const left = { x: (tip.y - start.y) * bow, y: (start.x - tip.x) * bow };

  const leaving = handleAt(source, tip);
  const firstControl = {
    x: start.x + source.direction.x * leaving + left.x,
    y: start.y + source.direction.y * leaving + left.y,
  };
  // The way back along the last stretch, from the tip towards the curve.
  const back = hasDirection
    ? target.direction
    : (directionBetween(tip, firstControl) ??
      directionBetween(tip, start) ?? { x: -1, y: 0 });
  const end = { x: tip.x + back.x * stretch, y: tip.y + back.y * stretch };
  const arriving = handleAt(target, start);

  return {
    curve: {
      start,
      firstControl,
      // Towards the pointer the curve already ends along the last stretch.
      lastControl: hasDirection
        ? {
            x: end.x + back.x * arriving + left.x,
            y: end.y + back.y * arriving + left.y,
          }
        : end,
      end,
    },
    tip,
    // Subtracted from zero: negating a zero would give a negative zero.
    arrival: { x: 0 - back.x, y: 0 - back.y },
  };
};
