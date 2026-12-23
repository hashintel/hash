import { expect, test } from "vitest";

import { positionPanels, savePositions } from "./layout";

test("arranges common dashboards in equal columns above the table", () => {
  const positions = positionPanels(["a", "b", "c", "table"], undefined);
  expect(positions.map(({ x, w }) => [x, w])).toEqual([
    [0, 4],
    [4, 4],
    [8, 4],
    [0, 12],
  ]);
  expect(positions[3]!.y).toBe(positions[0]!.h);
});

test("keeps custom positions through removal, changes to data and the addition of a new metric", () => {
  const grid = [
    { i: "a", x: 6, y: 0, w: 6, h: 6 },
    { i: "b", x: 0, y: 0, w: 6, h: 4 },
  ];
  const positions = positionPanels(["a", "c"], grid);
  expect(savePositions(positions)[0]).toEqual(grid[0]);
  expect(positions[1]!.y).toBe(6);
  expect(positions.some((item) => item.i === "b")).toBe(false);
});

test("keeps a table inside the grid even if its saved width is too small", () => {
  expect(
    positionPanels(["table"], [{ i: "table", x: 9, y: 0, w: 3, h: 3 }])[0],
  ).toMatchObject({ x: 7, w: 5, h: 5 });
});

test("fits filter controls and expanded groups until a table has a saved size", () => {
  const height = (
    pixels: number,
    grid?: Parameters<typeof positionPanels>[1],
  ) => positionPanels(["table"], grid, pixels)[0]!.h;
  expect(height(204)).toBe(6);
  expect(height(205)).toBe(7);
  expect(height(423)).toBe(13);
  expect(height(1200)).toBe(24);
  expect(height(423, [{ i: "table", x: 0, y: 0, w: 8, h: 7 }])).toBe(7);
});
