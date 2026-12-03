import { Position } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import {
  type ArcCurve,
  arcEndAt,
  arcLastStretch,
  arcTipGap,
  type FixedEndpoint,
} from "@hashintel/petrinaut-core";

import { arcLineStop } from "../../arc-head";
import { fixedEndpoint } from "../../shared/outline-arcs";
import { arcGeometry } from "./arc-geometry";

import type { CanvasPoint } from "../../../../../canvas-scene";

/** The geometry of an arc that meets both its ends square on. */
const between = (from: FixedEndpoint, to: FixedEndpoint) =>
  arcGeometry(
    { source: arcEndAt(from), target: arcEndAt(to), paired: false },
    { stagger: 0 },
  );

// Two ends that face each other, 200 apart.
const source = fixedEndpoint(50, 0, Position.Right);
const target = fixedEndpoint(250, 0, Position.Left);
/** Where the arc between the two ends stops: short of the one at 250. */
const tipX = 250 - arcTipGap;
/** Where its curve ends and its last stretch begins. */
const curveEndX = tipX - arcLastStretch;
/** How far the whole line of an arc runs on under its head. */
const underHead = arcLastStretch - arcLineStop;

const pointAt = (
  { start, firstControl, lastControl, end }: ArcCurve,
  along: number,
): CanvasPoint => {
  const back = 1 - along;
  const at = (a: number, b: number, c: number, d: number) =>
    back ** 3 * a +
    3 * back ** 2 * along * b +
    3 * back * along ** 2 * c +
    along ** 3 * d;
  return {
    x: at(start.x, firstControl.x, lastControl.x, end.x),
    y: at(start.y, firstControl.y, lastControl.y, end.y),
  };
};

/** The curve in two thousand steps. */
const finePoints = (curve: ArcCurve): CanvasPoint[] =>
  Array.from({ length: 2001 }, (_, step) => pointAt(curve, step / 2000));

const lengthOf = (points: CanvasPoint[]): number =>
  points.reduce(
    (length, point, index) =>
      index === 0
        ? 0
        : length +
          Math.hypot(
            point.x - (points[index - 1]?.x ?? 0),
            point.y - (points[index - 1]?.y ?? 0),
          ),
    0,
  );

// Leaves along x and arrives along y, a quarter turn.
const bent = () =>
  between(
    fixedEndpoint(0, 0, Position.Right),
    fixedEndpoint(100, 100, Position.Top),
  );

describe("the geometry of an arc", () => {
  it("places the label halfway along the curve of a symmetric connection", () => {
    // The curve runs from 50 to where the last stretch begins.
    const { label } = between(source, target);
    expect(label.x).toBeCloseTo((50 + curveEndX) / 2);
    expect(label.y).toBeCloseTo(0);
  });

  it("measures a straight connection from its source to where its line stops under the head", () => {
    expect(between(source, target).length).toBeCloseTo(
      curveEndX - 50 + underHead,
    );
  });

  it("measures a bent connection to within a hundredth", () => {
    const { curve, length } = bent();
    const fine = lengthOf(finePoints(curve)) + underHead;

    expect(fine).toBeGreaterThan(Math.hypot(100, 100 - arcTipGap));
    expect(Math.abs(length - fine) / fine).toBeLessThan(0.01);
  });

  it("arrives against the normal of what it points at", () => {
    expect(between(source, target).arrival).toEqual({ x: 1, y: 0 });

    const { arrival } = bent();
    expect(arrival.x).toBeCloseTo(0);
    expect(arrival.y).toBeCloseTo(1);
  });

  it("arrives straight at an end that has no normal", () => {
    const { arrival, tip } = between(
      fixedEndpoint(0, 0, Position.Right),
      fixedEndpoint(0, 100),
    );
    expect(tip).toEqual({ x: 0, y: 100 });
    expect(Math.hypot(arrival.x, arrival.y)).toBeCloseTo(1);
    expect(arrival.y).toBeGreaterThan(0);
  });
});

describe("the last stretch of an arc", () => {
  it("is straight, from the end of the curve to a tip short of the target", () => {
    const { curve, tip, lineEnd } = between(source, target);
    expect(curve.start).toEqual({ x: 50, y: 0 });
    // The target's outline is at 250: the gap, then the last stretch.
    expect(tip).toEqual({ x: tipX, y: 0 });
    expect(curve.end).toEqual({ x: curveEndX, y: 0 });
    // The whole line runs on under the head, and stops before the tip.
    expect(lineEnd.x).toBeCloseTo(tipX - arcLineStop);
    expect(lineEnd.y).toBe(0);
  });

  it("runs on from a bent curve in the direction the curve ends in", () => {
    const { curve, tip, arrival } = bent();

    expect(tip.x).toBeCloseTo(100);
    expect(tip.y).toBeCloseTo(100 - arcTipGap);
    expect(curve.end.x).toBeCloseTo(100);
    expect(curve.end.y).toBeCloseTo(100 - arcTipGap - arcLastStretch);
    // The curve leaves its last control point along the last stretch.
    const ending = {
      x: curve.end.x - curve.lastControl.x,
      y: curve.end.y - curve.lastControl.y,
    };
    expect(ending.x * arrival.y - ending.y * arrival.x).toBeCloseTo(0);
    expect(ending.x * arrival.x + ending.y * arrival.y).toBeGreaterThan(0);
  });

  it("is all there is of an arc shorter than it", () => {
    const { curve, tip, lineEnd } = between(
      fixedEndpoint(0, 0, Position.Right),
      fixedEndpoint(6, 0, Position.Left),
    );
    // Half of the 6 units between the ends is left as the gap.
    expect(tip).toEqual({ x: 3, y: 0 });
    expect(curve.end).toEqual(curve.start);
    // The whole line of such an arc ends with its curve, short of the tip.
    expect(lineEnd).toEqual(curve.end);
  });

  it("holds a whole line that stops short of the tip, however short the arc", () => {
    for (const distance of [2, 6, 9, 12, 16, 24, 60]) {
      const { curve, tip, lineEnd } = between(
        fixedEndpoint(0, 0, Position.Right),
        fixedEndpoint(distance, 0, Position.Left),
      );
      const beforeTip = tip.x - lineEnd.x;
      const wholeArc = tip.x - curve.start.x;

      expect(lineEnd.y).toBe(0);
      expect(beforeTip).toBeGreaterThanOrEqual(
        Math.min(arcLineStop, wholeArc) - 1e-9,
      );
      expect(lineEnd.x).toBeGreaterThanOrEqual(curve.end.x);
    }
  });
});

describe("the box of an arc", () => {
  it("runs from the source of a straight arc to its tip", () => {
    expect(between(source, target).box).toEqual({
      x: 50,
      y: 0,
      width: tipX - 50,
      height: 0,
    });
  });

  it("holds a curve that sweeps past its ends", () => {
    // Out to the right and back in from the right: the curve bulges past both
    // ends.
    const { curve, box } = between(
      fixedEndpoint(0, 0, Position.Right),
      fixedEndpoint(0, 100, Position.Right),
    );
    const points = finePoints(curve);
    const right = Math.max(...points.map((point) => point.x));

    expect(right).toBeGreaterThan(10);
    expect(box.x).toBeCloseTo(0);
    expect(box.x + box.width).toBeCloseTo(right, 3);
    expect(box.y).toBeCloseTo(0);
    expect(box.height).toBeCloseTo(100);
  });
});
