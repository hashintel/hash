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

const turnedBy = (degrees: number, solids: readonly SolidDraw[]) =>
  solids.map((solid) => ({
    ...solid,
    matrix: new Matrix4()
      .makeRotationY((degrees * Math.PI) / 180)
      .multiply(solid.matrix),
  }));

const floor = slab([0, -0.1, 0], [60, 0.2, 40]);
const wall = slab([0, 6, -20], [60, 12, 0.3]);
const pane = slab([10, 6, -19.8], [20, 4, 0.1], "pale");

it("tells the floor, the walls and the windows from what stands between them", () => {
  const door = slab([-20, 1.5, -19.8], [3, 3, 0.1]);
  const cabinet = slab([0, 1, 0], [4, 2, 0.05], "pale");
  const column = slab([-10, 6, -19.6], [0.6, 12, 0.4]);
  const pad = slab([0, 0.02, 0], [20, 0.04, 10]);
  const solids = [floor, wall, pane, door, cabinet, column, pad];
  const { surfaces, ground } = findHall(solids, boundsOf(solids), isPale);
  expect(ground).toBeCloseTo(0);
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

it.each([0, 5, 45, 100])(
  "lets the light of its sun through a window and nowhere else, turned by %s degrees",
  (degrees) => {
    const solids = turnedBy(degrees, [floor, wall, pane]);
    const { sun, openWalls } = findHall(solids, boundsOf(solids), isPale);
    if (!sun) {
      throw new Error("Expected a sun");
    }
    // Look at it along the walls of the hall.
    const back = new Matrix4().makeRotationY((-degrees * Math.PI) / 180);
    sun.transformDirection(back);
    const isLit = (point: Vector3) =>
      !openWalls.some((matrix) =>
        new Ray(point, sun).intersectsBox(
          new Box3(
            new Vector3(-0.5, -0.5, -0.5),
            new Vector3(0.5, 0.5, 0.5),
          ).applyMatrix4(back.clone().multiply(matrix)),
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
  },
);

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

it.each([0, 90, 30])(
  "finds a hall around the small thing a view fits, turned by %s degrees, and not what is on its way to it",
  (degrees) => {
    const hall = turnedBy(degrees, [floor, wall, pane]);
    const truck = slab([200, 2, 0], [12, 4, 3]);
    const kiosk = slab([50, 0.5, 0], [1, 1, 1]);
    const { surfaces, bounds } = findHall(
      [...hall, truck, kiosk, slab([0, 11, 0], [2, 22, 2])],
      boundsOf([kiosk]),
      isPale,
    );
    expect([...surfaces.values()]).toEqual(["floor", "wall", "window"]);
    const around = bounds?.clone().expandByScalar(1e-6);
    expect(around?.containsBox(boundsOf([...hall, kiosk]))).toBe(true);
    expect(around?.max.x).toBeLessThan(60);
  },
);

it("keeps the windows of a turned hall while something taller drives through", () => {
  const hall = turnedBy(20, [floor, wall, pane]);
  const crane = slab([0, 11, 0], [2, 22, 2]);
  const { sun } = findHall([...hall, crane], boundsOf(hall), isPale);
  expect(sun).not.toBeNull();
});

it("looks through as many panes of white walls as of others", () => {
  const walls = Array.from({ length: 4 }, () =>
    slab([0, 6, -20], [60, 12, 0.3], "pale"),
  );
  const panes = Array.from({ length: 125 }, (_, index) =>
    slab([-29 + index * 0.46, 6, -19.8], [0.4, 4, 0.01], "pale"),
  );
  const solids = [floor, ...walls, ...panes];
  expect(findHall(solids, boundsOf(solids), isPale).sun).not.toBeNull();
});

it("tells a tall window from the wall it lies on", () => {
  const tallPane = slab([10, 6, -19.8], [20, 8, 0.1], "pale");
  const solids = [floor, wall, tallPane];
  const { surfaces, sun } = findHall(solids, boundsOf(solids), isPale);
  expect(surfaces.get(wall)).toBe("wall");
  expect(surfaces.get(tallPane)).toBe("window");
  expect(sun?.z).toBeLessThan(0);
});

it("takes a wall that stands outside the floor for none of the hall's", () => {
  const ground = slab([0, -0.1, 0], [40, 0.2, 40]);
  const outside = slab([0, 5, -25], [40, 10, 0.3]);
  const window = slab([0, 5, -24.8], [20, 3, 0.1], "pale");
  const solids = [ground, outside, window];
  const { surfaces, sun } = findHall(solids, boundsOf(solids), isPale);
  expect(surfaces.has(outside)).toBe(false);
  expect(sun).toBeNull();
});

it("takes the sun from the side with most glass, however many walls it has", () => {
  const solids = [
    floor,
    slab([-15, 6, -20], [30, 12, 0.3]),
    slab([15, 6, -20], [30, 12, 0.3]),
    slab([-15, 6, -19.8], [20, 4, 0.1], "pale"),
    slab([15, 6, -19.8], [20, 4, 0.1], "pale"),
    slab([0, 6, 20], [60, 12, 0.3]),
    slab([0, 6, 19.8], [25, 4, 0.1], "pale"),
  ];
  const { sun } = findHall(solids, boundsOf(solids), isPale);
  expect(sun?.z).toBeLessThan(0);
});

it("takes no panel among machines for a wall, with or without a floor", () => {
  const conveyor = slab([0, 0.5, 0], [10, 1, 1]);
  const panel = slab([0, 1, -1], [4, 2, 0.05]);
  const sign = slab([0, 1.4, -0.97], [1.2, 0.5, 0.01], "pale");
  // Sunk into the ground, so its top is not the lowest point of the scene.
  const slabFloor = slab([0, -0.25, 0], [12, 0.1, 6]);
  const line = [conveyor, panel, sign];
  for (const [solids, top] of [
    [line, null],
    [[...line, slabFloor], -0.2],
  ] as const) {
    const { surfaces, sun, ground } = findHall(
      solids,
      boundsOf(solids),
      isPale,
    );
    expect(ground).toEqual(top === null ? null : expect.closeTo(top));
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
