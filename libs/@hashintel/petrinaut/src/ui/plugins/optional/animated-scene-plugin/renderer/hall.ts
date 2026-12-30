/**
 * Finds the building in a scene: the floor everything stands on, the walls
 * around it, and the windows in them. A scene names none of these, so they
 * are told by their size and place among the boxes it draws.
 */
import { Box3, Matrix4, Vector3 } from "three";

import type { SolidDraw } from "../draw-list";

export type Surface = "floor" | "wall" | "window";

export type Hall = {
  /** What each box of the building is. */
  surfaces: ReadonlyMap<SolidDraw, Surface>;
  /**
   * The walls that have windows, cut into boxes that leave the windows open.
   * Sunlight is let in by these, as the windows of a scene are panes that lie
   * on a whole wall.
   */
  openWalls: readonly Matrix4[];
  /** Towards the sun that shines in through most of the windows, if any. */
  sun: Vector3 | null;
  /** Around a hall with windows that is larger than the box it was looked for in. */
  bounds: Box3 | null;
  /** How high the top of the floor lies, if there is a floor. */
  ground: number | null;
};

export const noHall: Hall = {
  surfaces: new Map(),
  openWalls: [],
  sun: null,
  bounds: null,
  ground: null,
};

// This runs on every frame, and a scene can hold thousands of thin boxes. One
// with more to look through or to cut than this gets no windows.
const maxWallPanePairs = 500;
const maxWallPieces = 500;

type Slab = { solid: SolidDraw; box: Box3; size: Vector3 };
type Level = "x" | "z";

const unitBox = new Box3(
  new Vector3(-0.5, -0.5, -0.5),
  new Vector3(0.5, 0.5, 0.5),
);

/** The level axis a slab is thin along. */
const thinAxis = ({ size }: Slab): Level => (size.x < size.z ? "x" : "z");
const longAxis = (slab: Slab): Level => (thinAxis(slab) === "x" ? "z" : "x");

/** The area of the broad side of an upright slab. */
const faceOf = ({ size }: Slab): number => size.y * Math.max(size.x, size.z);

/** Whether `pane` lies against `wall`, inside its outline. */
const liesOn = (pane: Slab, wall: Slab): boolean => {
  const thin = thinAxis(wall);
  const long = longAxis(wall);
  const slack = wall.size.y * 0.02;
  return (
    thinAxis(pane) === thin &&
    pane.box.min.y > wall.box.min.y - slack &&
    pane.box.max.y < wall.box.max.y + slack &&
    pane.box.min[long] > wall.box.min[long] - slack &&
    pane.box.max[long] < wall.box.max[long] + slack &&
    pane.box.min[thin] < wall.box.max[thin] + slack &&
    pane.box.max[thin] > wall.box.min[thin] - slack
  );
};

const matrixOf = (box: Box3): Matrix4 =>
  new Matrix4()
    .makeTranslation(box.getCenter(new Vector3()))
    .scale(box.getSize(new Vector3()));

/** The boxes left of `wall` once each pane is cut out of it, unless they are too many. */
const cutOpen = (wall: Slab, panes: readonly Slab[]): Box3[] | null => {
  const long = longAxis(wall);
  let pieces = [wall.box];
  for (const { box: pane } of panes) {
    pieces = pieces.flatMap((piece) => {
      const from = Math.max(piece.min[long], pane.min[long]);
      const to = Math.min(piece.max[long], pane.max[long]);
      const low = Math.max(piece.min.y, pane.min.y);
      const high = Math.min(piece.max.y, pane.max.y);
      if (from >= to || low >= high) {
        return [piece];
      }
      const before = piece.clone();
      before.max[long] = from;
      const after = piece.clone();
      after.min[long] = to;
      const below = piece.clone();
      below.min[long] = from;
      below.max[long] = to;
      const above = below.clone();
      below.max.y = low;
      above.min.y = high;
      return [before, after, below, above].filter(
        (left) => left.max[long] > left.min[long] && left.max.y > left.min.y,
      );
    });
    if (pieces.length > maxWallPieces) {
      return null;
    }
  }
  return pieces;
};

/**
 * Towards a sun outside `wall` whose light comes in through `panes` and lands
 * around the middle of the scene.
 */
