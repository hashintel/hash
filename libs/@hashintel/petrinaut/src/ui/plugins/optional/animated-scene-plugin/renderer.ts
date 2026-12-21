/* eslint-disable no-param-reassign -- Drawing and sizing the supplied canvas. */
/**
 * Draws one frame of an animated scene into the picture's 2D canvas.
 *
 * A picture keeps its meshes from one frame to the next (`renderer/meshes.ts`).
 * Every picture draws through one WebGL context, under one light rig
 * (`renderer/north-light.ts`) and one set of render targets
 * (`renderer/post-process.ts`), and takes a copy of the finished frame: a
 * browser allows only a handful of contexts. The shared canvas and targets
 * only grow, and each picture draws into the lower left corner of them, so
 * pictures of different sizes that draw in turn allocate nothing.
 *
 * The context goes with the last picture, and the next one drawn starts
 * another. A picture keeps the frame it copied, so one at rest stays as it
 * is when the context is lost, and draws on a new one when it next moves.
 */
import { Color, PCFShadowMap, Vector3, WebGLRenderer } from "three";

import { buildDrawList } from "../../../visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/draw-list";
import { sceneCamera } from "../../../visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/scene-camera";
import { colorOf } from "../../../visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/scene-renderer";
import { createMeshes, drawsOf } from "./renderer/meshes";
import { northLight } from "./renderer/north-light";
import { createPostProcess } from "./renderer/post-process";

import type { LabelDraw } from "../../../visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/draw-list";
import type { SceneFrame } from "../../../visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/scene-renderer";
import type { Camera } from "three";

/** As the editor's own scenes draw their labels: `scene-renderer.ts` keeps its copy to itself. */
const drawLabels = (
  context: CanvasRenderingContext2D,
  labels: readonly LabelDraw[],
  camera: Camera,
  width: number,
  height: number,
  pixelRatio: number,
): void => {
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineJoin = "round";
  context.strokeStyle = "rgba(255, 255, 255, 0.85)";
  const projected = new Vector3();
  for (const label of labels) {
    projected.copy(label.position).project(camera);
    if (label.text === "" || projected.z < -1 || projected.z > 1) {
      continue;
    }
    const x = ((projected.x + 1) / 2) * width;
    const y = ((1 - projected.y) / 2) * height;
    context.font = `500 ${label.fontSize * pixelRatio}px system-ui, sans-serif`;
    context.lineWidth = 3 * pixelRatio;
    context.strokeText(label.text, x, y);
    context.fillStyle = label.color;
    context.fillText(label.text, x, y);
  }
};

const pictures = new Map<HTMLCanvasElement, ReturnType<typeof createMeshes>>();
const background = new Color(0xe1e5e6);
const maxPixels = 3.15e6;
let stage: ReturnType<typeof createStage> | null = null;

// Only the rig and render targets are shared. Copy each finished frame to
// its own canvas before another picture can use the WebGL drawing buffer.
const createStage = () => {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ alpha: true });
  } catch {
    throw new Error(
      "A 3D scene needs WebGL, which this browser has not made available.",
    );
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const rig = northLight(renderer);
  const post = createPostProcess(renderer);
  const dispose = () => {
    renderer.domElement.removeEventListener("webglcontextlost", dispose);
    post.dispose();
    rig.dispose();
    renderer.dispose();
    if (!renderer.getContext().isContextLost()) {
      renderer.forceContextLoss();
    }
    stage = null;
  };
  renderer.domElement.addEventListener("webglcontextlost", dispose);
  return { renderer, rig, post, dispose };
};

export const disposeScene = (canvas: HTMLCanvasElement) => {
  pictures.get(canvas)?.dispose();
  pictures.delete(canvas);
  if (!pictures.size) {
    stage?.dispose();
  }
};

export const drawScene = (canvas: HTMLCanvasElement, frame: SceneFrame) => {
  const { size, scene, models, modelStates, fitTo, orbit } = frame;
  // Three passes over every pixel cost more than a dense screen shows: draw
  // at most two pixels to a point, and about three million in all.
  const pixelRatio = Math.min(
    frame.pixelRatio,
    2,
    Math.sqrt(maxPixels / (size.width * size.height)),
  );
  const width = Math.round(size.width * pixelRatio);
  const height = Math.round(size.height * pixelRatio);
  if (width <= 0 || height <= 0) {
    return;
  }
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  const list = buildDrawList(scene.nodes);
  const draws = drawsOf(list, models, modelStates);
  const fit =
    fitTo && drawsOf(buildDrawList(fitTo), models, modelStates).bounds;
  const camera = sceneCamera({
    options: scene.options,
    bounds: draws.bounds,
    fit,
    orbit,
    aspect: width / height,
  });
  stage ??= createStage();
  const { renderer, rig, post } = stage;
  const meshes = pictures.get(canvas) ?? createMeshes();
  pictures.set(canvas, meshes);
  meshes.update(draws);
  const shared = renderer.domElement;
  if (shared.width < width || shared.height < height) {
    // A wide picture and a tall one would grow the stage to a square that
    // holds both, with every render target the same size. Past the budget,
    // the stage takes this frame's size and resizes when the other draws.
    const grown = [
      Math.max(shared.width, width),
      Math.max(shared.height, height),
    ] as const;
    const [stageWidth, stageHeight] =
      grown[0] * grown[1] > maxPixels ? [width, height] : grown;
    renderer.setSize(stageWidth, stageHeight, false);
  }
  // A canvas names a colour that lets light through `rgba(…)`. Such a
  // background is painted on the picture's canvas, under a frame drawn with
  // none, so `transparent` stays transparent.
  const { backgroundColor } = scene.options;
  context.fillStyle = "#000000";
  context.fillStyle = backgroundColor ?? "#000000";
  const seeThrough = context.fillStyle.startsWith("rgba");
  rig.scene.background =
    backgroundColor === undefined
      ? background
      : seeThrough
        ? null
        : colorOf(backgroundColor);
  // An entering truck can start well off screen. Keep shadow texels and
  // occlusion distances stable while it approaches the fixed scenery.
  const lighting = rig.fit(fit && !fit.isEmpty() ? fit : draws.bounds);
  rig.scene.add(meshes.group);
  try {
    post.render(rig.scene, camera, lighting, { width, height });
  } finally {
    rig.scene.remove(meshes.group);
  }
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  if (seeThrough && backgroundColor !== undefined) {
    context.clearRect(0, 0, width, height);
    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, width, height);
  }
  // WebGL counts rows from the bottom, so the corner drawn is the lower left.
  context.drawImage(
    shared,
    0,
    shared.height - height,
    width,
    height,
    0,
    0,
    width,
    height,
  );
  drawLabels(context, list.labels, camera, width, height, pixelRatio);
};
