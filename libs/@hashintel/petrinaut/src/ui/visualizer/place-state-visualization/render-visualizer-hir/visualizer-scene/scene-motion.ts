/**
 * Moves the shapes of a scene from where one frame put them to where the
 * next one does.
 *
 * A run says that a token is in another place. It says nothing of the way
 * there or of how long the way takes, so a scene drawn frame by frame shows
 * the shape in one spot and then in another. This module fills that in: a
 * shape whose frame moved it starts where it was drawn and closes the
 * distance over a fixed stretch of simulated time.
 *
 * It keeps no clock and draws nothing. A frame goes in with the time it
 * arrived at and the reason it is shown; the scene to draw at any later time
 * comes out. What it keeps between two frames is the last frame and, for
 * each shape under way, how far from its place it started and when. The
 * place a shape is drawn at is computed from those at the time asked for, so
 * it depends on no frame painted before, and a frame that was never painted
 * changes nothing.
 *
 * A shape is the same shape in two frames when its `key` is the same among
 * its siblings, as in React, and every group around it is the same group.
 * A shape with no key is drawn where its frame puts it.
 */
import type {
  SceneNode,
  SceneVector,
  VisualizerScene,
} from "@hashintel/petrinaut-core";

/**
 * Why a frame is shown.
 *
 * - `event`: play reached a firing. A shape that the frame puts elsewhere
 *   than the frame before moves there.
 * - `flow`: play went on with no firing, or the scene was drawn again. The
 *   frame is drawn as it is: what changed since the last one changed
 *   continuously and is already where it should be. A movement under way
 *   goes on.
 * - `seek`: the view was put at this frame. It is drawn as it is and every
 *   movement ends.
 */
export type FrameCause = "event" | "flow" | "seek";

export type FrameArrival = {
  /** When the frame arrived, in milliseconds of a clock that only goes forward. */
  at: number;
  cause: FrameCause;
  /**
   * Simulated seconds played per second. A movement lasts the same simulated
   * time at every speed, so it is shorter on screen as the speed rises.
   */
  speed: number;
};

type Placement = {
  position: SceneVector;
  rotation: SceneVector;
  scale: SceneVector;
};

/**
 * A shape under way: how far from its place it was when it started, and the
 * time that distance takes to shrink to nothing. Kept as a distance and not
 * as two ends, so a place that goes on changing under the shape is followed.
 */
type Movement = {
  offset: Placement;
  startedAt: number;
  /** In milliseconds of the clock `startedAt` is read from. */
  duration: number;
};

export type SceneMotion = {
  /** The last frame: where every shape is going. */
  scene: VisualizerScene;
  /** The shapes under way, by identity. */
  movements: ReadonlyMap<string, Movement>;
};

/** Simulated seconds a movement lasts. */
export const defaultMovementDuration = 0.6;

const noMovements: ReadonlyMap<string, Movement> = new Map();
const still: SceneVector = [0, 0, 0];
const unscaled: SceneVector = [1, 1, 1];

const add = (
  [ax, ay, az]: SceneVector,
  [bx, by, bz]: SceneVector,
  factor: number,
): SceneVector => [ax + bx * factor, ay + by * factor, az + bz * factor];

const equal = (a: SceneVector, b: SceneVector): boolean =>
  a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** A label has a position and nothing else to place it by. */
const placementOf = (node: SceneNode): Placement =>
  node.kind === "label"
    ? { position: node.position, rotation: still, scale: unscaled }
    : { position: node.position, rotation: node.rotation, scale: node.scale };

const samePlacement = (a: Placement, b: Placement): boolean =>
  equal(a.position, b.position) &&
  equal(a.rotation, b.rotation) &&
  equal(a.scale, b.scale);

/** `placement` moved by `factor` of `offset`. Angles are added as numbers. */
const offsetBy = (
  placement: Placement,
  offset: Placement,
  factor: number,
): Placement => ({
  position: add(placement.position, offset.position, factor),
  rotation: add(placement.rotation, offset.rotation, factor),
  scale: add(placement.scale, offset.scale, factor),
});

/**
 * The part of a movement's distance still to close at `now`: 1 as it
 * starts, 0 once it is over. Most of the way is covered early, so a movement
 * that is cut short has shown where it was going.
 */
const remaining = (movement: Movement, now: number): number => {
  const progress = (now - movement.startedAt) / movement.duration;
  const left = 1 - Math.min(1, Math.max(0, progress));
  return left * left * left;
};

const underWay = (movement: Movement, now: number): boolean =>
  now < movement.startedAt + movement.duration;

const separator = "\u0000";

/**
 * Calls `visit` for each node of `nodes` with its identity: the keys from
 * the root down to it. A node with no key stands in that path by its turn
 * among its siblings with none, so a group nobody keyed still tells its
 * children from another group's.
 */
