/**
 * What the harness reaches into the 3D viewer through. `vite.config.ts`
 * rewrites three lines of the viewer to read `globalThis.__largeModels`, so
 * the loader and the renderer measured are the viewer's own files and not a
 * copy of them. With no hooks installed the viewer behaves as it ships.
 */
import type { LoadedModel } from "../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/model-store";
import type { Scene, WebGLRenderer } from "three";
import type { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export type Stage = {
  renderer: WebGLRenderer;
  canvas: HTMLCanvasElement;
  scene: Scene;
};

export type LargeModelsHooks = {
  /** The most bytes the loader takes, in place of the viewer's 16 MiB. */
  maxModelBytes?: number;
  /** Lets files compressed with Draco, Meshopt and Basis Universal through the file check. */
  decoders?: boolean;
  /** Called with the viewer's glTF loader when the model store is first imported. */
  configureLoader?: (loader: GLTFLoader) => void;
  /** Called with the function the model store parses a checked file with. */
  onModelStore?: (store: {
    parseModel: (data: ArrayBuffer) => Promise<LoadedModel>;
  }) => void;
  /** Called each time the renderer makes its shared WebGL context, so again after one is lost. */
  onStage?: (stage: Stage) => void;
};

declare global {
  var __largeModels: LargeModelsHooks | undefined;
}
