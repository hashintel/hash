// @vitest-environment jsdom
import { type Box3, Color } from "three";
import { expect, it, vi } from "vitest";

import { homeOrbit } from "./orbit";
import { drawScene, isDarkScene, tooltipAt } from "./renderer";
import { originalLight } from "./scene-light";

import type { Orbit } from "./orbit";

// Where a tooltip is needs the camera and the meshes of a draw, and no WebGL.
vi.mock("three", async (importOriginal) => ({
  ...(await importOriginal<typeof import("three")>()),
  WebGLRenderer: class {
    domElement = document.createElement("canvas");
    shadowMap = {};
    setSize = () => {};
  },
}));
const { fit } = vi.hoisted(() => ({
  fit: vi.fn((_bounds: Box3, ..._rest: unknown[]) => ({})),
}));
vi.mock("./renderer/north-light", async () => {
  const { DirectionalLight, Scene } = await import("three");
  const scene = new Scene();
  const key = new DirectionalLight();
  key.castShadow = true;
  scene.add(key);
  return { northLight: () => ({ scene, key, fit }) };
});
const { render } = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock("./renderer/post-process", () => ({
  createPostProcess: () => ({ render }),
}));
const { take } = vi.hoisted(() => ({
  take: vi.fn<
    (renderer: unknown, scene: unknown, options: { of: string }) => void
  >(),
}));
vi.mock("./renderer/reflections", () => ({
  createReflections: () => ({
    add: () => {},
    remove: () => {},
    take,
    dispose: () => {},
  }),
}));
vi.mock("./color", () => ({
  colorOf: (css: string) => new Color(css),
  colorAlpha: () => 1,
}));

const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  vi.spyOn(canvas, "getContext").mockReturnValue({
    fillStyle: "",
    ...Object.fromEntries(
      [
        "drawImage",
        "beginPath",
        "arc",
        "fill",
        "moveTo",
        "lineTo",
        "stroke",
        "fillText",
      ].map((name) => [name, () => {}]),
    ),
  } as unknown as CanvasRenderingContext2D);
  return canvas;
};

