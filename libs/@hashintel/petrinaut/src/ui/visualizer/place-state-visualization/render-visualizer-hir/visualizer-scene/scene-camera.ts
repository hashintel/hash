/**
 * The viewer of a scene: where the code puts it, or far enough back to see
 * everything drawn, then turned by however far the person has orbited.
 */
import {
  Box3,
  OrthographicCamera,
  PerspectiveCamera,
  Sphere,
  Spherical,
  Vector3,
} from "three";

import type { Orbit } from "./orbit";
import type { VisualizerSceneOptions } from "@hashintel/petrinaut-core";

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

const cornersOf = ({ min, max }: Box3): Vector3[] =>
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
}): PerspectiveCamera | OrthographicCamera => {
  const drawn = bounds.isEmpty() ? unitBox : bounds;
  const box = fit === undefined || fit.isEmpty() ? drawn : fit;
  const sphere = box.getBoundingSphere(new Sphere());
  const radius = Math.max(sphere.radius, 1e-3);
  const target = options.target
    ? new Vector3(...options.target)
    : sphere.center.clone();

  const home = options.camera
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
  if (home.lengthSq() === 0) {
    home.copy(homeDirection).multiplyScalar(radius * 3);
  }

  const turned = new Spherical().setFromVector3(home);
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
    return camera;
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
  return camera;
};
