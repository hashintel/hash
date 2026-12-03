import { Position } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import {
  arcLastStretch,
  arcTipGap,
  curvePath,
  fixedEndpoint,
  getOutlineArcLine,
  getOutlineAttachment,
  type OutlineNode,
} from "./outline-arcs";

const circle: OutlineNode = {
  position: { x: 40, y: 60 },
  width: 100,
  height: 100,
  cornerRadius: 50,
};

describe("outline attachments", () => {
  it.each([0, 30, 45, 90, 135, 180, 225, 270, 315])(
    "intersects a circle at %s degrees with an outward unit normal",
    (degrees) => {
      const angle = (degrees * Math.PI) / 180;
      const direction = { x: Math.cos(angle), y: Math.sin(angle) };
      const { point, normal } = getOutlineAttachment(circle, direction);
      expect(point.x).toBeCloseTo(circle.position.x + 50 * direction.x);
      expect(point.y).toBeCloseTo(circle.position.y + 50 * direction.y);
      expect(normal.x).toBeCloseTo(direction.x);
      expect(normal.y).toBeCloseTo(direction.y);
    },
  );

  it("uses the top of a wide capsule and the curve at its end", () => {
    const capsule = { ...circle, width: 200, height: 40, cornerRadius: 20 };
    const top = getOutlineAttachment(capsule, { x: 1, y: -1 });
    expect(top.point).toEqual({ x: 60, y: 40 });
    expect(top.normal).toEqual({ x: 0, y: -1 });

    const end = getOutlineAttachment(capsule, { x: 10, y: 1 });
    expect(Math.hypot(end.point.x - 120, end.point.y - 60)).toBeCloseTo(20);
    expect(Math.hypot(end.normal.x, end.normal.y)).toBeCloseTo(1);
    expect(end.normal.x).toBeGreaterThan(0);
    expect(end.normal.y).toBeGreaterThan(0);
  });

  it("clips a diagonal to a rounded corner rather than its bounding box", () => {
    const rounded = { ...circle, cornerRadius: 12 };
    const { point, normal } = getOutlineAttachment(rounded, { x: 1, y: 1 });
    expect(point.x).toBeCloseTo(40 + 38 + 12 / Math.sqrt(2));
    expect(point.y).toBeCloseTo(60 + 38 + 12 / Math.sqrt(2));
    expect(normal.x).toBeCloseTo(1 / Math.sqrt(2));
    expect(normal.y).toBeCloseTo(1 / Math.sqrt(2));
  });

  it("keeps rectangular transitions on their boundary", () => {
    const rectangle = { ...circle, width: 160, height: 40, cornerRadius: 0 };
    expect(getOutlineAttachment(rectangle, { x: -1, y: 0 })).toEqual({
      point: { x: -40, y: 60 },
      normal: { x: -1, y: 0 },
    });
    expect(getOutlineAttachment(rectangle, { x: 1, y: 1 })).toEqual({
      point: { x: 60, y: 80 },
      normal: { x: 0, y: 1 },
    });
  });
});

describe("the line of an arc between two ends", () => {
  const source = { ...circle, position: { x: 0, y: 0 } };
  const target = { ...circle, position: { x: 300, y: 0 } };

  it("runs from the outline of the source to a tip short of the outline of the target", () => {
    const { curve, tip, arrival } = getOutlineArcLine(source, target);
    expect(curve.start).toEqual({ x: 50, y: 0 });
    expect(tip).toEqual({ x: 250 - arcTipGap, y: 0 });
    expect(arrival).toEqual({ x: 1, y: 0 });
  });

  it("ends its curve a last stretch before the tip, arriving along it", () => {
    const { curve, tip } = getOutlineArcLine(source, target);
    expect(curve.end).toEqual({ x: tip.x - arcLastStretch, y: 0 });
    expect(curve.lastControl.x).toBeLessThan(curve.end.x);
    expect(curve.lastControl.y).toBe(0);
  });

  it("separates both directions onto opposite sides", () => {
    const forward = getOutlineArcLine(source, target, true);
    const reverse = getOutlineArcLine(target, source, true);
    expect(forward.curve.start.y).toBeGreaterThan(0);
    expect(forward.tip.y).toBeGreaterThan(0);
    // Each tip is the gap out from the outline, along the radius through
    // the point the other arc starts at, mirrored.
    const out = (50 + arcTipGap) / 50;
    expect(reverse.tip.x).toBeCloseTo(forward.curve.start.x * out);
    expect(reverse.tip.y).toBeCloseTo(-forward.curve.start.y * out);
    expect(forward.tip.x - 300).toBeCloseTo(
      (reverse.curve.start.x - 300) * out,
    );
    expect(forward.tip.y).toBeCloseTo(-reverse.curve.start.y * out);
  });

  it("ends an unsnapped preview at the pointer, with no gap", () => {
    const { tip, arrival } = getOutlineArcLine(source, fixedEndpoint(75, 200));
    expect(tip).toEqual({ x: 75, y: 200 });
    expect(Math.hypot(arrival.x, arrival.y)).toBeCloseTo(1);
    expect(arrival.y).toBeGreaterThan(0);
  });

  it("leaves a component port along the side its handle sits on", () => {
    const { start, firstControl } = getOutlineArcLine(
      fixedEndpoint(-200, 100, Position.Right),
      target,
    ).curve;
    expect(start).toEqual({ x: -200, y: 100 });
    expect(firstControl.x).toBeGreaterThan(-200);
    expect(firstControl.y).toBe(100);
  });

  it("arrives at a component port from the side its handle sits on, short of the pin", () => {
    const { curve, tip, arrival } = getOutlineArcLine(
      source,
      fixedEndpoint(300, 100, Position.Left),
    );
    expect(tip).toEqual({ x: 300 - arcTipGap, y: 100 });
    expect(arrival).toEqual({ x: 1, y: 0 });
    expect(curve.end).toEqual({ x: tip.x - arcLastStretch, y: 100 });
  });

  it("separates arcs into and out of one component at the transition", () => {
    const transition = { ...circle, width: 160, height: 80, cornerRadius: 0 };
    const intoPort = fixedEndpoint(400, 110, Position.Left);
    const outOfPort = fixedEndpoint(600, 110, Position.Right);

    const together = getOutlineArcLine(transition, intoPort);
    const back = getOutlineArcLine(outOfPort, transition);
    expect(Math.abs(together.curve.start.y - back.tip.y)).toBeLessThan(10);

    const into = getOutlineArcLine(transition, intoPort, true);
    const outOf = getOutlineArcLine(outOfPort, transition, true);
    expect(Math.abs(into.curve.start.y - outOf.tip.y)).toBeGreaterThan(30);
  });

  it("keeps the tip of an arc between two nodes that nearly touch on its own side of the middle", () => {
    const near = { ...circle, position: { x: 104, y: 0 } };
    const { curve, tip } = getOutlineArcLine(source, near);
    // The outlines are 4 apart: the tip takes half.
    expect(curve.start).toEqual({ x: 50, y: 0 });
    expect(tip).toEqual({ x: 52, y: 0 });
  });

  it.each([0, 1, 50, 100])(
    "stays finite with %s pixels between centers",
    (distance) => {
      const { curve, tip, arrival } = getOutlineArcLine(
        source,
        { ...target, position: { x: distance, y: 0 } },
        true,
      );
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