it("draws the axes only while the view is not the one the code declares", () => {
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = 200;
  const fillText = vi.fn();
  const discs: unknown[] = [];
  const context = {
    fillStyle: "",
    ...Object.fromEntries(
      ["drawImage", "beginPath", "arc", "moveTo", "lineTo"].map((name) => [
        name,
        () => {},
      ]),
    ),
    fill: () => discs.push(context.fillStyle),
    stroke: () => {},
    fillText,
  };
  vi.spyOn(canvas, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  const lettersFor = (orbit: Orbit, backgroundColor?: string) => {
    fillText.mockClear();
    discs.length = 0;
    drawScene(canvas, {
      scene: {
        options: {
          navigation: "orbit",
          projection: "perspective",
          backgroundColor,
        },
        nodes: [],
      },
      models: new Map(),
      declared: new Map(),
      modelStates: new Map(),
      orbit,
      look: {
        sunlight: false,
        realisticMaterials: false,
        loadingScreen: false,
      },
      pixelRatio: 1,
    });
    return fillText.mock.calls.map(([letter]) => String(letter)).sort();
  };

  expect(lettersFor({ ...homeOrbit })).toEqual([]);
  const moved = { ...homeOrbit, pan: [1, 0, 0] as const };
  expect(lettersFor(moved)).toEqual(["X", "Y", "Z"]);

  // The disc behind them is light on a light scene, and dark on a dark one.
  const light = "rgba(255, 255, 255, 0.6)";
  expect(discs[0]).toBe(light);
  lettersFor(moved, "#05070d");
  expect(discs[0]).toBe("rgba(51, 60, 72, 0.6)");
  expect(isDarkScene(canvas)).toBe(true);
  lettersFor(moved, "#ffffff");
  expect(discs[0]).toBe(light);
  expect(isDarkScene(canvas)).toBe(false);
});

it("finds a tooltip, and the area it is for, from the top left corner of the canvas", () => {
  const canvas = canvasOf(400, 200);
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

it("lights the whole of a hall that is larger than what the view fits", () => {
  const box = (
    position: [number, number, number],
    size: [number, number, number],
    color: string,
  ) => ({
    kind: "box" as const,
    position,
    rotation: [0, 0, 0] as const,
    scale: [1, 1, 1] as const,
    size,
    color,
    opacity: 1,
  });
  const kiosk = box([9, 0.5, 0], [1, 1, 1], "#336699");
  const frame: Parameters<typeof drawScene>[1] = {
    scene: {
      options: { navigation: "none", projection: "perspective" },
      nodes: [
        kiosk,
        box([0, -0.1, 0], [40, 0.2, 40], "#c5caca"),
        box([0, 5, -20], [40, 10, 0.3], "#8f9597"),
        box([0, 5, -19.8], [36, 4, 0.1], "#e4ecef"),
      ],
    },
    fitTo: [kiosk],
    models: new Map(),
    modelStates: new Map(),
    declared: new Map(),
    orbit: homeOrbit,
    look: { sunlight: true, realisticMaterials: true, loadingScreen: false },
    pixelRatio: 1,
  };
  drawScene(canvasOf(400, 200), frame);
  expect(render.mock.lastCall?.[4]).toMatchObject({ x: 9, y: 0.5, z: 0 });
  const lit = fit.mock.lastCall?.[0];
  expect(lit?.min.toArray()).toEqual([-20, -0.2, -20.15]);
  expect(lit?.max.toArray()).toEqual([20, 10, 20]);

  // The shading is sized for what the viewer has moved to.
  drawScene(canvasOf(400, 200), {
    ...frame,
    orbit: { ...homeOrbit, pan: [-4, 0, 2] },
  });
  expect(render.mock.lastCall?.[4]).toMatchObject({ x: 5, y: 0.5, z: 2 });
});

it("takes the reflections again for other layers or models, and not for a turn of the view", () => {
  const canvas = canvasOf(400, 200);
  const declared = new Map([
    ["Tank", "/tank.glb"],
    ["Press", "/press.glb"],
  ]);
  const reflected = ({
    model = "Tank",
    hidden = new Set<string>(),
    orbit = homeOrbit,
    light = originalLight,
    settledLight = originalLight,
  }) => {
    const nodes = [
      {
        kind: "model" as const,
        name: model,
        size: null,
        position: [0, 0, 0] as const,
        rotation: [0, 0, 0] as const,
        scale: [1, 1, 1] as const,
      },
    ];
    drawScene(canvas, {
      scene: {
        options: { navigation: "none", projection: "perspective" },
        nodes,
      },
      fitTo: nodes,
      hidden,
      models: declared,
      declared,
      modelStates: new Map(),
      orbit,
      look: {
        sunlight: false,
        realisticMaterials: true,
        loadingScreen: false,
      },
      light,
      settledLight,
      pixelRatio: 1,
    });
    return take.mock.lastCall?.[2].of;
  };
  const first = reflected({});
  expect(reflected({ orbit: { ...homeOrbit, yaw: 1 } })).toBe(first);
  expect(reflected({ hidden: new Set(["roof"]) })).not.toBe(first);
  expect(reflected({ model: "Press" })).not.toBe(first);
  // Light on its way, and haze, which is in the air, leave the reflection.
  const turned = { ...originalLight, preset: null, turn: 20 };
  const hazy = { ...originalLight, preset: null, haze: 0.5 };
  expect(reflected({ light: hazy, settledLight: hazy })).toBe(first);
  // A model arriving during a drag must not cache the moving light as the original.
  expect(
    reflected({ model: "Press", light: turned, settledLight: originalLight }),
  ).toBe(first);
  expect(fit.mock.lastCall?.[4]).toBe(turned);
  const press = reflected({ model: "Press" });
  expect(press).not.toBe(first);
  expect(
    reflected({ model: "Press", light: turned, settledLight: turned }),
  ).not.toBe(press);
});

it("draws the air of a hall only with realistic materials, and lights it only with sunlight through windows", () => {
  const canvas = canvasOf(400, 200);
  const box = (
    position: [number, number, number],
    size: [number, number, number],
    color: string,
  ) => ({
    kind: "box" as const,
    position,
    rotation: [0, 0, 0] as const,
    scale: [1, 1, 1] as const,
    size,
    color,
    opacity: 1,
  });
  const nodes = [
    box([0, -0.05, 0], [20, 0.1, 20], "#9a9a9a"),
    box([0, 3, -10], [20, 6, 0.2], "#6f7275"),
    box([0, 3, -9.88], [8, 3, 0.05], "#eef4f7"),
    box([0, 1, 0], [2, 2, 2], "#336699"),
  ];
  const air = (
    amount: number | undefined,
    sunlight: boolean,
    realisticMaterials: boolean,
    viewer = canvas,
  ) => {
    drawScene(viewer, {
      ...(amount === undefined
        ? {}
        : { light: { ...originalLight, haze: amount } }),
      scene: {
        options: { navigation: "none", projection: "perspective" },
        nodes,
      },
      models: new Map(),
      declared: new Map(),
      modelStates: new Map(),
      orbit: homeOrbit,
      look: { sunlight, realisticMaterials, loadingScreen: false },
      pixelRatio: 1,
    });
    return render.mock.lastCall?.[5] as {
      amount: number;
      sun: unknown;
      walls: readonly unknown[];
    } | null;
  };
  expect(air(0, true, true)).toBeNull();
  expect(air(1, true, false)).toBeNull();
  expect(fit.mock.lastCall?.[4]).toBeUndefined();
  expect(air(Number.NaN, true, true)).toBeNull();
  expect(air(0.4, false, true)).toMatchObject({ amount: 0.4, sun: null });
  const lit = air(0.4, true, true);
  expect(lit?.sun).toBeTruthy();
  expect(lit?.walls.length).toBeGreaterThan(0);
  expect(air(undefined, true, true, canvasOf(400, 200))).toBeNull();
  // Without its window the wall lets no sunlight in.
  nodes.splice(2, 1);
  expect(air(0.4, true, true)).toMatchObject({ amount: 0.4, sun: null });
  expect(air(Number.POSITIVE_INFINITY, true, true)?.amount).toBe(1);
  expect(air(-1, true, true)).toBeNull();
});