const sunThrough = (
  wall: Slab,
  panes: readonly Slab[],
  bounds: Box3,
): Vector3 => {
  const thin = thinAxis(wall);
  const middle = bounds.getCenter(new Vector3());
  const inward = middle[thin] - wall.box.getCenter(new Vector3())[thin];
  const height =
    panes.reduce((sum, { box }) => sum + (box.min.y + box.max.y) / 2, 0) /
      panes.length -
    bounds.min.y;
  const slope = Math.min(
    1,
    Math.max(0.2, height / Math.max(Math.abs(inward), 1e-6)),
  );
  const sun = new Vector3(0, slope, 0);
  sun[thin] = inward > 0 ? -1 : 1;
  // From one side, so that the light crosses the floor at a slant.
  sun[longAxis(wall)] = -0.54;
  return sun.normalize();
};

const footprintOf = (box: Box3): number =>
  (box.max.x - box.min.x) * (box.max.z - box.min.z);

/**
 * How a hall is turned, and the box to compare its parts with, along its own
 * walls. That is `bounds`, unless the broadest thing that lies flat is turned
 * or is larger: then it is what stands on that floor.
 */
const siteOf = (
  solids: readonly SolidDraw[],
  bounds: Box3,
): { turn: Matrix4 | null; within: Box3; isLarger: boolean } => {
  let floor: Matrix4 | null = null;
  let area = footprintOf(bounds) * 0.25;
  const [along, up, across] = [new Vector3(), new Vector3(), new Vector3()];
  for (const { shape, opacity, matrix } of solids) {
    if (shape !== "box" || opacity < 1) {
      continue;
    }
    matrix.extractBasis(along, up, across);
    const [wide, high, deep] = [along.length(), up.length(), across.length()];
    if (
      wide * deep > area &&
      high < Math.min(wide, deep) * 0.05 &&
      Math.abs(up.y) > high * 0.999
    ) {
      floor = matrix;
      area = wide * deep;
    }
  }
  if (!floor) {
    return { turn: null, within: bounds, isLarger: false };
  }
  floor.extractBasis(along, up, across);
  const quarter = Math.PI / 2;
  const angle = Math.atan2(-along.z, along.x);
  const turned = angle - Math.round(angle / quarter) * quarter;
  const turn =
    Math.abs(turned) > 1e-3 ? new Matrix4().makeRotationY(turned) : null;
  const isLarger = area > footprintOf(bounds) * 1.01;
  if (!turn && !isLarger) {
    return { turn, within: bounds, isLarger };
  }
  const back = turn ? turn.clone().invert() : new Matrix4();
  const place = new Matrix4();
  const boxOf = (matrix: Matrix4) =>
    unitBox.clone().applyMatrix4(place.multiplyMatrices(back, matrix));
  const ground = boxOf(floor);
  const within = ground.clone();
  const middle = new Vector3();
  const extent = ground.getSize(new Vector3());
  const span = Math.max(extent.x, extent.z);
  const size = new Vector3();
  const slack = extent.multiplyScalar(0.1);
  for (const { shape, opacity, matrix } of solids) {
    if (shape !== "box" || opacity < 1) {
      continue;
    }
    const box = boxOf(matrix);
    box.getCenter(middle);
    // What is on its way in or out does not make the hall larger.
    if (
      middle.x > ground.min.x - slack.x &&
      middle.x < ground.max.x + slack.x &&
      middle.z > ground.min.z - slack.z &&
      middle.z < ground.max.z + slack.z
    ) {
      // When the camera fits only a small part of the hall, use the
      // perimeter walls for its height. A passing crane can dwarf them.
      box.getSize(size);
      const thin = size.x < size.z ? "x" : "z";
      const edge = Math.min(
        Math.abs(middle[thin] - ground.min[thin]),
        Math.abs(middle[thin] - ground.max[thin]),
      );
      if (
        !isLarger ||
        (edge < slack[thin] &&
          size[thin] < size.y * 0.1 &&
          Math.max(size.x, size.z) > span * 0.3)
      ) {
        within.union(box);
      }
    }
  }
  if (!isLarger) {
    // A crane that drives by does not make the walls low.
    within.min.y = bounds.min.y;
    within.max.y = bounds.max.y;
  }
  return { turn, within, isLarger };
};

