import { Box3, Matrix4, Ray, Vector3 } from "three";
import { expect, it } from "vitest";

import { findHall } from "./hall";

import type { SolidDraw } from "../draw-list";

type Size = [number, number, number];

const slab = (at: Size, size: Size, color = "grey"): SolidDraw => ({
  shape: "box",
  color,
  opacity: 1,
  tooltip: undefined,
  matrix: new Matrix4().makeTranslation(...at).scale(new Vector3(...size)),
});
const isPale = (color: string) => color === "pale";
const boundsOf = (solids: readonly SolidDraw[]) =>
  solids.reduce(
    (bounds, { matrix }) =>
      bounds.union(
        new Box3(
          new Vector3(-0.5, -0.5, -0.5),
          new Vector3(0.5, 0.5, 0.5),
        ).applyMatrix4(matrix),
      ),
    new Box3(),
  );

const floor = slab([0, -0.1, 0], [60, 0.2, 40]);
const wall = slab([0, 6, -20], [60, 12, 0.3]);
const pane = slab([10, 6, -19.8], [20, 4, 0.1], "pale");

it("tells the floor, the walls and the windows from what stands between them", () => {
  const door = slab([-20, 1.5, -19.8], [3, 3, 0.1]);
  const cabinet = slab([0, 1, 0], [4, 2, 0.05], "pale");
  const column = slab([-10, 6, -19.6], [0.6, 12, 0.4]);
  const pad = slab([0, 0.02, 0], [20, 0.04, 10]);
  const solids = [floor, wall, pane, door, cabinet, column, pad];
  const { surfaces } = findHall(solids, boundsOf(solids), isPale);
  expect(solids.map((solid) => surfaces.get(solid))).toEqual([
    "floor",
    "wall",
    "window",
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

it("lets the light of its sun through a window and nowhere else", () => {
  const solids = [floor, wall, pane];
  const { sun, openWalls } = findHall(solids, boundsOf(solids), isPale);
  if (!sun) {
    throw new Error("Expected a sun");
  }
  const isLit = (point: Vector3) =>
    !openWalls.some((matrix) =>
      new Ray(point, sun).intersectsBox(
        new Box3(
          new Vector3(-0.5, -0.5, -0.5),
          new Vector3(0.5, 0.5, 0.5),
        ).applyMatrix4(matrix),
      ),
    );
  // Follow the light down from a point of the wall to the floor.
  const landsFrom = (x: number, y: number) =>
    new Vector3(x, y, -20).addScaledVector(sun, -y / sun.y);
  expect(isLit(landsFrom(10, 6))).toBe(true);
  expect(isLit(landsFrom(1, 7.5))).toBe(true);
  expect(isLit(landsFrom(-3, 6))).toBe(false);
  expect(isLit(landsFrom(10, 3))).toBe(false);
  expect(isLit(landsFrom(10, 9))).toBe(false);
  // The middle of the window lands around the middle of the hall.
  expect(Math.abs(landsFrom(10, 6).z)).toBeLessThan(2);
});

it("takes the sun from the side the windows are on", () => {
  const turned = (solid: SolidDraw): SolidDraw => ({
    ...solid,
    matrix: new Matrix4().makeRotationY(-Math.PI / 2).multiply(solid.matrix),
  });
  const solids = [floor, wall, pane].map(turned);
  const { sun, surfaces } = findHall(solids, boundsOf(solids), isPale);
  expect(surfaces.size).toBe(3);
  expect(sun?.x).toBeGreaterThan(0.5);
});

it("takes no panel among machines for a wall, with or without a floor", () => {
  const conveyor = slab([0, 0.5, 0], [10, 1, 1]);
  const panel = slab([0, 1, -1], [4, 2, 0.05]);
  const sign = slab([0, 1.4, -0.97], [1.2, 0.5, 0.01], "pale");
  const ground = slab([0, -0.05, 0], [12, 0.1, 6]);
  const line = [conveyor, panel, sign];
  for (const solids of [line, [...line, ground]]) {
    const { surfaces, sun } = findHall(solids, boundsOf(solids), isPale);
    expect(line.some((solid) => surfaces.has(solid))).toBe(false);
    expect(sun).toBeNull();
  }
});

it("takes a sign on a fence along the floor for no window", () => {
  const ground = slab([0, -0.05, 0], [12, 0.1, 6]);
  const fence = slab([0, 1, -2.9], [10, 2, 0.05]);
  const sign = slab([0, 1.4, -2.87], [0.5, 0.3, 0.01], "pale");
  const solids = [ground, fence, sign];
  const { surfaces, sun } = findHall(solids, boundsOf(solids), isPale);
  expect(surfaces.has(sign)).toBe(false);
  expect(sun).toBeNull();
});

it("knows a floor with nothing on it", () => {
  const { surfaces } = findHall([floor], boundsOf([floor]), isPale);
  expect(surfaces.get(floor)).toBe("floor");
});

it.each([
  ["looks through too many walls", 400, 6],
  ["cuts a wall into too many pieces", 1, 300],
])(
  "keeps the walls and leaves out the windows before it %s",
  (_, high, wide) => {
    const isCrowdOfWalls = high > 1;
    const walls = Array.from({ length: high }, () => wall);
    const panes = Array.from({ length: wide }, (__, index) =>
      slab(
        [-29 + (58 * index) / wide, 6, -19.8],
        isCrowdOfWalls ? [4, 4, 0.1] : [0.1, 4, 0.004],
        "pale",
      ),
    );
    const solids = [floor, ...walls.map((solid) => ({ ...solid })), ...panes];
    const { surfaces, sun } = findHall(solids, boundsOf(solids), isPale);
    expect(new Set(surfaces.values())).toEqual(new Set(["floor", "wall"]));
    expect(sun).toBeNull();
  },
);

it("has no sun of its own for a scene without windows", () => {
  const solids = [floor, wall];
  expect(findHall(solids, boundsOf(solids), isPale)).toMatchObject({
    openWalls: [],
    sun: null,
  });
  expect(findHall([], new Box3(), isPale).surfaces.size).toBe(0);
});
