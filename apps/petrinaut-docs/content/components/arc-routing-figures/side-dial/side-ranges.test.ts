import { describe, expect, it } from "vitest";

import { defaultArcRoutingSettings } from "@hashintel/petrinaut-core";

import {
  degreesOf,
  ringPath,
  sideRanges,
  sides,
  sideTaken,
} from "./side-ranges";

const box = {
  position: { x: 0, y: 0 },
  width: 180,
  height: 60,
  cornerRadius: 0,
};

const settingsAt = (sidePreference: number) => ({
  ...defaultArcRoutingSettings,
  sidePreference,
});

const degrees = (arrives: boolean, sidePreference: number) => {
  const ranges = sideRanges(box, arrives, settingsAt(sidePreference));
  return Object.fromEntries(
    sides.map((side) => [side, degreesOf(ranges, side)]),
  );
};

describe("the bearings a side is taken from", () => {
  it("cover the whole turn around the node", () => {
    const spans = degrees(true, 0.5);
    expect(sides.reduce((total, side) => total + (spans[side] ?? 0), 0)).toBe(
      360,
    );
  });

  it("are the same for an arc either way with no preference, and reach to the corners of a box", () => {
    expect(degrees(true, 0)).toEqual(degrees(false, 0));
    // The corner of the box is 18.4 degrees off straight right.
    expect(degrees(true, 0).right).toBe(37);
  });

  it("are half the turn for the left side of an arc that arrives, and the right side of one that leaves, at full preference", () => {
    expect(degrees(true, 1).left).toBe(180);
    expect(degrees(false, 1).right).toBe(180);
  });
});

describe("the side an arc takes", () => {
  it("is the one its other end is beside, with no preference", () => {
    expect(sideTaken(box, { x: 0, y: -300 }, true, settingsAt(0))).toBe("top");
    expect(sideTaken(box, { x: 300, y: 10 }, false, settingsAt(0))).toBe(
      "right",
    );
  });
});

describe("a range as a piece of a ring", () => {
  it("runs along the outer edge and back along the inner one", () => {
    expect(
      ringPath({ x: 0, y: 0 }, 10, 20, { side: "right", from: 0, to: 90 }),
    ).toBe("M20,0A20,20 0 0 1 0,20L0,10A10,10 0 0 0 10,0Z");
  });
});
