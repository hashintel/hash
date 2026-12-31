/* eslint-disable no-param-reassign -- Drawing labels sets the supplied canvas context's text styles. */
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
import {
  Color,
  PCFShadowMap,
  Raycaster,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";

import { colorAlpha, colorOf } from "./color";
import { buildDrawList } from "./draw-list";
import { exceedsModelBudget } from "./model-store";
import { homeOrbit, isHomeOrbit } from "./orbit";
import { findHall, noHall } from "./renderer/hall";
import { createMeshes, drawsOf, isPale } from "./renderer/meshes";
import { northLight } from "./renderer/north-light";
import { createPostProcess } from "./renderer/post-process";
import {
  axesInView,
  keepInReach,
  offsetInView,
  sceneCamera,
} from "./scene-camera";

import type { VisualizerArea } from "../../plugin-visualizer";
import type { LabelDraw } from "./draw-list";
import type { ModelStates } from "./model-store";
import type { Orbit, ViewOffset } from "./orbit";
import type { SceneModels, SceneNode, VisualizerScene } from "./scene";
import type { SceneView } from "./scene-camera";
import type { LightBase, SceneLight } from "./scene-light";
import type { SceneLook } from "./scene-look";
import type { Camera } from "three";

const noModel: ModelStates = new Map();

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
  const previousAlpha = context.globalAlpha;
  const projected = new Vector3();
  for (const label of labels) {
    // Canvas ignores a negative font size and reuses the previous font.
    if (label.text === "" || label.fontSize <= 0) {
      continue;
    }
    const alpha = colorAlpha(colorOf(label.color));
    if (alpha === 0) {
      continue;
    }
    projected.copy(label.position).project(camera);
    if (projected.z < -1 || projected.z > 1) {
      continue;
    }
    const x = ((projected.x + 1) / 2) * width;
    const y = ((1 - projected.y) / 2) * height;
    context.font = `500 ${label.fontSize * pixelRatio}px system-ui, sans-serif`;
    context.lineWidth = 3 * pixelRatio;
    // Only the outline needs an explicit fade. The fill already has CSS alpha.
    context.globalAlpha = previousAlpha * alpha;
    context.strokeText(label.text, x, y);
    context.globalAlpha = previousAlpha;
    context.fillStyle = label.color;
    context.fillText(label.text, x, y);
  }
};

/** Muted, so that the axes do not draw the eye from the scene. */
const axisColors = { X: "#b87a78", Y: "#789a80", Z: "#7389ab" };

/** Whether a colour is darker than the middle grey the eye sees. */
const isDark = ({ r, g, b }: Color): boolean =>
  0.2126 * r + 0.7152 * g + 0.0722 * b < 0.18;

/** Draws which way the scene's axes point, in the lower left corner. */
const drawAxes = (
  context: CanvasRenderingContext2D,
  camera: Camera,
  height: number,
  pixelRatio: number,
  dark: boolean,
): void => {
  const middle = { x: 40 * pixelRatio, y: height - 40 * pixelRatio };
  const length = 22 * pixelRatio;
  context.beginPath();
  context.arc(middle.x, middle.y, 32 * pixelRatio, 0, Math.PI * 2);
  context.fillStyle = dark
    ? "rgba(51, 60, 72, 0.6)"
    : "rgba(255, 255, 255, 0.6)";
  context.fill();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.lineWidth = 1.5 * pixelRatio;
  context.font = `600 ${9 * pixelRatio}px system-ui, sans-serif`;
  for (const { name, x, y } of axesInView(camera)) {
    const end = { x: middle.x + x * length, y: middle.y - y * length };
    context.beginPath();
    context.moveTo(middle.x, middle.y);
    context.lineTo(end.x, end.y);
    context.strokeStyle = axisColors[name];
    context.stroke();
    context.beginPath();
    context.arc(end.x, end.y, 7 * pixelRatio, 0, Math.PI * 2);
    context.fillStyle = axisColors[name];
    context.fill();
    context.fillStyle = "#000000";
    context.fillText(name, end.x, end.y);
  }
};

/** What each canvas shows: its meshes, and the view they were last drawn from. */
const pictures = new Map<
  HTMLCanvasElement,
  {
    meshes: ReturnType<typeof createMeshes>;
    view: SceneView;
    zoom: number;
    /** Whether its background is dark. */
    dark: boolean;
    /** What its light was turned from, once it was drawn with Realistic materials. */
    light: LightBase | null;
  }
