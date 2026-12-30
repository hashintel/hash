// @vitest-environment jsdom
import { Color } from "three";
import { expect, it, vi } from "vitest";

import { homeOrbit } from "./orbit";
import { drawScene, tooltipAt } from "./renderer";

// Where a tooltip is needs the camera and the meshes of a draw, and no WebGL.
vi.mock("three", async (importOriginal) => ({
  ...(await importOriginal<typeof import("three")>()),
  WebGLRenderer: class {
    domElement = document.createElement("canvas");
    shadowMap = {};
    setSize = () => {};
  },
}));
vi.mock("./renderer/north-light", async () => {
  const { Scene } = await import("three");
  return { northLight: () => ({ scene: new Scene(), fit: () => ({}) }) };
});
vi.mock("./renderer/post-process", () => ({
  createPostProcess: () => ({ render: () => {} }),
}));
vi.mock("./color", () => ({ colorOf: (css: string) => new Color(css) }));

it("finds a tooltip, and the area it is for, from the top left corner of the canvas", () => {
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = 200;
  vi.spyOn(canvas, "getContext").mockReturnValue({
    fillStyle: "",
    drawImage: () => {},
  } as unknown as CanvasRenderingContext2D);
  drawScene(canvas, {
    scene: {
      options: {
        navigation: "none",
        projection: "orthographic",
        camera: [0, 0, 10],
        target: [0, 0, 0],
      },
      nodes: [
        {
          kind: "box",
          position: [-3, 1, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          size: [2, 1, 1],
          color: "#336699",
          opacity: 1,
          tooltip: { text: "machine" },
        },
      ],
    },
    models: new Map(),
    declared: new Map(),
    modelStates: new Map(),
    orbit: homeOrbit,
    look: {
      sunlight: false,
      realisticMaterials: false,
      loadingScreen: false,
    },
    pixelRatio: 1,
  });

  // The view is 35 degrees high at the target, and twice as wide as high.
  const up = 10 * Math.tan((17.5 * Math.PI) / 180);
  const across = 2 * up;
  const found = tooltipAt(canvas, (1 - 3 / across) / 2, (1 - 1 / up) / 2);
  expect(found?.text).toBe("machine");
  expect(found?.around?.left).toBeCloseTo((1 - 4 / across) / 2);
  expect(found?.around?.right).toBeCloseTo((1 - 2 / across) / 2);
  expect(found?.around?.top).toBeCloseTo((1 - 1.5 / up) / 2);
  expect(found?.around?.bottom).toBeCloseTo((1 - 0.5 / up) / 2);
  expect(tooltipAt(canvas, (1 - 3 / across) / 2, (1 + 1 / up) / 2)).toBeNull();
});