/** `isPale` tells whether a colour is light enough for the pane of a window. */
export const findHall = (
  solids: readonly SolidDraw[],
  bounds: Box3,
  isPale: (color: string) => boolean,
): Hall => {
  const { turn, within, isLarger } = siteOf(solids, bounds);
  const back = turn?.clone().invert();
  const place = new Matrix4();
  const whole = within.getSize(new Vector3());
  const surfaces = new Map<SolidDraw, Surface>();
  const tall: Slab[] = [];
  const upright: Slab[] = [];
  const ground = new Box3();
  for (const solid of solids) {
    if (solid.shape !== "box" || solid.opacity < 1) {
      continue;
    }
    const box = unitBox
      .clone()
      .applyMatrix4(
        back ? place.multiplyMatrices(back, solid.matrix) : solid.matrix,
      );
    const size = box.getSize(new Vector3());
    const thin = Math.min(size.x, size.z);
    const long = Math.max(size.x, size.z);
    if (
      size.y < thin * 0.05 &&
      size.x * size.z > whole.x * whole.z * 0.5 &&
      // Low for the scene, or for its own width where nothing tall stands.
      box.max.y < within.min.y + Math.max(whole.y * 0.1, thin * 0.05)
    ) {
      surfaces.set(solid, "floor");
      ground.union(box);
    } else if (
      size.y > whole.y * 0.6 &&
      thin < size.y * 0.1 &&
      long > size.y * 0.3
    ) {
      tall.push({ solid, box, size });
    } else if (size.y > whole.y * 0.1 && thin < Math.min(size.y, long) * 0.05) {
      upright.push({ solid, box, size });
    }
  }

  // A panel among machines is as tall as they are, and no wall: a wall stands
  // along a good part of a floor, at its edge.
  const extent = ground.getSize(new Vector3());
  const edges = tall.filter((slab) => {
    const thin = thinAxis(slab);
    const at = slab.box.getCenter(new Vector3())[thin];
    const inside = Math.min(at - ground.min[thin], ground.max[thin] - at);
    return (
      !ground.isEmpty() &&
      slab.size[longAxis(slab)] > Math.max(extent.x, extent.z) * 0.3 &&
      Math.abs(inside) < extent[thin] * 0.1
    );
  });
  // A window can be as tall as a wall is, and then lies on a larger one.
  const paleTall = tall.filter(
    ({ solid, size }) =>
      isPale(solid.color) &&
      Math.min(size.x, size.z) <
        Math.min(size.y, Math.max(size.x, size.z)) * 0.05,
  );
  const lowPanes = upright.filter(({ solid }) => isPale(solid.color));
  const tallPanes =
    edges.length * paleTall.length > maxWallPanePairs
      ? []
      : paleTall.filter((pane) =>
          edges.some(
            (wall) => faceOf(pane) < faceOf(wall) * 0.8 && liesOn(pane, wall),
          ),
        );
  const walls = edges.filter((slab) => !tallPanes.includes(slab));
  const panes = [...lowPanes, ...tallPanes];
  for (const { solid } of walls) {
    surfaces.set(solid, "wall");
  }
  const top = ground.isEmpty() ? null : ground.max.y;
  const withoutWindows = {
    ...noHall,
    surfaces: new Map(surfaces),
    ground: top,
  };
  if (walls.length * panes.length > maxWallPanePairs) {
    return withoutWindows;
  }
  const openWalls: Matrix4[] = [];
  /** The glass on each side of the floor, and the wall there with most of it. */
  const sides = new Map<
    string,
    { glass: number; panes: Slab[]; wall: Slab; most: number }
  >();
  for (const wall of walls) {
    const found = panes.filter((pane) => liesOn(pane, wall));
    const glass = found.reduce((sum, pane) => sum + faceOf(pane), 0);
    // Less than this is a sign on the wall, or on a fence that passes for one.
    const own = glass > faceOf(wall) * 0.05 ? found : [];
    for (const { solid } of own) {
      surfaces.set(solid, "window");
    }
    const pieces = cutOpen(wall, own);
    if (!pieces) {
      return withoutWindows;
    }
    openWalls.push(...pieces.map(matrixOf));
    if (own.length) {
      const thin = thinAxis(wall);
      const isFar =
        wall.box.min[thin] + wall.box.max[thin] >
        ground.min[thin] + ground.max[thin];
      const key = `${thin}:${isFar}`;
      const side = sides.get(key) ?? { glass: 0, panes: [], wall, most: glass };
      sides.set(key, {
        glass: side.glass + glass,
        panes: [...side.panes, ...own],
        ...(glass > side.most
          ? { wall, most: glass }
          : { wall: side.wall, most: side.most }),
      });
    }
  }
  const [sunny] = [...sides.values()].sort(
    (one, other) => other.glass - one.glass,
  );
  if (!sunny) {
    return withoutWindows;
  }
  const sun = sunThrough(sunny.wall, sunny.panes, within);
  if (turn) {
    sun.applyMatrix4(turn);
    for (const matrix of openWalls) {
      matrix.premultiply(turn);
    }
    within.applyMatrix4(turn);
  }
  // The light reaches what the view fits as well, wherever that stands.
  return {
    surfaces,
    openWalls,
    sun,
    bounds: isLarger ? within.union(bounds) : null,
    ground: top,
  };
};
