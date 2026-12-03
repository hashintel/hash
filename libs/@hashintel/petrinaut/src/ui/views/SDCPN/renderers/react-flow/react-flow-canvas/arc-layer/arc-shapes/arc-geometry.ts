/**
 * The geometry of one arc, as numbers: everything that is drawn or decided
 * from the line between its two ends.
 */

import { arcLineStop } from "../../arc-head";
import {
  type ArcCurve,
  type ArcEnd,
  getOutlineArcLine,
} from "../../shared/outline-arcs";

import type { CanvasPoint } from "../../../../../canvas-scene";

export type ArcBox = { x: number; y: number; width: number; height: number };

export type ArcGeometry = {
  /**
   * The curve, from the source to where the last stretch begins: the line
   * of a standard arc as far as its head.
   */
  curve: ArcCurve;
  /** Where the arc ends: the tip of its head, short of what it points at. */
  tip: CanvasPoint;
  /** The direction the arc arrives in, as a unit vector. */
  arrival: CanvasPoint;
  /**
   * Where the whole line stops, on the last stretch and short of the tip:
   * under the head of a standard arc, and under the mark of any other.
   */
  lineEnd: CanvasPoint;
  /** The middle of the curve, where the weight is shown. */
  label: CanvasPoint;
  /** How long the whole line is, to within a hundredth of it. */
  length: number;
  /** The box of the arc, which decides whether a firing is on screen. */
  box: ArcBox;
};

const coordinateAt = (
  start: number,
  first: number,
  last: number,
  end: number,
  along: number,
): number => {
  const back = 1 - along;
  return (
    back ** 3 * start +
    3 * back ** 2 * along * first +
    3 * back * along ** 2 * last +
    along ** 3 * end
  );
};

/** The number of chords the curve is measured in. */
const lengthSteps = 24;

/**
 * The length of a curve, as the chords of equal steps along it. Every arc
 * that moves is measured on every frame, so the loop keeps its points in
 * numbers and allocates nothing.
 */
const lengthOf = ({ start, firstControl, lastControl, end }: ArcCurve) => {
  let length = 0;
  let previousX = start.x;
  let previousY = start.y;
  for (let step = 1; step <= lengthSteps; step++) {
    const along = step / lengthSteps;
    const x = coordinateAt(
      start.x,
      firstControl.x,
      lastControl.x,
      end.x,
      along,
    );
    const y = coordinateAt(
      start.y,
      firstControl.y,
      lastControl.y,
      end.y,
      along,
    );
    length += Math.hypot(x - previousX, y - previousY);
    previousX = x;
    previousY = y;
  }
  return length;
};

/** Where a·t² + b·t + c is zero. */
const rootsOf = (a: number, b: number, c: number): number[] => {
  if (Math.abs(a) < 1e-9) {
    return Math.abs(b) < 1e-9 ? [] : [-c / b];
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) {
    return [];
  }
  const root = Math.sqrt(discriminant);
  return [(-b + root) / (2 * a), (-b - root) / (2 * a)];
};

/**
 * The least and the greatest value one coordinate takes along the curve: at
 * its ends, or where it turns, which is where its derivative is zero.
 */
const extentOf = (
  start: number,
  first: number,
  last: number,
  end: number,
): [least: number, greatest: number] => {
  let least = Math.min(start, end);
  let greatest = Math.max(start, end);
  const turns = rootsOf(
    -start + 3 * first - 3 * last + end,
    2 * (start - 2 * first + last),
    first - start,
  );
  for (const along of turns) {
    if (along > 0 && along < 1) {
      const value = coordinateAt(start, first, last, end, along);
      least = Math.min(least, value);
      greatest = Math.max(greatest, value);
    }
  }
  return [least, greatest];
};

/** The box of a curve and of the stretch that runs on from it to `tip`. */
const boxOf = (
  { start, firstControl, lastControl, end }: ArcCurve,
  tip: CanvasPoint,
): ArcBox => {
  const [left, right] = extentOf(start.x, firstControl.x, lastControl.x, end.x);
  const [top, bottom] = extentOf(start.y, firstControl.y, lastControl.y, end.y);
  const x = Math.min(left, tip.x);
  const y = Math.min(top, tip.y);
  return {
    x,
    y,
    width: Math.max(right, tip.x) - x,
    height: Math.max(bottom, tip.y) - y,
  };
};

export const arcGeometry = (
  source: ArcEnd,
  target: ArcEnd,
  hasReverseArc: boolean,
): ArcGeometry => {
  const { curve, tip, arrival } = getOutlineArcLine(
    source,
    target,
    hasReverseArc,
  );
  const { start, firstControl, lastControl, end } = curve;
  // The whole line runs on from the curve to `arcLineStop` before the tip.
  // The curve of a very short arc ends nearer the tip than that, and the
  // line of such an arc ends with its curve.
  const under = Math.max(
    0,
    Math.hypot(tip.x - end.x, tip.y - end.y) - arcLineStop,
  );
  return {
    curve,
    tip,
    arrival,
    lineEnd: { x: end.x + arrival.x * under, y: end.y + arrival.y * under },
    label: {
      x: (start.x + 3 * firstControl.x + 3 * lastControl.x + end.x) / 8,
      y: (start.y + 3 * firstControl.y + 3 * lastControl.y + end.y) / 8,
    },
    length: lengthOf(curve) + under,
    box: boxOf(curve, tip),
  };
};
