import { describe, expect, it } from "vitest";

import { DOCK_MAX_SCALE, dockTransforms } from "./magnifying-dock";

// 24 px items with 2 px gaps.
const itemsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    top: index * 26,
    height: 24,
  }));
// 3 items: tops 0, 26, 52.
const column = itemsOf(3);
// 7 items, hovered in the middle so the clamp at the end stays out of it.
const tall = itemsOf(7);
const tallPointer = 3 * 26 + 12;

describe("dockTransforms", () => {
  it("magnifies the item under the pointer most and its neighbours less", () => {
    const [top, middle, bottom] = dockTransforms(column, 38);
    expect(middle!.scale).toBeCloseTo(DOCK_MAX_SCALE, 5);
    expect(top!.scale).toBeLessThan(middle!.scale);
    expect(bottom!.scale).toBeLessThan(middle!.scale);
    expect(top!.scale).toBeCloseTo(bottom!.scale, 5);
    expect(top!.scale).toBeGreaterThan(1);
  });

  it("keeps every gap at its layout width while the items grow", () => {
    const transforms = dockTransforms(tall, tallPointer);
    for (let index = 1; index < tall.length; index += 1) {
      const above = tall[index - 1]!;
      const below = tall[index]!;
      const aboveBottom =
        above.top +
        above.height / 2 +
        transforms[index - 1]!.shift +
        (above.height * transforms[index - 1]!.scale) / 2;
      const belowTop =
        below.top +
        below.height / 2 +
        transforms[index]!.shift -
        (below.height * transforms[index]!.scale) / 2;
      expect(belowTop - aboveBottom).toBeCloseTo(2, 5);
    }
  });

  it("never grows past the end of the column", () => {
    const [top, middle, bottom] = dockTransforms(column, 64);
    const scaledBottom = 64 + bottom!.shift + (24 * bottom!.scale) / 2;
    expect(scaledBottom).toBeLessThanOrEqual(76 + 1e-6);
    // The column moved up as a whole instead.
    expect(middle!.shift).toBeLessThan(0);
    expect(top!.shift).toBeLessThan(middle!.shift);
  });

  it("makes room for the full growth between neighbours", () => {
    const [top, middle] = dockTransforms(column, 38);
    // The gap between the top item's scaled bottom and the middle item's
    // scaled top stays the 2 px of the layout.
    const topBottom = 12 + top!.shift + (24 * top!.scale) / 2;
    const middleTop = 38 + middle!.shift - (24 * middle!.scale) / 2;
    expect(middleTop - topBottom).toBeCloseTo(2, 5);
  });

  it("leaves a far-away column alone", () => {
    for (const { scale, shift } of dockTransforms(column, 400)) {
      expect(scale).toBeCloseTo(1, 5);
      expect(shift).toBeCloseTo(0, 5);
    }
  });
});
