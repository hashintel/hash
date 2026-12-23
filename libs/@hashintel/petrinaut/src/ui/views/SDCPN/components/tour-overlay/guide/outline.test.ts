import { expect, it } from "vitest";

import { outlinePath } from "./outline";

const box = (x: number, y: number) => ({ x, y, width: 80, height: 80 });

/** The corners the path rounds: the first point after each `Q`. */
const cornersOf = (path: string) =>
  [...path.matchAll(/Q([\d.-]+) ([\d.-]+)/gu)].map(([, x, y]) => [
    Number(x),
    Number(y),
  ]);

it("leaves room around one box", () => {
  expect(cornersOf(outlinePath([box(0, 0)]))).toEqual([
    [-14, -14],
    [94, -14],
    [94, 94],
    [-14, 94],
  ]);
});

it("cuts the corners a rectangle around boxes on a diagonal would have", () => {
  const corners = cornersOf(outlinePath([box(0, 0), box(300, 300)]));

  expect(corners).toHaveLength(6);
  expect(corners).not.toContainEqual([394, -14]);
  expect(corners).not.toContainEqual([-14, 394]);
});

it("leaves out a box that lies between others", () => {
  expect(outlinePath([box(0, 0), box(150, 0), box(300, 0)])).toBe(
    outlinePath([box(0, 0), box(300, 0)]),
  );
});

it("is empty around nothing", () => {
  expect(outlinePath([])).toBe("");
});
