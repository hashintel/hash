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
  card?: CardBox;
};

/** The least a line runs on from an end before it turns. */
const minimumRunOn = 30;

/**
 * A line that turns back runs on further the further behind its other end
 * lies: by the square root, and no further than the limit, so that a far
 * end does not throw a wide loop.
 */
const turnBackGain = 10;
const maximumTurnBackRunOn = 180;

/**
 * How far past its pin a half-turn bulges: a share of its height, within
 * limits.
 */
const swingShare = 0.6;
const swingLimits = { least: 26, most: 56 };

/**
 * How far a line keeps from a card it comes round. A line that reaches the
 * card keeps further out than one that leaves it, so the two do not run
 * over each other.
 */
const clearance = { leaving: 20, arriving: 34 };

export const reversed = ({ x, y }: CanvasPoint): CanvasPoint => ({
  x: -x,
  y: -y,
});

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
const runOn = (ahead: number): number =>
  Math.max(
    minimumRunOn,
    ahead >= 0
      ? ahead / 2
      : Math.min(maximumTurnBackRunOn, turnBackGain * Math.sqrt(-ahead)),
  );

const coordinates = ({ x, y }: CanvasPoint): string => `${x},${y}`;

const curveTo = (
  startControl: CanvasPoint,
  finishControl: CanvasPoint,
  end: CanvasPoint,
): string =>
  `C ${coordinates(startControl)} ${coordinates(finishControl)} ${coordinates(end)}`;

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
  const swing = Math.min(
    swingLimits.most,
    Math.max(swingLimits.least, Math.abs(level - pin.y) * swingShare),
  );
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

  const startControl = along(
    start,
    start.heading,
    runOn(aheadOf(start, start.heading, finish)),
  );
  const finishControl = along(
    finish,
    finish.heading,
    -runOn(aheadOf(start, finish.heading, finish)),
  );
  return {
    path: [
      `M ${coordinates(from)}`,
      ...(leaving
        ? [
            curveTo(...leaving.turn, leaving.corners[0]),
            ...(leaving.corners[1]
              ? [`L ${coordinates(leaving.corners[1])}`]
              : []),
          ]
        : []),
      curveTo(startControl, finishControl, finish),
      ...(arriving
        ? [
            ...(arriving.corners[1]
              ? [`L ${coordinates(arriving.corners[0])}`]
              : []),
            curveTo(arriving.turn[1], arriving.turn[0], to),
          ]
        : []),
    ].join(" "),
    // The stretch between the two ends, or the cards they are on, at half
    // of its parameter.
    middle: {
      x: (start.x + 3 * startControl.x + 3 * finishControl.x + finish.x) / 8,
      y: (start.y + 3 * startControl.y + 3 * finishControl.y + finish.y) / 8,
    },
  };
};
