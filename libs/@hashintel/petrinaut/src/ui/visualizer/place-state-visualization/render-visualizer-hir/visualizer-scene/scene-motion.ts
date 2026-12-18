/**
 * Moves the shapes of a scene from where one frame put them to where the
 * next one does.
 *
 * A run says that a token is in another place, and nothing of the way there.
 * A keyed shape that a firing moved starts where it was drawn and closes the
 * distance over a fixed stretch of simulated time.
 *
 * The module keeps no clock and draws nothing. A frame goes in with the time
 * it arrived at and the reason it is shown; the scene to draw at any later
 * time comes out. Where a shape is drawn is computed for the time asked for,
 * so it depends on no frame painted before.
 *
 * A shape is the same shape in two frames when its `key` is the same among
 * its siblings, as in React, and every group around it is the same group.
 */
import type {
  SceneNode,
  SceneVector,
  VisualizerScene,
} from "@hashintel/petrinaut-core";

/**
 * Why a frame is shown.
 *
 * - `event`: play reached a firing. A shape the frame put elsewhere moves there.
 * - `flow`: play went on with no firing. The frame is drawn as it is, and a
 *   movement under way goes on.
 * - `seek`: the view was put at this frame. It is drawn as it is, and every
 *   movement ends.
 */
export type FrameCause = "event" | "flow" | "seek";

export type FrameArrival = {
  /** When the frame arrived, in milliseconds of a clock that only goes forward. */
  at: number;
  cause: FrameCause;
  /** Simulated seconds played per second. A movement is shorter on screen as it rises. */
  speed: number;
};

type Placement = {
  position: SceneVector;
  rotation: SceneVector;
  scale: SceneVector;
};

/**
 * A shape under way: how far from its place it started, and when. A distance
 * and not two ends, so a place that goes on changing under the shape is followed.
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
const movementDuration = 0.6;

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
    ? { position: node.position, rotation: [0, 0, 0], scale: [1, 1, 1] }
    : node;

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
const remaining = (movement: Movement, now: number): number =>
  Math.max(0, 1 - (now - movement.startedAt) / movement.duration) ** 3;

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
    return visit(node, `${parent}\u0000${step}`);
  });
};

/**
 * Every keyed shape of a scene by its identity. Siblings that share a key
 * are none of them the shape of another frame: their identity holds `null`.
 */
const keyedShapes = (scene: VisualizerScene): Map<string, SceneNode | null> => {
  const shapes = new Map<string, SceneNode | null>();
  const collect = (nodes: readonly SceneNode[], parent: string): void => {
    walk(nodes, parent, (node, identity) => {
      if (node.key !== undefined) {
        shapes.set(identity, shapes.has(identity) ? null : node);
      }
      if (node.kind === "group") {
        collect(node.children, identity);
      }
    });
  };
  collect(scene.nodes, "");
  return shapes;
};

/**
 * Takes the next frame: `scene`, shown from `arrival.at` on.
 *
 * Where the frame is an `event`, each keyed shape it puts elsewhere than the
 * frame before starts a movement from where it is drawn at `arrival.at`: a
 * shape already under way is cut there and goes on to its new place. A shape
 * the frame before did not hold appears at its place.
 */
export const advanceSceneMotion = (
  motion: SceneMotion | null,
  scene: VisualizerScene,
  arrival: FrameArrival,
): SceneMotion => {
  const duration = (movementDuration * 1000) / arrival.speed;
  // At the highest speed a movement lasts no time.
  if (motion === null || arrival.cause === "seek" || !(duration > 0)) {
    return { scene, movements: new Map() };
  }
  if (arrival.cause === "flow") {
    return { scene, movements: motion.movements };
  }

  const before = keyedShapes(motion.scene);
  const movements = new Map<string, Movement>();
  for (const [identity, node] of keyedShapes(scene)) {
    const previous = before.get(identity);
    if (!node || !previous) {
      continue;
    }
    const from = placementOf(previous);
    const to = placementOf(node);
    const under = motion.movements.get(identity);
    if (!samePlacement(from, to)) {
      const drawn = under
        ? offsetBy(from, under.offset, remaining(under, arrival.at))
        : from;
      movements.set(identity, {
        offset: offsetBy(drawn, to, -1),
        startedAt: arrival.at,
        duration,
      });
    } else if (under && remaining(under, arrival.at) > 0) {
      movements.set(identity, under);
    }
  }
  return { scene, movements };
};

const isMoving = (motion: SceneMotion, now: number): boolean => {
  for (const movement of motion.movements.values()) {
    if (remaining(movement, now) > 0) {
      return true;
    }
  }
  return false;
};

/** `node` on its way: as far from its place as `movement` has it at `now`. */
const underWay = (
  node: SceneNode,
  movement: Movement,
  now: number,
): SceneNode => {
  const { position, rotation, scale } = offsetBy(
    placementOf(node),
    movement.offset,
    remaining(movement, now),
  );
  return node.kind === "label"
    ? { ...node, position }
    : { ...node, position, rotation, scale };
};

/**
 * The scene to draw at `now`: the last frame, with each shape under way on
 * its way. With none under way it is the frame itself, `motion.scene`, which
 * is how a caller tells that the scene is at rest.
 */
export const sceneInMotion = (
  motion: SceneMotion,
  now: number,
): VisualizerScene => {
  if (!isMoving(motion, now)) {
    return motion.scene;
  }
  const place = (nodes: readonly SceneNode[], parent: string): SceneNode[] =>
    walk(nodes, parent, (node, identity): SceneNode => {
      const movement = motion.movements.get(identity);
      const placed = movement ? underWay(node, movement, now) : node;
      return placed.kind === "group"
        ? { ...placed, children: place(placed.children, identity) }
        : placed;
    });
  return {
    options: motion.scene.options,
    nodes: place(motion.scene.nodes, ""),
  };
};
