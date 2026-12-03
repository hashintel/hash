import { describe, expect, it } from "vitest";

import { arcLastStretch, arcTipGap, getArcLine } from "./arc-line";
import { arcEndAt, type PlacedArcEnd } from "./placed-arc";

const noStagger = { stagger: 0 };

/** An end on the right side of a node, leaving to the right. */
const leavingRight = (x: number, y: number): PlacedArcEnd =>
  arcEndAt({ point: { x, y }, normal: { x: 1, y: 0 } });

/** An end on the left side of a node, which an arc reaches from the left. */
const reachedFromLeft = (x: number, y: number): PlacedArcEnd =>
  arcEndAt({ point: { x, y }, normal: { x: -1, y: 0 } });

const turnedBy = (end: PlacedArcEnd, degrees: number): PlacedArcEnd => {
  const angle = (degrees * Math.PI) / 180;
  const { x, y } = end.normal;
  return {
    ...end,
    direction: {
      x: x * Math.cos(angle) - y * Math.sin(angle),
      y: x * Math.sin(angle) + y * Math.cos(angle),
    },
  };
};

describe("the line of an arc between two placed ends", () => {
  const source = leavingRight(50, 0);
  const target = reachedFromLeft(250, 0);

  it("runs from its source to a tip short of its target", () => {
    const { curve, tip, arrival } = getArcLine(
      { source, target, paired: false },
      noStagger,
    );
    expect(curve.start).toEqual({ x: 50, y: 0 });
    expect(tip).toEqual({ x: 250 - arcTipGap, y: 0 });
    expect(arrival).toEqual({ x: 1, y: 0 });
  });

  it("ends its curve a last stretch before the tip, arriving along it", () => {
    const { curve, tip } = getArcLine(
      { source, target, paired: false },
      noStagger,
    );
    expect(curve.end).toEqual({ x: tip.x - arcLastStretch, y: 0 });
    expect(curve.lastControl.x).toBeLessThan(curve.end.x);
    expect(curve.lastControl.y).toBe(0);
  });

  it("leaves and arrives in the directions of its ends", () => {
    const { curve, tip, arrival } = getArcLine(
      {
        source: turnedBy(source, 30),
        target: turnedBy(target, -30),
        paired: false,
      },
      noStagger,
    );
    const leaves = {
      x: curve.firstControl.x - curve.start.x,
      y: curve.firstControl.y - curve.start.y,
    };
    expect(Math.atan2(leaves.y, leaves.x)).toBeCloseTo(Math.PI / 6);
    expect(Math.atan2(arrival.y, arrival.x)).toBeCloseTo(-Math.PI / 6);
    // The last stretch is straight, along the arrival.
    expect(tip.x - curve.end.x).toBeCloseTo(arrival.x * arcLastStretch);
    expect(tip.y - curve.end.y).toBeCloseTo(arrival.y * arcLastStretch);
  });

  it("keeps the tip of an arc that arrives at an angle the gap clear of the outline", () => {
    const { tip } = getArcLine(
      { source, target: turnedBy(target, 40), paired: false },
      noStagger,
    );
    // Measured square to the outline, which here is upright at x = 250.
    expect(250 - tip.x).toBeCloseTo(arcTipGap);
  });

  it("ends at the pointer, with no gap, for a target with no direction", () => {
    const pointer = arcEndAt({
      point: { x: 75, y: 200 },
      normal: { x: 0, y: 0 },
    });
    const { curve, tip, arrival } = getArcLine(
      { source, target: pointer, paired: false },
      noStagger,
    );
    expect(tip).toEqual({ x: 75, y: 200 });
    expect(Math.hypot(arrival.x, arrival.y)).toBeCloseTo(1);
    expect(arrival.y).toBeGreaterThan(0);
    expect(curve.lastControl).toEqual(curve.end);
  });

  it("keeps the tip of an arc between two ends that nearly touch on its own side of the middle", () => {
    const { curve, tip } = getArcLine(
      { source, target: reachedFromLeft(54, 0), paired: false },
      noStagger,
    );
    // The ends are 4 apart: the tip takes half.
    expect(curve.start).toEqual({ x: 50, y: 0 });
    expect(tip).toEqual({ x: 52, y: 0 });
  });

  it.each([0, 1, 50, 100])(
    "stays finite with its ends %s units apart",
    (distance) => {
      const { curve, tip, arrival } = getArcLine(
        { source, target: reachedFromLeft(50 + distance, 0), paired: true },
        { stagger: 1.5 },
      );
      const values = [
        ...Object.values(curve).flatMap(({ x, y }) => [x, y]),
        tip.x,
        tip.y,
        arrival.x,
        arrival.y,
      ];
      for (const value of values) {
        expect(Number.isFinite(value)).toBe(true);
      }
    },
  );
});

describe("arcs that head the same way", () => {
  const handleLength = (end: PlacedArcEnd, stagger: number): number => {
    const { curve } = getArcLine(
      { source: end, target: reachedFromLeft(400, 300), paired: false },
      { stagger },
    );
    return Math.hypot(
      curve.firstControl.x - curve.start.x,
      curve.firstControl.y - curve.start.y,
    );
  };

  it("turn sooner on the inside of a bend than on the outside", () => {
    // Both arcs leave to the right and bend down. On the right side of a
    // node, clockwise is down: the lower end is on the inside of the bend.
    const outside = { ...leavingRight(50, -8), fromMiddle: -8 };
    const inside = { ...leavingRight(50, 8), fromMiddle: 8 };
    expect(handleLength(inside, 1.5)).toBeLessThan(handleLength(outside, 1.5));
    expect(handleLength(inside, 0)).toBeCloseTo(handleLength(outside, 0), 0);
  });

  it("bow to their own left when they are a two-way pair", () => {
    const middleOf = (source: PlacedArcEnd, target: PlacedArcEnd) => {
      const { curve } = getArcLine(
        { source, target, paired: true },
        { stagger: 1.5 },
      );
      return (curve.firstControl.y + curve.lastControl.y) / 2;
    };
    const there = middleOf(leavingRight(50, 0), reachedFromLeft(250, 0));
    const back = middleOf(reachedFromLeft(250, 0), leavingRight(50, 0));
    // Up is to the left of an arc that runs to the right.
    expect(there).toBeLessThan(0);
    expect(back).toBeGreaterThan(0);
  });

  it("keep their lines as they are without stagger", () => {
    const pair = {
      source: leavingRight(50, 0),
      target: reachedFromLeft(250, 0),
    };
    expect(getArcLine({ ...pair, paired: true }, noStagger)).toEqual(
      getArcLine({ ...pair, paired: false }, noStagger),
    );
  });
});