>();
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
  pictures.get(canvas)?.meshes.dispose();
  pictures.delete(canvas);
  if (!pictures.size) {
    stage?.dispose();
  }
};

const raycaster = new Raycaster();

/**
 * The tooltip of what the last draw shows at a point of the canvas, and the
 * area of the things it is for. Both are counted from the canvas's top left
 * corner in fractions of its width and height.
 */
export const tooltipAt = (
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
): { text: string; around?: VisualizerArea } | null => {
  const picture = pictures.get(canvas);
  if (!picture) {
    return null;
  }
  const { camera } = picture.view;
  raycaster.setFromCamera(new Vector2(x * 2 - 1, 1 - y * 2), camera);
  const tooltip = picture.meshes.tooltipAlong(raycaster);
  if (tooltip === null) {
    return null;
  }
  const { text } = tooltip;
  const area = picture.meshes.areaOf(tooltip, camera);
  return area
    ? {
        text,
        around: {
          left: (area.min.x + 1) / 2,
          right: (area.max.x + 1) / 2,
          top: (1 - area.max.y) / 2,
          bottom: (1 - area.min.y) / 2,
        },
      }
    : { text };
};

/**
 * From the middle of what the last draw shows to a point of the canvas,
 * counted from its top left corner in fractions of its width and height.
 */
export const viewOffsetAt = (
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
): ViewOffset => {
  const picture = pictures.get(canvas);
  return picture ? offsetInView(picture.view, picture.zoom, x, y) : [0, 0, 0];
};

/** What the light of the last realistic draw of `canvas` was turned from. */
export const lightBaseOf = (canvas: HTMLCanvasElement): LightBase | null =>
  pictures.get(canvas)?.light ?? null;

/** Whether the last draw has a dark background, which what stands over it matches. */
export const isDarkScene = (canvas: HTMLCanvasElement): boolean =>
  pictures.get(canvas)?.dark ?? false;

/** `next`, moved from `from` no further than the edge of what the last draw shows. */
export const withinReach = (
  canvas: HTMLCanvasElement,
  from: Orbit,
  next: Orbit,
): Orbit => {
  const picture = pictures.get(canvas);
  return picture ? keepInReach(picture.view, from, next) : next;
};

