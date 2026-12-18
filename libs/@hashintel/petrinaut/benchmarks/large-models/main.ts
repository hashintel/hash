/**
 * Large-model harness for the 3D viewer. It loads the models of one scene
 * through the viewer's own model store, draws them through the viewer's own
 * renderer, and reports file size, triangles, load time and draw time.
 *
 * `vite.config.ts` builds and serves it, `run.mjs` opens it once per model in
 * a fresh Chrome, and `prepare/` holds the scripts that made the models.
 *
 * The run is set in the query string:
 *
 * - `model`: the URL of one `.glb`, drawn `copies` (1) times in a square,
 *   each fitted to a length of 4.
 * - `scene`: instead, the URL of a JSON file with `models` (name to URL) and
 *   `nodes` (the nodes of a `VisualizerScene`).
 * - `limits`: `prototype` (the default) measures the viewer as it ships.
 *   `lifted` removes its 16 MiB limit and gives its loader the Draco,
 *   Meshopt and Basis Universal decoders, to measure what it refuses.
 * - `width` (800) and `height` (500): the picture, at a pixel ratio of 2 as
 *   in the measurements of the pull request that added the viewer.
 * - `camera` and `target`, each `x,y,z`: a fixed view, to compare pictures.
 *   Without them the viewer fits its camera to what is drawn.
 * - `draws` (30): how many draws are timed, after the first.
 */
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { measure } from "./measure";

import type { Report, SceneDescription, Settings } from "./measure";
import type { SceneNode, SceneVector } from "@hashintel/petrinaut-core";
import type { WebGLRenderer } from "three";
import type { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

declare global {
  var __largeModelsReport: Report | { error: string } | undefined;
}

const query = new URLSearchParams(location.search);
const numberOf = (name: string, fallback: number): number =>
  Number(query.get(name) ?? fallback);

const settings: Settings = {
  limits: query.get("limits") === "lifted" ? "lifted" : "prototype",
  size: { width: numberOf("width", 800), height: numberOf("height", 500) },
  pixelRatio: 2,
  draws: numberOf("draws", 30),
};

const vectorOf = (name: string): SceneVector | undefined => {
  const [x, y, z] = (query.get(name) ?? "").split(",").map(Number);
  return x === undefined || y === undefined || z === undefined
    ? undefined
    : [x, y, z];
};

const copiesOf = (url: string, copies: number): SceneDescription => {
  const side = Math.ceil(Math.sqrt(copies));
  const nodes: SceneNode[] = Array.from({ length: copies }, (_, index) => ({
    kind: "model",
    name: "Model",
    size: 4,
    // Each copy stands in a room of 5 by 5.
    position: [(index % side) * 5, 0, Math.floor(index / side) * 5],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  }));
  return { models: { Model: url }, nodes };
};

const describeScene = async (): Promise<SceneDescription> => {
  const sceneUrl = query.get("scene");
  if (sceneUrl !== null) {
    return (await (await fetch(sceneUrl)).json()) as SceneDescription;
  }
  const model = query.get("model");
  if (model === null) {
    throw new Error("Name a model with `model=` or a scene with `scene=`.");
  }
  return copiesOf(model, numberOf("copies", 1));
};

const run = async (): Promise<Report> => {
  let renderer: WebGLRenderer | null = null;
  let loader: GLTFLoader | null = null;
  const lifted = settings.limits === "lifted";

  // The viewer reads the hooks as its modules load, so they are installed
  // before the first of them is imported.
  globalThis.__largeModels = {
    maxModelBytes: lifted ? Number.MAX_SAFE_INTEGER : undefined,
    decoders: lifted,
    configureLoader: (gltfLoader) => {
      loader = gltfLoader;
      if (lifted) {
        gltfLoader.setMeshoptDecoder(MeshoptDecoder);
        gltfLoader.setDRACOLoader(
          new DRACOLoader().setDecoderPath("/decoders/draco/"),
        );
      }
    },
    onStage: (stage) => {
      renderer = stage.renderer;
      if (lifted) {
        // Which compressed texture formats the graphics card takes is
        // asked of the renderer, so the transcoder waits for the stage.
        loader?.setKTX2Loader(
          new KTX2Loader()
            .setTranscoderPath("/decoders/basis/")
            .detectSupport(stage.renderer),
        );
      }
    },
  };
  const [{ modelStore }, { drawScene }] = await Promise.all([
    import("../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/model-store"),
    import("../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/scene-renderer"),
  ]);

  const target = document.querySelector<HTMLCanvasElement>("#picture")!;
  target.style.width = `${settings.size.width}px`;
  target.style.height = `${settings.size.height}px`;

  return measure(
    { modelStore, drawScene, renderer: () => renderer },
    target,
    {
      ...(await describeScene()),
      camera: vectorOf("camera"),
      target: vectorOf("target"),
    },
    settings,
  );
};

const output = document.querySelector<HTMLPreElement>("#result")!;
try {
  const report = await run();
  globalThis.__largeModelsReport = report;
  output.textContent = JSON.stringify(report, null, 2);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  globalThis.__largeModelsReport = { error: message };
  output.textContent = message;
}
