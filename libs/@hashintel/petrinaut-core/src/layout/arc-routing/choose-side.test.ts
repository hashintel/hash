import { describe, expect, it } from "vitest";

import { chooseSide, sideReach } from "./choose-side";

import type { OutlineNode } from "../outline";

const node = (
  width: number,
  height: number,
  cornerRadius: number,
): OutlineNode => ({ position: { x: 0, y: 0 }, width, height, cornerRadius });

const transition = node(180, 50, 0);
const pill = node(180, 50, 25);
const circle = node(104, 104, 52);

/** Directions all round a node, none of them along an axis. */
const directions = Array.from({ length: 720 }, (_, step) => {
  const angle = (step * Math.PI) / 360 + 0.001;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});

describe("how far a side reaches", () => {
  it("is up to the corner of a box", () => {
    expect(sideReach(transition)).toBeCloseTo(Math.atan2(25, 90));
  });

  it("takes in the whole round end of a pill", () => {
    expect(sideReach(pill)).toBeCloseTo(Math.atan2(25, 65));
  });

  it("is an eighth of a turn on a circle", () => {
    expect(sideReach(circle)).toBeCloseTo(Math.PI / 4);
  });
});

describe("the side an end takes", () => {
  it.each([
    ["right", { x: 1, y: 0.1 }],
    ["bottom", { x: 0.2, y: 1 }],
    ["left", { x: -1, y: -0.1 }],
    ["top", { x: -0.2, y: -1 }],
  ] as const)(
    "is the %s side for a node it faces, with no preference",
    (side, toward) => {
      for (const favoured of ["left", "right"] as const) {
        expect(chooseSide(toward, favoured, sideReach(transition), 0)).toBe(
          side,
        );
      }
    },
  );

  it.each([0, 0.25, 0.5, 0.75, 1])(
    "is the favoured one more often at a preference of %s, and never from behind it",
    (preference) => {
      for (const shape of [transition, pill, circle]) {
        const reach = sideReach(shape);
        let favouredCount = 0;
        for (const toward of directions) {
          const arrives = chooseSide(toward, "left", reach, preference);
          const leaves = chooseSide(
            { x: -toward.x, y: toward.y },
            "right",
            reach,
            preference,
          );
          // An arc that leaves mirrors one that arrives.
          expect(leaves === "right").toBe(arrives === "left");
          if (arrives === "left") {
            favouredCount++;
            expect(toward.x).toBeLessThan(0);
          }
          if (preference === 1 && toward.x < 0) {
            expect(arrives).toBe("left");
          }
        }
        // From its own share of the directions to half of them.
        const ownShare = reach / Math.PI;
        const share = favouredCount / directions.length;
        expect(share).toBeCloseTo(ownShare + preference * (0.5 - ownShare), 2);
      }
    },
  );

  it("leaves the far side a part of what it faces, at any preference", () => {
    const reach = sideReach(transition);
    expect(chooseSide({ x: 1, y: 0.01 }, "left", reach, 1)).toBe("right");
    expect(chooseSide({ x: 1, y: 0.01 }, "left", reach, 0)).toBe("right");
  });
});
