/**
 * Large-model harness for the 3D viewer. It loads the models of one scene
 * through the viewer's own loader, draws them through the viewer's own
 * renderer, and reports file size, triangles, load time and draw time.
 *
 * Serve it with `yarn exec vite build` then `vite preview`, both with
 * `--config benchmarks/large-models/vite.config.ts`, and put the models in
 * `benchmarks/large-models/models` or the folder `LARGE_MODELS_DIR` names.
 * `run.mjs` opens the page once per model in a fresh Chrome and collects the
 * reports; `prepare/` holds the scripts that made the models measured.
 *
 * The run is set in the query string:
 *
 * - `model`: the URL of one `.glb`, drawn `copies` (1) times in a square,
 *   `pitch` (5) apart, each fitted to a length of `fit` (4). `fit=0` keeps
 *   the units of the file.
 * - `scene`: instead, the URL of a JSON file with `models` (name to URL) and
 *   `nodes` (the nodes of a `VisualizerScene`).
 * - `limits`: `prototype` (the default) measures the viewer as it ships.
 *   `lifted` removes its 16 MiB limit and gives its loader the Draco,
 *   Meshopt and Basis Universal decoders, to measure what it refuses.
 * - `width` (800), `height` (500), `pixelRatio` (2): the picture, as in the
 *   measurements of the pull request that added the viewer.
 * - `camera` and `target`, each `x,y,z`: a fixed view, to compare pictures.
 *   Without them the viewer fits its camera to what is drawn.
 * - `draws` (30): how many draws are timed, after the first.
 */
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { measure } from "./measure";

import type { LargeModelsHooks, Stage } from "./hooks";
import type { Report, SceneDescription, Settings } from "./measure";
import type { SceneNode, SceneVector } from "@hashintel/petrinaut-core";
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
  pixelRatio: numberOf("pixelRatio", 2),
  draws: numberOf("draws", 30),
};

const vectorOf = (name: string): SceneVector | undefined => {
  const [x, y, z] = (query.get(name) ?? "").split(",").map(Number);
  return x === undefined || y === undefined || z === undefined
    ? undefined
    : [x, y, z];
};

const copiesOf = (url: string, copies: number): SceneDescription => {
  const fit = numberOf("fit", 4);
  /** The room each copy stands in. */
  const copyPitch = numberOf("pitch", 5);
  const side = Math.ceil(Math.sqrt(copies));
  const nodes: SceneNode[] = Array.from({ length: copies }, (_, index) => ({
    kind: "model",
    name: "Model",
    size: fit === 0 ? null : fit,
    position: [
      (index % side) * copyPitch,
      0,
      Math.floor(index / side) * copyPitch,
    ],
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
  let stage: Stage | null = null;
  let contexts = 0;
  let loader: GLTFLoader | null = null;
  let parseModel: Parameters<
    NonNullable<LargeModelsHooks["onModelStore"]>
  >[0]["parseModel"] = () => {
    throw new Error("The model store did not hand over its parser.");
  };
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
    onModelStore: (store) => {
      parseModel = store.parseModel;
    },
    onStage: (made) => {
      stage = made;
      contexts++;
    },
  };
  const [{ fetchGlb }, { drawScene }] = await Promise.all([
    import("../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/read-glb"),
    import("../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/scene-renderer"),
    import("../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/model-store"),
  ]);

  const target = document.querySelector<HTMLCanvasElement>("#picture")!;
  target.style.width = `${settings.size.width}px`;
  target.style.height = `${settings.size.height}px`;

  return measure(
    {
      fetchGlb,
      parseModel: async (data) => parseModel(data),
      drawScene,
      stage: () => stage,
      contexts: () => contexts,
      onStageReady: (ready) => {
        if (lifted) {
          // Which compressed texture formats the graphics card takes is
          // asked of the renderer, so the transcoder waits for the stage.
          loader?.setKTX2Loader(
            new KTX2Loader()
              .setTranscoderPath("/decoders/basis/")
              .detectSupport(ready.renderer),
          );
        }
      },
    },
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