export const drawScene = (
  canvas: HTMLCanvasElement,
  frame: SceneFrame,
): string | null => {
  const { scene, models, fitTo, orbit } = frame;
  const context = canvas.getContext("2d");
  if (!canvas.width || !canvas.height || !context) {
    return null;
  }
  // Three passes over every pixel cost more than a dense screen shows: draw
  // at most two pixels to a point, and about three million in all.
  const scale = Math.min(
    1,
    2 / frame.pixelRatio,
    Math.sqrt(maxPixels / (canvas.width * canvas.height)),
  );
  const width = Math.max(1, Math.round(canvas.width * scale));
  const height = Math.max(1, Math.round(canvas.height * scale));
  const list = buildDrawList(scene.nodes);
  const tooManyModels = exceedsModelBudget(
    list.models,
    models,
    frame.modelStates,
  );
  const modelStates = tooManyModels ? noModel : frame.modelStates;
  const draws = drawsOf(list, models, modelStates, frame.arriving);
  const fixedList = fitTo ? buildDrawList(fitTo) : list;
  const fixed = fitTo ? drawsOf(fixedList, models, modelStates) : draws;
  const fit = fitTo && fixed.bounds;
  const view = sceneCamera({
    options: scene.options,
    bounds: draws.bounds,
    fit,
    orbit,
    aspect: width / height,
  });
  const { camera } = view;
  stage ??= createStage();
  const { renderer, rig, post } = stage;
  const meshes = pictures.get(canvas)?.meshes ?? createMeshes();
  const picture: {
    meshes: typeof meshes;
    view: SceneView;
    zoom: number;
    dark: boolean;
    light: LightBase | null;
  } = { meshes, view, zoom: orbit.zoom, dark: false, light: null };
  pictures.set(canvas, picture);
  const { sunlight, realisticMaterials } = frame.look;
  // An entering truck can start well off screen. Keep shadow texels and
  // occlusion distances stable while it approaches the fixed scenery.
  const room = fit && !fit.isEmpty() ? fit : draws.bounds;
  const hall =
    sunlight || realisticMaterials
      ? findHall(draws.solids, room, isPale)
      : noHall;
  meshes.update(draws, frame.look, hall);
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
  // What shows through a background is the page, which is light.
  const behind = rig.scene.background;
  picture.dark = behind instanceof Color && isDark(behind);
  const light = realisticMaterials ? frame.light : undefined;
  const lighting = rig.fit(
    hall.bounds ?? room,
    sunlight,
    hall.sun,
    realisticMaterials,
    light,
  );
  const haze = light?.haze ?? 0;
  picture.light = realisticMaterials ? lighting.light : null;
  rig.scene.add(meshes.group);
  try {
    const states = [...frame.declared.values()].map(
      (url) => modelStates.get(url)?.status,
    );
    if (
      realisticMaterials &&
      !frame.arriving?.size &&
      !states.includes("loading")
    ) {
      const ready = states.filter((status) => status === "ready").length;
      const fixedHall = findHall(fixed.solids, fixed.bounds, isPale);
      const isRoom = [...fixedHall.surfaces.values()].includes("wall");
      meshes.reflections.take(renderer, rig.scene, {
        of: JSON.stringify([
          sunlight,
          // Light that moves draws over the reflection of the light before.
          // Only light that stays is worth taking it again.
          // Haze is in the air, not in what reflects.
          frame.settledLight && [
            frame.settledLight.strength,
            frame.settledLight.fill,
            frame.settledLight.warmth,
            frame.settledLight.turn,
            frame.settledLight.height,
          ],
          ready,
          [...(frame.hidden ?? [])].sort(),
          [...new Set(fixedList.models.map(({ name }) => name))].sort(),
        ]),
        code: frame.declared,
        room: fitTo && isRoom ? fixed.bounds : null,
        moving: meshes.group,
        prepare: () => {
          // The grain of metal is too fine for a reflection to look for more.
          const still = createMeshes(0);
          still.update(fixed, frame.look, fixedHall);
          const home = sceneCamera({
            options: scene.options,
            bounds: draws.bounds,
            fit,
            orbit: homeOrbit,
            aspect: width / height,
          });
          return {
            // Halfway to what the view looks at, which is seldom inside a machine.
            eye: home.camera.position.clone().lerp(home.target, 0.5),
            group: still.group,
            glass: still.glass(),
            dispose: still.dispose,
          };
        },
      });
    }
    post.render(
      rig.scene,
      camera,
      { ...lighting, ground: hall.ground },
      { width, height },
      realisticMaterials ? view.target : null,
      haze > 0
        ? {
            amount: Math.min(1, haze),
            room: hall.bounds ?? room,
            sun: sunlight && hall.sun ? rig.key : null,
            walls: hall.openWalls,
          }
        : null,
    );
  } finally {
    rig.scene.remove(meshes.group);
  }
  if (seeThrough && backgroundColor !== undefined) {
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, canvas.width, canvas.height);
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
    canvas.width,
    canvas.height,
  );
  drawLabels(
    context,
    list.labels,
    camera,
    canvas.width,
    canvas.height,
    frame.pixelRatio,
  );
  // The view the code declares is a picture as its author made it.
  if (!isHomeOrbit(orbit)) {
    drawAxes(context, camera, canvas.height, frame.pixelRatio, picture.dark);
  }
  return tooManyModels
    ? "This scene draws too many copies of its models. A box stands in for each."
    : null;
};

type SceneFrame = {
  scene: VisualizerScene;
  /**
   * The nodes a viewer the code does not place stands back for, when they
   * are not all the scene's: the ones that stay, in a scene whose elements
   * move, so that the view does not follow them.
   */
  fitTo?: readonly SceneNode[];
  /** The layers the camera leaves out of `scene` and `fitTo`. */
  hidden?: ReadonlySet<string>;
  /** The file of each model on screen. */
  models: SceneModels;
  /** The file of each model the code declares: another map once it is edited. */
  declared: SceneModels;
  modelStates: ModelStates;
  /** How much of each model that has just arrived shows, by its file. */
  arriving?: ReadonlyMap<string, number>;
  orbit: Orbit;
  look: SceneLook;
  /** How the person turned the light, which Realistic materials draws. The look's own, without it. */
  light?: SceneLight;
  /** `light` once it stopped changing, which is what halls reflect. */
  settledLight?: SceneLight;
  /** Device pixels per CSS pixel, which is what a label's size is counted in. */
  pixelRatio: number;
};
