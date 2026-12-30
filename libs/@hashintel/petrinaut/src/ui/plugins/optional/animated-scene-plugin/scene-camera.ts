/**
 * The viewer of a scene: where the code puts it, or far enough back to see
 * everything drawn, then moved by however far the person has orbited.
 */
import {
  Box3,
  OrthographicCamera,
  PerspectiveCamera,
  Sphere,
  Spherical,
  Vector3,
} from "three";

import type { Orbit, ViewOffset } from "./orbit";
import type { VisualizerSceneOptions } from "./scene";
import type { Camera } from "three";

/** The vertical field of view, in degrees: narrow, so a small scene keeps its shape. */
const fieldOfView = 35;
/** The direction the viewer stands in when the code names none: above, to the front right. */
const homeDirection = new Vector3(0.5, 0.5, 0.8).normalize();
/** The room left around a scene fitted to the picture. */
const margin = 1.06;
/** How close to straight up or down the viewer can turn. */
const poleMargin = 0.02;

const halfTangent = Math.tan((fieldOfView * Math.PI) / 360);
const vertical = new Vector3(0, 1, 0);
const unitBox = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));

export const cornersOf = ({ min, max }: Box3): Vector3[] =>
  [min.x, max.x].flatMap((x) =>
    [min.y, max.y].flatMap((y) =>
      [min.z, max.z].map((z) => new Vector3(x, y, z)),
    ),
  );

/**
 * How far from `target` a viewer standing in `direction` must be for every
 * corner of `box` to be inside the picture. With perspective a corner nearer
 * the viewer is drawn further from the middle, so the viewer stands back for
 * it; a parallel view draws it at the same place however near it is.
 */
const fittingDistance = (
  box: Box3,
  target: Vector3,
  direction: Vector3,
  aspect: number,
  projection: VisualizerSceneOptions["projection"],
): number => {
  const right = new Vector3().crossVectors(vertical, direction).normalize();
  const upward = new Vector3().crossVectors(direction, right);
  let distance = 0;
  for (const corner of cornersOf(box)) {
    corner.sub(target);
    const towards = projection === "orthographic" ? 0 : corner.dot(direction);
    distance = Math.max(
      distance,
      towards + Math.abs(corner.dot(right)) / (halfTangent * aspect),
      towards + Math.abs(corner.dot(upward)) / halfTangent,
    );
  }
  return distance * margin;
};

/** A viewer, and the point it looks at. */
export type SceneView = {
  camera: PerspectiveCamera | OrthographicCamera;
  target: Vector3;
  /** The point it looks at in the view the code declares. */
  home: Vector3;
  /** The ball around everything drawn. */
  everything: Sphere;
};

/**
 * `next` with the point the viewer looks at held inside the ball around
 * everything drawn, so that no drag loses the scene. A viewer already further
 * out, because the code looks there or the scene shrank, is not pulled in: it
 * moves no further out than in `from`.
 */
export const keepInReach = (
  { home, everything }: SceneView,
  from: Orbit,
  next: Orbit,
): Orbit => {
  const { center, radius } = everything;
  const fromCenter = ({ pan }: Orbit) =>
    home
      .clone()
      .add(new Vector3(...pan))
      .sub(center);
  const reach = Math.max(
    radius,
    home.distanceTo(center),
    fromCenter(from).length(),
  );
  const moved = fromCenter(next);
  return moved.length() <= reach
    ? next
    : { ...next, pan: moved.setLength(reach).add(center).sub(home).toArray() };
};

/**
 * From the middle of the picture to the point `x` by `y` of it, counted from
 * the top left corner in fractions of its size. Both are as deep in the scene
 * as what the viewer looks at. `zoom` is the one `view` was made with.
 */
export const offsetInView = (
  { camera, target }: SceneView,
  zoom: number,
  x: number,
  y: number,
): ViewOffset => {
  const depth = target.clone().project(camera).z;
  return new Vector3(x * 2 - 1, 1 - y * 2, depth)
    .unproject(camera)
    .sub(target)
    .multiplyScalar(zoom)
    .toArray();
};

/**
 * The scene's axes as `camera` sees them, the furthest first. Each has a
 * length of 1, and is as long in the picture as it lies across the view.
 */
export const axesInView = (camera: Camera) =>
  (
    [
      ["X", new Vector3(1, 0, 0)],
      ["Y", new Vector3(0, 1, 0)],
      ["Z", new Vector3(0, 0, 1)],
    ] as const
  )
    .map(([name, axis]) => {
      const { x, y, z } = axis.transformDirection(camera.matrixWorldInverse);
      return { name, x, y, depth: z };
    })
    .sort((one, other) => one.depth - other.depth)
    .map(({ name, x, y }) => ({ name, x, y }));

export const sceneCamera = ({
  options,
  bounds,
  fit,
  orbit,
  aspect,
}: {
  options: VisualizerSceneOptions;
  /** The box around everything drawn. Empty when nothing is. */
  bounds: Box3;
  /**
   * The box a viewer the code does not place stands back for, when it is
   * not `bounds`: a scene whose elements move is seen from one place when
   * that is the box around the ones that stay.
   */
  fit?: Box3;
  orbit: Orbit;
  aspect: number;
}): SceneView => {
  const drawn = bounds.isEmpty() ? unitBox : bounds;
  const box = fit === undefined || fit.isEmpty() ? drawn : fit;
  const sphere = box.getBoundingSphere(new Sphere());
  const radius = Math.max(sphere.radius, 1e-3);
  const target = options.target
    ? new Vector3(...options.target)
    : sphere.center.clone();

  const stand = options.camera
    ? new Vector3(...options.camera).sub(target)
    : homeDirection
        .clone()
        .multiplyScalar(
          fittingDistance(
            box,
            target,
            homeDirection,
            aspect,
            options.projection,
          ),
        );
  if (stand.lengthSq() === 0) {
    stand.copy(homeDirection).multiplyScalar(radius * 3);
  }

  // The person turns about what they moved to.
  const home = target.clone();
  target.add(new Vector3(...orbit.pan));
  const turned = new Spherical().setFromVector3(stand);
  turned.theta -= orbit.yaw;
  turned.phi = Math.min(
    Math.PI - poleMargin,
    Math.max(poleMargin, turned.phi - orbit.pitch),
  );
  const distance = turned.radius;
  // No further from the target than this is anything drawn.
  const everything = drawn.clone().union(box).getBoundingSphere(new Sphere());
  const reach = target.distanceTo(everything.center) + everything.radius;

  if (options.projection === "orthographic") {
    // The same framing as the perspective view has at the target, and the
    // viewer far enough back that nothing drawn is behind it.
    const halfHeight = (distance * halfTangent) / orbit.zoom;
    const camera = new OrthographicCamera(
      -halfHeight * aspect,
      halfHeight * aspect,
      halfHeight,
      -halfHeight,
      0,
      (distance + reach) * 2,
    );
    turned.radius = distance + reach;
    camera.position.setFromSpherical(turned).add(target);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    return { camera, target, home, everything };
  }

  turned.radius = distance / orbit.zoom;
  const camera = new PerspectiveCamera(
    fieldOfView,
    aspect,
    Math.max(turned.radius / 200, 1e-4),
    turned.radius + reach,
  );
  camera.position.setFromSpherical(turned).add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  return { camera, target, home, everything };
};