const walk = <Result>(
  nodes: readonly SceneNode[],
  parent: string,
  visit: (node: SceneNode, identity: string) => Result,
): Result[] => {
  let unkeyed = 0;
  return nodes.map((node) => {
    let step = `=${node.key}`;
    if (node.key === undefined) {
      step = `#${unkeyed}`;
      unkeyed += 1;
    }
    return visit(node, `${parent}${separator}${step}`);
  });
};

/**
 * Every keyed shape of a scene by its identity. Two siblings that share a
 * key are neither of them the shape of another frame, so they are left out.
 */
const keyedShapes = (scene: VisualizerScene): Map<string, SceneNode> => {
  const shapes = new Map<string, SceneNode>();
  const shared = new Set<string>();
  const collect = (nodes: readonly SceneNode[], parent: string): void => {
    walk(nodes, parent, (node, identity) => {
      if (node.key !== undefined) {
        if (shapes.has(identity) || shared.has(identity)) {
          shapes.delete(identity);
          shared.add(identity);
        } else {
          shapes.set(identity, node);
        }
      }
      if (node.kind === "group") {
        collect(node.children, identity);
      }
    });
  };
  collect(scene.nodes, "");
  return shapes;
};

/** The movements of `motion` that `at` has not ended. */
const movementsUnderWay = (
  motion: SceneMotion,
  at: number,
): ReadonlyMap<string, Movement> => {
  if (motion.movements.size === 0) {
    return noMovements;
  }
  const movements = new Map<string, Movement>();
  for (const [identity, movement] of motion.movements) {
    if (underWay(movement, at)) {
      movements.set(identity, movement);
    }
  }
  return movements;
};

/**
 * Takes the next frame: `scene`, shown from `arrival.at` on.
 *
 * Where the frame is an `event`, each keyed shape it puts elsewhere than the
 * frame before starts a movement from where it is drawn at `arrival.at`. A
 * shape already under way is cut there and goes on to its new place. A shape
 * whose place the frame left alone keeps the movement it has. A shape the
 * frame before did not hold appears at its place, and one this frame does
 * not hold is gone.
 */
export const advanceSceneMotion = (
  motion: SceneMotion | null,
  scene: VisualizerScene,
  arrival: FrameArrival,
  duration: number = defaultMovementDuration,
): SceneMotion => {
  const lasts = (duration * 1000) / arrival.speed;
  if (
    motion === null ||
    arrival.cause === "seek" ||
    !(lasts > 0) ||
    !Number.isFinite(lasts)
  ) {
    return { scene, movements: noMovements };
  }
  if (arrival.cause === "flow" || scene === motion.scene) {
    return { scene, movements: movementsUnderWay(motion, arrival.at) };
  }

  const before = keyedShapes(motion.scene);
  const movements = new Map<string, Movement>();
  for (const [identity, node] of keyedShapes(scene)) {
    const previous = before.get(identity);
    if (previous?.kind !== node.kind) {
      continue;
    }
    const from = placementOf(previous);
    const to = placementOf(node);
    const under = motion.movements.get(identity);
    if (samePlacement(from, to)) {
      if (under && underWay(under, arrival.at)) {
        movements.set(identity, under);
      }
      continue;
    }
    const drawn = under
      ? offsetBy(from, under.offset, remaining(under, arrival.at))
      : from;
    movements.set(identity, {
      offset: offsetBy(drawn, to, -1),
      startedAt: arrival.at,
      duration: lasts,
    });
  }
  return { scene, movements };
};

/** Whether a shape of `motion` is drawn away from its place at `now`. */
export const isSceneMoving = (motion: SceneMotion, now: number): boolean => {
  for (const movement of motion.movements.values()) {
    if (underWay(movement, now)) {
      return true;
    }
  }
  return false;
};

/** The scene to draw at `now`: the last frame, with each shape under way on its way. */
export const sceneInMotion = (
  motion: SceneMotion,
  now: number,
): VisualizerScene => {
  if (!isSceneMoving(motion, now)) {
    return motion.scene;
  }
  const place = (nodes: readonly SceneNode[], parent: string): SceneNode[] =>
    walk(nodes, parent, (node, identity): SceneNode => {
      const movement = motion.movements.get(identity);
      const left = movement ? remaining(movement, now) : 0;
      const { position, rotation, scale } =
        movement && left > 0
          ? offsetBy(placementOf(node), movement.offset, left)
          : placementOf(node);
      if (node.kind === "label") {
        return { ...node, position };
      }
      return node.kind === "group"
        ? {
            ...node,
            position,
            rotation,
            scale,
            children: place(node.children, identity),
          }
        : { ...node, position, rotation, scale };
    });
  return {
    options: motion.scene.options,
    nodes: place(motion.scene.nodes, ""),
  };
};
