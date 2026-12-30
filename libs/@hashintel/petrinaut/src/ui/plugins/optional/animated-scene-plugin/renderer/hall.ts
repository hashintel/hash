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
};

export const noHall: Hall = { surfaces: new Map(), openWalls: [], sun: null };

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

/** `isPale` tells whether a colour is light enough for the pane of a window. */
export const findHall = (
  solids: readonly SolidDraw[],
  bounds: Box3,
  isPale: (color: string) => boolean,
): Hall => {
  const whole = bounds.getSize(new Vector3());
  const surfaces = new Map<SolidDraw, Surface>();
  const tall: Slab[] = [];
  const upright: Slab[] = [];
  const ground = new Box3();
  for (const solid of solids) {
    if (solid.shape !== "box" || solid.opacity < 1) {
      continue;
    }
    const box = unitBox.clone().applyMatrix4(solid.matrix);
    const size = box.getSize(new Vector3());
    const thin = Math.min(size.x, size.z);
    const long = Math.max(size.x, size.z);
    if (
      size.y < thin * 0.05 &&
      size.x * size.z > whole.x * whole.z * 0.5 &&
      // Low for the scene, or for its own width where nothing tall stands.
      box.max.y < bounds.min.y + Math.max(whole.y * 0.1, thin * 0.05)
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
  const walls = tall.filter((slab) => {
    const thin = thinAxis(slab);
    const at = slab.box.getCenter(new Vector3())[thin];
    const inside = Math.min(at - ground.min[thin], ground.max[thin] - at);
    return (
      !ground.isEmpty() &&
      slab.size[longAxis(slab)] > Math.max(extent.x, extent.z) * 0.3 &&
      inside < extent[thin] * 0.1
    );
  });
  const panes = upright.filter(({ solid }) => isPale(solid.color));
  for (const { solid } of walls) {
    surfaces.set(solid, "wall");
  }
  const withoutWindows = { ...noHall, surfaces: new Map(surfaces) };
  if (walls.length * panes.length > maxWallPanePairs) {
    return withoutWindows;
  }
  const openWalls: Matrix4[] = [];
  let sun: Vector3 | null = null;
  let mostGlass = 0;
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
    if (own.length && glass > mostGlass) {
      mostGlass = glass;
      sun = sunThrough(wall, own, bounds);
    }
  }
  return sun ? { surfaces, openWalls, sun } : withoutWindows;
};
