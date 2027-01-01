import { Position } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import {
  arcLastStretch,
  arcTipGap,
  type OutlineNode,
} from "@hashintel/petrinaut-core";

import { curvePath, fixedEndpoint, getArcPreviewLine } from "./outline-arcs";

const circle: OutlineNode = {
  position: { x: 40, y: 60 },
  width: 100,
  height: 100,
  cornerRadius: 50,
};

describe("the line of an arc that is being drawn", () => {
  const source = { ...circle, position: { x: 0, y: 0 } };
  const target = { ...circle, position: { x: 300, y: 0 } };

  it("runs from the outline of the source to a tip short of the outline of the target", () => {
    const { curve, tip, arrival } = getArcPreviewLine(source, target);
    expect(curve.start).toEqual({ x: 50, y: 0 });
    expect(tip).toEqual({ x: 250 - arcTipGap, y: 0 });
    expect(arrival).toEqual({ x: 1, y: 0 });
    expect(curve.end).toEqual({ x: tip.x - arcLastStretch, y: 0 });
  });

  it("aims at the centre of each node, and meets each outline square on", () => {
    const below = { ...circle, position: { x: 300, y: 400 } };
    const { curve, arrival } = getArcPreviewLine(source, below);
    // Three across and four down: a fifth of the radius for each.
    expect(curve.start.x).toBeCloseTo(30);
    expect(curve.start.y).toBeCloseTo(40);
    expect(arrival.x).toBeCloseTo(0.6);
    expect(arrival.y).toBeCloseTo(0.8);
  });

  it("ends at the pointer, with no gap", () => {
    const { tip, arrival } = getArcPreviewLine(source, fixedEndpoint(75, 200));
    expect(tip).toEqual({ x: 75, y: 200 });
    expect(Math.hypot(arrival.x, arrival.y)).toBeCloseTo(1);
    expect(arrival.y).toBeGreaterThan(0);
  });

  it("leaves a component port along the side its handle sits on", () => {
    const { start, firstControl } = getArcPreviewLine(
      fixedEndpoint(-200, 100, Position.Right),
      target,
    ).curve;
    expect(start).toEqual({ x: -200, y: 100 });
    expect(firstControl.x).toBeGreaterThan(-200);
    expect(firstControl.y).toBe(100);
  });

  it("arrives at a component port from the side its handle sits on, short of the pin", () => {
    const { curve, tip, arrival } = getArcPreviewLine(
      source,
      fixedEndpoint(300, 100, Position.Left),
    );
    expect(tip).toEqual({ x: 300 - arcTipGap, y: 100 });
    expect(arrival).toEqual({ x: 1, y: 0 });
    expect(curve.end).toEqual({ x: tip.x - arcLastStretch, y: 100 });
  });

  it.each([0, 1, 50, 100])(
    "stays finite with %s pixels between centers",
    (distance) => {
      const { curve, tip, arrival } = getArcPreviewLine(source, {
        ...target,
        position: { x: distance, y: 0 },
      });
      expect(curvePath(curve)).not.toMatch(/NaN|Infinity/);
      for (const value of [tip.x, tip.y, arrival.x, arrival.y]) {
        expect(Number.isFinite(value)).toBe(true);
      }
    },
  );
});

describe("path data", () => {
  it("writes a curve to a hundredth of a unit", () => {
    expect(
      curvePath({
        start: { x: 0.004, y: 1 / 3 },
        firstControl: { x: 10, y: -20.129 },
        lastControl: { x: 30.5, y: 40 },
        end: { x: 50, y: 60 },
      }),
    ).toBe("M0,0.33C10,-20.13 30.5,40 50,60");
  });
});
