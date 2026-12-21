/* eslint-disable no-param-reassign -- Drawing and sizing the supplied canvas. */
/**
 * @layerRoot ui.plugins.animated-scene-renderer
 * @role Draws retained animated scenes through one WebGL context.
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
let stage: ReturnType<typeof createStage> | null = null;

// Only the rig and render targets are shared. Copy each finished frame to
// its own canvas before another picture can use the WebGL drawing buffer.
const createStage = () => {
  const renderer = new WebGLRenderer();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const rig = northLight(renderer);
  const post = createPostProcess(renderer);
  const dispose = () => {
    renderer.domElement.removeEventListener("webglcontextlost", dispose);
    post.dispose();
    rig.dispose();
    renderer.dispose();
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
    stage = null;
  };
  renderer.domElement.addEventListener("webglcontextlost", dispose);
  return { renderer, rig, post, dispose };
};

export const disposeScene = (canvas: HTMLCanvasElement) => {
  pictures.get(canvas)?.dispose();
  pictures.delete(canvas);
  if (!pictures.size) stage?.dispose();
};

export const drawScene = (canvas: HTMLCanvasElement, frame: SceneFrame) => {
  const { size, pixelRatio, scene, models, modelStates, fitTo, orbit } = frame;
  const width = Math.round(size.width * pixelRatio);
  const height = Math.round(size.height * pixelRatio);
  if (width <= 0 || height <= 0) return;
  const context = canvas.getContext("2d");
  if (!context) return;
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
  if (
    renderer.domElement.width !== width ||
    renderer.domElement.height !== height
  ) {
    renderer.setSize(width, height, false);
  }
  rig.scene.background =
    scene.options.backgroundColor === undefined
      ? background
      : colorOf(scene.options.backgroundColor);
  // An entering truck can start well off screen. Keep shadow texels and
  // occlusion distances stable while it approaches the fixed scenery.
  const lighting = rig.fit(fit && !fit.isEmpty() ? fit : draws.bounds);
  rig.scene.add(meshes.group);
  try {
    post.render(rig.scene, camera, lighting);
  } finally {
    rig.scene.remove(meshes.group);
  }
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.drawImage(renderer.domElement, 0, 0);
  drawLabels(context, list.labels, camera, width, height, pixelRatio);
};
