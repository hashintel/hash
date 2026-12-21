import { Box3, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import { homeOrbit } from "./orbit";
import { sceneCamera } from "./scene-camera";

import type { VisualizerSceneOptions } from "@hashintel/petrinaut-core";
import type { Camera } from "three";

const options: VisualizerSceneOptions = {
  navigation: "none",
  projection: "perspective",
};

/** A long, flat scene, like a production line on a floor. */
const bounds = new Box3(new Vector3(-6, 0, -1.5), new Vector3(6, 2, 1.5));

const corners = [-6, 6].flatMap((x) =>
  [0, 2].flatMap((y) => [-1.5, 1.5].map((z) => new Vector3(x, y, z))),
);

const rounded = (vector: Vector3): number[] =>
  vector.toArray().map((value) => Math.round(value * 1e6) / 1e6);

/** The largest distance from the middle of the picture any corner is drawn at, where 1 is its edge. */
const extent = (camera: Camera): number =>
  Math.max(
    ...corners.flatMap((corner) => {
      const { x, y } = corner.clone().project(camera);
      return [Math.abs(x), Math.abs(y)];
    }),
  );

describe("sceneCamera", () => {
  it.each([
    ["a wide picture", 3],
    ["a tall picture", 0.5],
  ])("stands back far enough to see everything in %s", (_, aspect) => {
    for (const projection of ["perspective", "orthographic"] as const) {
      const camera = sceneCamera({
        options: { ...options, projection },
        bounds,
        orbit: homeOrbit,
        aspect,
      });

      expect(extent(camera)).toBeLessThanOrEqual(1);
      // And no further: the scene takes most of one side of the picture.
      expect(extent(camera)).toBeGreaterThan(0.6);
    }
  });

  it.each([
    ["a wide picture", 3],
    ["a tall picture", 0.5],
  ])("fills %s in a parallel view, however deep the scene is", (_, aspect) => {
    const camera = sceneCamera({
      options: { ...options, projection: "orthographic" },
      bounds,
      orbit: homeOrbit,
      aspect,
    });

    // Depth moves nothing in a parallel view, so the viewer does not stand
    // back for the near corners: the scene reaches the margin of one side.
    expect(extent(camera)).toBeLessThanOrEqual(1);
    expect(extent(camera)).toBeGreaterThan(0.9);
  });

  it("stands where the code says and looks where it says", () => {
    const camera = sceneCamera({
      options: { ...options, camera: [0, 0, 10], target: [0, 1, 0] },
      bounds,
      orbit: homeOrbit,
      aspect: 2,
    });

    expect(rounded(camera.position)).toEqual([0, 0, 10]);
    const { x, y } = new Vector3(0, 1, 0).project(camera);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(0);
  });

  it("orbits about the target at the same distance, and zooms towards it", () => {
    const declared = {
      ...options,
      camera: [0, 0, 10],
      target: [0, 0, 0],
    } as const;
    const turned = sceneCamera({
      options: declared,
      bounds,
      orbit: { yaw: Math.PI / 2, pitch: 0, zoom: 1 },
      aspect: 2,
    });
    const closer = sceneCamera({
      options: declared,
      bounds,
      orbit: { yaw: 0, pitch: 0, zoom: 2 },
      aspect: 2,
    });

    expect(turned.position.length()).toBeCloseTo(10);
    expect(turned.position.x).toBeCloseTo(-10);
    expect(rounded(closer.position)).toEqual([0, 0, 5]);
  });

  it("stands back for the box it is given to fit, whatever else is drawn", () => {
    // Something on its way in, far to the left of the line.
    const withTraveller = bounds.clone().expandByPoint(new Vector3(-30, 0, 0));
    for (const projection of ["perspective", "orthographic"] as const) {
      const still = sceneCamera({
        options: { ...options, projection },
        bounds,
        orbit: homeOrbit,
        aspect: 2,
      });
      const followed = sceneCamera({
        options: { ...options, projection },
        bounds: withTraveller,
        fit: bounds,
        orbit: homeOrbit,
        aspect: 2,
      });

      // The line takes as much of the picture as with nothing else drawn.
      expect(extent(followed)).toBeCloseTo(extent(still));
      // What is outside the box is not cut off by how far the viewer sees.
      const { z } = new Vector3(-30, 0, 0).project(followed);
      expect(z).toBeGreaterThan(-1);
      expect(z).toBeLessThan(1);
    }
  });

  it("fits what is drawn when the box to fit is empty", () => {
    const fitted = sceneCamera({
      options,
      bounds,
      fit: new Box3(),
      orbit: homeOrbit,
      aspect: 2,
    });
    const plain = sceneCamera({ options, bounds, orbit: homeOrbit, aspect: 2 });

    expect(rounded(fitted.position)).toEqual(rounded(plain.position));
  });

  it("looks at the origin when nothing is drawn", () => {
    const camera = sceneCamera({
      options,
      bounds: new Box3(),
      orbit: homeOrbit,
      aspect: 1,
    });

    const { x, y } = new Vector3().project(camera);
    expect(x).toBeCloseTo(0);
    expect(y).toBeCloseTo(0);
  });
});
