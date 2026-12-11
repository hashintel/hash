import { describe, expect, it } from "vitest";

import { arcLastStretch } from "@hashintel/petrinaut-core";

import {
  ARC_STROKE_WIDTH,
  arcHeadPath,
  arcLineStop,
  casedArcHeadPath,
} from "./arc-head";

import type { CanvasPoint } from "../../../canvas-scene";

/** The corners of a head, in the order they are drawn. */
const cornersOf = (path: string): CanvasPoint[] =>
  [...path.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map((match) => ({
    x: Number(match[1]),
    y: Number(match[2]),
  }));

/** The four corners of a head that points to the right, at (100, 50). */
const headAt100 = (headPath: typeof arcHeadPath) => {
  const [tip, upper, middle, lower] = cornersOf(
    headPath({ x: 100, y: 50 }, { x: 1, y: 0 }),
  );
  if (!tip || !upper || !middle || !lower) {
    throw new Error("a head has four corners");
  }
  return { tip, upper, middle, lower };
};

describe("the head of an arc as a path", () => {
  it("is a triangle with its tip where the arc ends", () => {
    expect(cornersOf(arcHeadPath({ x: 100, y: 50 }, { x: 1, y: 0 }))).toEqual([
      { x: 100, y: 50 },
      { x: 91, y: 44.75 },
      // The back is cut in by half a unit at the middle, where the line ends.
      { x: 100 - arcLastStretch, y: 50 },
      { x: 91, y: 55.25 },
    ]);
  });

  it("has sharp corners", () => {
    expect(arcHeadPath({ x: 0, y: 0 }, { x: 1, y: 0 })).toMatch(
      /^M[^A-Z]+L[^A-Z]+L[^A-Z]+L[^A-Z]+Z$/,
    );
  });

  it("turns with the arc", () => {
    const along = cornersOf(arcHeadPath({ x: 0, y: 0 }, { x: 1, y: 0 }));
    const down = cornersOf(arcHeadPath({ x: 0, y: 0 }, { x: 0, y: 1 }));

    expect(down).toHaveLength(along.length);
    for (const [index, corner] of along.entries()) {
      // A quarter turn clockwise on screen takes (x, y) to (-y, x).
      expect(down[index]?.x).toBeCloseTo(-corner.y);
      expect(down[index]?.y).toBeCloseTo(corner.x);
    }
  });

  it("is one closed outline, so that a fill covers it once", () => {
    const path = arcHeadPath({ x: 0, y: 0 }, { x: 1, y: 0 });
    expect(path.match(/M/g)).toHaveLength(1);
    expect(path.endsWith("Z")).toBe(true);
  });
});

describe("the head of an arc in its casing", () => {
  it("has the tip of a plain head and is wider than the casing where the line ends", () => {
    const { tip, upper, middle, lower } = headAt100(casedArcHeadPath);

    expect(tip).toEqual({ x: 100, y: 50 });
    expect(middle.y).toBe(50);
    // The casing is 10 units wide and ends where the last stretch begins.
    // The head's sides are straight from its tip to its outer corners.
    const halfWidthThere =
      ((lower.y - upper.y) / 2) * (arcLastStretch / (100 - upper.x));
    expect(halfWidthThere).toBeGreaterThan(5);
    // And it begins before the line ends, so the casing ends inside it.
    expect(middle.x).toBeLessThan(100 - arcLastStretch);
  });
});

describe("where the whole line of an arc stops", () => {
  it.each([
    ["its head", arcHeadPath],
    ["the head of its casing", casedArcHeadPath],
  ])("is inside %s, with its round end", (_name, headPath) => {
    const { tip, upper, middle, lower } = headAt100(headPath);
    const lineEnd = { x: tip.x - arcLineStop, y: tip.y };
    const radius = ARC_STROKE_WIDTH / 2;
    /** How far the end of the line is from the side that runs to `corner`. */
    const toSide = (corner: CanvasPoint) => {
      const side = { x: corner.x - tip.x, y: corner.y - tip.y };
      return (
        Math.abs(side.x * (lineEnd.y - tip.y) - side.y * (lineEnd.x - tip.x)) /
        Math.hypot(side.x, side.y)
      );
    };

    // The end is a circle as wide as the line. It shows beside the head if
    // it comes nearer a side than its radius.
    expect(toSide(upper)).toBeGreaterThan(radius);
    expect(toSide(lower)).toBeGreaterThan(radius);
    // And the line runs on past the back of the head, so no gap shows.
    expect(lineEnd.x - radius).toBeGreaterThan(middle.x);
  });
});
