/**
 * What the harness reaches into the 3D viewer through. `vite.config.ts`
 * rewrites four lines of the viewer to read `globalThis.__largeModels`, so
 * the loader and the renderer measured are the viewer's own files and not a
 * copy of them. With no hooks installed the viewer behaves as it ships.
 */
import type { WebGLRenderer } from "three";
import type { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export type LargeModelsHooks = {
  /** The most bytes the loader takes, in place of the viewer's 16 MiB. */
  maxModelBytes?: number;
  /** Lets files compressed with Draco, Meshopt and Basis Universal through the file check. */
  decoders?: boolean;
  /** Called with the viewer's glTF loader when the model store is first imported. */
  configureLoader?: (loader: GLTFLoader) => void;
  /** Called each time the renderer makes its shared WebGL context, so again after one is lost. */
  onStage?: (stage: { renderer: WebGLRenderer }) => void;
};

declare global {
  var __largeModels: LargeModelsHooks | undefined;
}
