/**
 * The curve of a fusion link. A link has no corner: it runs on from each end
 * the way that end faces before it turns, so a line out of a pin starts
 * level, and the lines that meet at a junction cross it on one heading. A
 * line whose other end lies behind a pin comes round the pin's card, clear
 * of it, rather than run under it.
 */

import type { CanvasPoint } from "../../../canvas-scene";

/** The sides of a card on the canvas. */
export type CardBox = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

/** An end of a line: where it is, and the way the line runs there, as a unit vector. */
export type LineEnd = CanvasPoint & {
  heading: CanvasPoint;
  /** The card the end is a pin of, which the line keeps clear of. */
  card?: CardBox | null;
};

/** The least a line runs on from an end before it turns. */
const minimumReach = 30;

/**
 * How far a line keeps from a card it comes round. A line that reaches the
 * card keeps further out than one that leaves it, so the two do not run
 * over each other.
 */
const clearance = { leaving: 20, arriving: 34 };

const reversed = ({ x, y }: CanvasPoint): CanvasPoint => ({ x: -x, y: -y });

const along = (
  point: CanvasPoint,
  heading: CanvasPoint,
  distance: number,
): CanvasPoint => ({
  x: point.x + heading.x * distance,
  y: point.y + heading.y * distance,
});

/** How far `point` lies from `origin` in the way of `heading`. */
const aheadOf = (
  origin: CanvasPoint,
  heading: CanvasPoint,
  point: CanvasPoint,
): number =>
  (point.x - origin.x) * heading.x + (point.y - origin.y) * heading.y;

/**
 * How far a line runs on from an end before it turns: half of the way that
 * lies ahead of it, or, where the other end lies behind, far enough to come
 * round to it.
 */
const reach = (ahead: number): number =>
  Math.max(
    minimumReach,
    ahead >= 0 ? ahead / 2 : Math.min(180, 10 * Math.sqrt(-ahead)),
  );

const at = ({ x, y }: CanvasPoint): string => `${x},${y}`;

const curveTo = (
  first: CanvasPoint,
  second: CanvasPoint,
  end: CanvasPoint,
): string => `C ${at(first)} ${at(second)} ${at(end)}`;

/**
 * The way round its card for a line whose other end lies behind the pin it
 * leaves: a half-turn from the pin to the card's near corner, under the card
 * where the other end is below it and over it otherwise. Where the other
 * end is level with the card, the line runs on past the card's far corner
 * before it turns to it. `null` where the other end lies ahead.
 */
const wayRound = (
  pin: LineEnd,
  /** The way out of the card at the pin. */
  outward: CanvasPoint,
  other: CanvasPoint,
  gap: number,
): {
  /** The control points of the half-turn, the pin's first. */
  turn: [CanvasPoint, CanvasPoint];
  /** The corners of the card the line passes, the near one first. */
  corners: [CanvasPoint] | [CanvasPoint, CanvasPoint];
} | null => {
  const { card } = pin;
  if (!card || aheadOf(pin, outward, other) >= 0) {
    return null;
  }
  const over = other.y <= card.bottom;
  const level = over ? card.top - gap : card.bottom + gap;
  const near = { x: pin.x, y: level };
  const far = {
    x: outward.x > 0 ? card.left - gap : card.right + gap,
    y: level,
  };
  const swing = Math.min(56, Math.max(26, Math.abs(level - pin.y) * 0.6));
  return {
    turn: [along(pin, outward, swing), along(near, outward, swing)],
    corners: (over ? other.y > level : other.y < level) ? [near, far] : [near],
  };
};

/** The line from one end to the other as an SVG path, and its middle. */
export const fusionPath = (
  from: LineEnd,
  to: LineEnd,
): { path: string; middle: CanvasPoint } => {
  const leaving = wayRound(from, from.heading, to, clearance.leaving);
  // Past a card it has come round, a line runs back the way it did not leave.
  const start = leaving
    ? {
        ...(leaving.corners[1] ?? leaving.corners[0]),
        heading: reversed(from.heading),
      }
    : from;
  const arriving = wayRound(
    to,
    reversed(to.heading),
    start,
    clearance.arriving,
  );
  const finish = arriving
    ? {
        ...(arriving.corners[1] ?? arriving.corners[0]),
        heading: reversed(to.heading),
      }
    : to;

  const first = along(
    start,
    start.heading,
    reach(aheadOf(start, start.heading, finish)),
  );
  const second = along(
    finish,
    finish.heading,
    -reach(aheadOf(start, finish.heading, finish)),
  );
  return {
    path: [
      `M ${at(from)}`,
      ...(leaving
        ? [
            curveTo(...leaving.turn, leaving.corners[0]),
            ...(leaving.corners[1] ? [`L ${at(leaving.corners[1])}`] : []),
          ]
        : []),
      curveTo(first, second, finish),
      ...(arriving
        ? [
            ...(arriving.corners[1] ? [`L ${at(arriving.corners[0])}`] : []),
            curveTo(arriving.turn[1], arriving.turn[0], to),
          ]
        : []),
    ].join(" "),
    // The stretch between the two ends, or the cards they are on, at half
    // of its parameter.
    middle: {
      x: (start.x + 3 * first.x + 3 * second.x + finish.x) / 8,
      y: (start.y + 3 * first.y + 3 * second.y + finish.y) / 8,
    },
  };
};
