import { Box3, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import { homeOrbit, panOrbit, zoomOrbit } from "./orbit";
import {
  axesInView,
  keepInReach,
  offsetInView,
  sceneCamera,
} from "./scene-camera";

import type { VisualizerSceneOptions } from "./scene";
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
    const { camera } = sceneCamera({
      options,
      bounds,
      orbit: homeOrbit,
      aspect,
    });

    expect(extent(camera)).toBeLessThanOrEqual(1);
    // And no further: the scene takes most of one side of the picture.
    expect(extent(camera)).toBeGreaterThan(0.6);
  });

  it.each([
    ["a wide picture", 3],
    ["a tall picture", 0.5],
  ])("fills %s in a parallel view, however deep the scene is", (_, aspect) => {
    const { camera } = sceneCamera({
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
    const { camera } = sceneCamera({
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
    const { camera: turned } = sceneCamera({
      options: declared,
      bounds,
      orbit: { ...homeOrbit, yaw: Math.PI / 2 },
      aspect: 2,
    });
    const { camera: closer } = sceneCamera({
      options: declared,
      bounds,
      orbit: { ...homeOrbit, zoom: 2 },
      aspect: 2,
    });

    expect(turned.position.length()).toBeCloseTo(10);
    expect(turned.position.x).toBeCloseTo(-10);
    expect(rounded(closer.position)).toEqual([0, 0, 5]);
  });

  it.each(["perspective", "orthographic"] as const)(
    "moves what is drawn with the pointer, and zooms towards it, in a %s view",
    (projection) => {
      const from = { ...homeOrbit, yaw: 0.7, pitch: 0.2, zoom: 3 };
      const viewOf = (orbit: typeof from) =>
        sceneCamera({
          options: { ...options, projection },
          bounds,
          orbit,
          aspect: 2,
        });
      const view = viewOf(from);
      const at = offsetInView(view, from.zoom, 0.8, 0.3);
      const held = view.target
        .clone()
        .add(new Vector3(...at).divideScalar(from.zoom));
      /** Where the held point is drawn, from the top left corner. */
      const place = (orbit: typeof from) => {
        const { x, y } = held.clone().project(viewOf(orbit).camera);
        return [(x + 1) / 2, (1 - y) / 2];
      };
      expect(place(from)[0]).toBeCloseTo(0.8);
      expect(place(from)[1]).toBeCloseTo(0.3);

      const to = offsetInView(view, from.zoom, 0.4, 0.6);
      const panned = panOrbit(from, at, to);
      expect(place(panned)[0]).toBeCloseTo(0.4);
      expect(place(panned)[1]).toBeCloseTo(0.6);

      const closer = zoomOrbit(from, 2, at);
      expect(closer.zoom).toBe(6);
      expect(place(closer)[0]).toBeCloseTo(0.8);
      expect(place(closer)[1]).toBeCloseTo(0.3);

      // Turning goes about the middle of the view that was moved to.
      const turned = viewOf({ ...panned, yaw: 2 });
      expect(rounded(turned.target)).toEqual(rounded(viewOf(panned).target));
      // At its closest, zooming in more does not move the view.
      const closest = { ...from, zoom: 20 };
      expect(zoomOrbit(closest, 2, at)).toEqual(closest);
    },
  );

  it("moves the view no further than the edge of the scene", () => {
    const viewFrom = (target?: [number, number, number]) =>
      sceneCamera({
        options: { ...options, target },
        bounds,
        orbit: homeOrbit,
        aspect: 2,
      });
    const near = { ...homeOrbit, pan: [5, 0, 0] as const };
    expect(keepInReach(viewFrom(), homeOrbit, near)).toBe(near);

    // A vertical drag can lose the whole line well inside its bounding sphere.
    const above = keepInReach(viewFrom(), homeOrbit, {
      ...homeOrbit,
      pan: [0, 6, 0],
    });
    expect(above.pan[1]).toBeCloseTo(1);

    const far = keepInReach(viewFrom(), homeOrbit, {
      ...homeOrbit,
      yaw: 1,
      pan: [100, 0, 0],
    });
    expect(far.yaw).toBe(1);
    expect(rounded(new Vector3(...far.pan))).toEqual([6, 0, 0]);

    // Code that looks past the scene keeps its view, and moves back in freely.
    const outside = viewFrom([20, 1, 0]);
    expect(keepInReach(outside, homeOrbit, homeOrbit)).toBe(homeOrbit);
    const back = { ...homeOrbit, pan: [-15, 0, 0] as const };
    expect(keepInReach(outside, homeOrbit, back)).toBe(back);

    expect(keepInReach(outside, back, homeOrbit).pan[0]).toBeCloseTo(-14);

    // A scene that shrank, as when a truck arrives, does not pull the view in.
    const left = { ...homeOrbit, pan: [-25, 0, 0] as const };
    const closer = { ...left, zoom: 2 };
    expect(keepInReach(viewFrom(), left, closer)).toBe(closer);
    const further = { ...left, pan: [-30, 0, 0] as const };
    expect(keepInReach(viewFrom(), left, further).pan[0]).toBeCloseTo(-25);
  });

  it("says which way the axes point in the picture, the furthest first", () => {
    const seen = (yaw: number) =>
      axesInView(
        sceneCamera({
          options: { ...options, camera: [0, 0, 10], target: [0, 0, 0] },
          bounds,
          orbit: { ...homeOrbit, yaw },
          aspect: 2,
        }).camera,
      ).map(({ name, x, y }) => [
        name,
        ...rounded(new Vector3(x, y, 0)).map((value) => value + 0),
      ]);

    expect(seen(0)).toEqual([
      ["X", 1, 0, 0],
      ["Y", 0, 1, 0],
      ["Z", 0, 0, 0],
    ]);
    // A drag to the right brings the left side of the scene to the front.
    expect(seen(Math.PI / 2)[0]).toEqual(["X", 0, 0, 0]);
    expect(seen(Math.PI / 2)).toContainEqual(["Z", 1, 0, 0]);
  });

  it("stands back for the box it is given to fit, whatever else is drawn", () => {
    // Something on its way in, far to the left of the line.
    const withTraveller = bounds.clone().expandByPoint(new Vector3(-30, 0, 0));
    for (const projection of ["perspective", "orthographic"] as const) {
      const { camera: still } = sceneCamera({
        options: { ...options, projection },
        bounds,
        orbit: homeOrbit,
        aspect: 2,
      });
      const { camera: followed } = sceneCamera({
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
    const { camera: fitted } = sceneCamera({
      options,
      bounds,
      fit: new Box3(),
      orbit: homeOrbit,
      aspect: 2,
    });
    const { camera: plain } = sceneCamera({
      options,
      bounds,
      orbit: homeOrbit,
      aspect: 2,
    });

    expect(rounded(fitted.position)).toEqual(rounded(plain.position));
  });

  it("looks at the origin when nothing is drawn", () => {
    const { camera } = sceneCamera({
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
