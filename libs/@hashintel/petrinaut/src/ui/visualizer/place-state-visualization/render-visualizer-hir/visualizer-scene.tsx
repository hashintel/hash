import { lazy, Suspense } from "react";

import { VisualizerLoading } from "../../visualizer-loading";

import type { SceneCanvasProps } from "./visualizer-scene/scene-canvas";

// The renderer and its 3D library load with the first scene drawn, and stay
// out of the way of a document that draws none.
const SceneCanvas = lazy(() =>
  import("./visualizer-scene/scene-canvas").then((module) => ({
    default: module.SceneCanvas,
  })),
);

/** A 3D picture, the counterpart of `VisualizerSvg`: one frame of a scene, drawn anew for each. */
export const VisualizerSceneView = (props: SceneCanvasProps) => (
  <Suspense fallback={<VisualizerLoading />}>
    <SceneCanvas {...props} />
  </Suspense>
);
