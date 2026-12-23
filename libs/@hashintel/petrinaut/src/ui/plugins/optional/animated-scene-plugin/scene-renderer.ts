/* eslint-disable no-param-reassign -- A canvas and its context are drawn on by assigning to them. */
/**
 * Draws one frame of a scene into a 2D canvas.
 *
 * Nothing of a scene is kept between two frames: each one is flattened to
 * a draw list, drawn, and forgotten. What is kept belongs to no scene: the
 * unit meshes, the materials, and one WebGL context that every scene on the
 * page draws through, because a browser allows only a handful of contexts
 * and a canvas of component instances shows more scenes than that. Each
 * scene owns an ordinary 2D canvas and takes a copy of what was drawn.
 */
import {
  Box3,
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import { buildDrawList } from "./draw-list";
import { exceedsModelBudget, modelFit } from "./model-store";
import { sceneCamera } from "./scene-camera";

import type { DrawList, LabelDraw, SolidDraw, SolidShape } from "./draw-list";
import type { ModelPrimitive, ModelStates } from "./model-store";
import type { Orbit } from "./orbit";
import type { SceneModels, SceneNode, VisualizerScene } from "./scene";
import type { BufferGeometry, Camera, Material } from "three";

export type SceneFrame = {
  scene: VisualizerScene;
  /**
   * The nodes a viewer the code does not place stands back for, when they
   * are not all the scene's: the ones that stay, in a scene whose elements
   * move, so that the view does not follow them.
   */
  fitTo?: readonly SceneNode[];
  /** The file of each model the scene declares. */
  models: SceneModels;
  modelStates: ModelStates;
  orbit: Orbit;
  /** Device pixels per CSS pixel, which is what a label's size is counted in. */
  pixelRatio: number;
};

const unitGeometries: Record<SolidShape, BufferGeometry> = {
  box: new BoxGeometry(1, 1, 1),
  sphere: new SphereGeometry(1, 32, 16),
  cylinder: new CylinderGeometry(1, 1, 1, 32),
  cone: new ConeGeometry(1, 1, 32),
};

/** The box around each unit mesh, for the bounds of what is drawn. */
const unitBoxes: Record<SolidShape, Box3> = {
  box: new Box3(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5)),
  sphere: new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1)),
  cylinder: new Box3(new Vector3(-1, -0.5, -1), new Vector3(1, 0.5, 1)),
  cone: new Box3(new Vector3(-1, -0.5, -1), new Vector3(1, 0.5, 1)),
};

/** What stands in for a model whose file has not arrived: a pale box its size. */
const placeholder = { color: "#94a3b8", opacity: 0.35 };

const materials = new Map<number, MeshStandardMaterial>();

/** The material of every solid of one opacity. The colour is each instance's own. */
const materialFor = (opacity: number): MeshStandardMaterial => {
  const key = Math.round(opacity * 100);
  let material = materials.get(key);
  if (!material) {
    material = new MeshStandardMaterial({
      roughness: 0.7,
      metalness: 0,
      transparent: key < 100,
      opacity: key / 100,
      depthWrite: key === 100,
    });
    materials.set(key, material);
  }
  return material;
};

const colors = new Map<string, Color>();
const maxCachedColors = 4096;
/** The longest colour that is read, far longer than any CSS needs. */
const longestColor = 1000;
const unreadableColor = new Color(0x9ca3af);
let colorReader: CanvasRenderingContext2D | null = null;

/**
 * `css` as a canvas reads it, or `null` when it is no colour. A canvas
 * keeps the colour it had when it is given one it cannot read, so a colour
 * is read over two different ones.
 */
const readFillStyle = (
  context: CanvasRenderingContext2D,
  css: string,
): string | null => {
  const over = (previous: string): string => {
    context.fillStyle = previous;
    context.fillStyle = css;
    return context.fillStyle;
  };
  const read = over("#000000");
  return read === over("#ffffff") ? read : null;
};

/**
 * Reads a CSS colour as the browser does, through a canvas, so every form
 * CSS accepts means here what it means in an SVG picture. The colour is
 * shared by everything that reads the same string: copy it to change it.
 */
export const colorOf = (css: string): Color => {
  if (css.length > longestColor) {
    return unreadableColor;
  }
  const cached = colors.get(css);
  if (cached) {
    return cached;
  }
  colorReader ??= document.createElement("canvas").getContext("2d");
  let color = unreadableColor;
  const read = colorReader ? readFillStyle(colorReader, css) : null;
  if (read !== null) {
    const channels = /^rgba?\((\d+), (\d+), (\d+)/u.exec(read);
    if (channels) {
      color = new Color().setRGB(
        Number(channels[1]) / 255,
        Number(channels[2]) / 255,
        Number(channels[3]) / 255,
        "srgb",
      );
    } else if (/^#[0-9a-f]{6}$/iu.test(read)) {
      color = new Color(read);
    }
  }
  if (colors.size >= maxCachedColors) {
    colors.clear();
  }
  colors.set(css, color);
  return color;
};

type Stage = {
  renderer: WebGLRenderer;
  canvas: HTMLCanvasElement;
  scene: Scene;
};

let stage: Stage | null = null;

const sharedStage = (): Stage => {
  if (stage) {
    return stage;
  }
  const canvas = document.createElement("canvas");
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    throw new Error(
      "A 3D scene needs WebGL, which this browser has not made available.",
    );
  }
  renderer.setScissorTest(true);
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const environment = new PMREMGenerator(renderer);
  scene.environment = environment.fromScene(
    new RoomEnvironment(),
    0.04,
  ).texture;
  environment.dispose();
  // Together the two lights give a face turned to the sun about the colour
  // it was given, and every other face a darker one.
  scene.environmentIntensity = 0.55;
  const sun = new DirectionalLight(0xffffff, 1.4);
  sun.position.set(2, 6, 4);
  scene.add(sun);
  const lights = [...scene.children];

  // A lost context takes everything on the graphics card with it. The next
  // frame starts over on a new one.
  canvas.addEventListener("webglcontextlost", () => {
    if (stage?.canvas === canvas) {
      stage = null;
    }
    scene.remove(...lights);
    renderer.dispose();
  });

  stage = { renderer, canvas, scene };
  return stage;
};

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

/** A draw list whose models are looked up. */
type Draws = {
  /** The solids, with a box for each model that has not arrived. */
  solids: SolidDraw[];
  /** Every placement of each mesh of each model that has arrived. */
  instanced: Map<ModelPrimitive, Matrix4[]>;
  /** The box around it all, the labels too. */
  bounds: Box3;
};

const drawsOf = (
  list: DrawList,
  models: SceneModels,
  modelStates: ModelStates,
): Draws => {
  const bounds = new Box3();
  const scratchBox = new Box3();
  const solids: SolidDraw[] = [...list.solids];
  const instanced = new Map<ModelPrimitive, Matrix4[]>();

  for (const draw of list.models) {
    const url = models.get(draw.name);
    const state = url === undefined ? undefined : modelStates.get(url);
    if (state?.status === "ready") {
      const placed = draw.matrix
        .clone()
        .multiply(modelFit(state.model, draw.size));
      bounds.union(scratchBox.copy(state.model.box).applyMatrix4(placed));
      for (const primitive of state.model.primitives) {
        const matrices = instanced.get(primitive) ?? [];
        matrices.push(placed.clone().multiply(primitive.matrix));
        instanced.set(primitive, matrices);
      }
    } else {
      const side = draw.size ?? 1;
      solids.push({
        shape: "box",
        matrix: draw.matrix
          .clone()
          .multiply(new Matrix4().makeTranslation(0, side / 2, 0))
          .scale(new Vector3(side, side, side)),
        ...placeholder,
      });
    }
  }
  for (const solid of solids) {
    bounds.union(
      scratchBox.copy(unitBoxes[solid.shape]).applyMatrix4(solid.matrix),
    );
  }
  for (const label of list.labels) {
    bounds.expandByPoint(label.position);
  }
  return { solids, instanced, bounds };
};

/** What a scene draws when its models take more than a frame has room for. */
const noModel: ModelStates = new Map();

/**
 * Draws `frame` into `target`, over the whole of it. Answers with what to
 * tell the person when a box stands in for each model, because the scene
 * asks for too many.
 */
export const drawScene = (
  target: HTMLCanvasElement,
  frame: SceneFrame,
): string | null => {
  const { scene: picture, models, pixelRatio } = frame;
  const { width, height } = target;
  const context = target.getContext("2d");
  if (width === 0 || height === 0 || !context) {
    return null;
  }

  const list = buildDrawList(picture.nodes);
  const tooManyModels = exceedsModelBudget(
    list.models,
    models,
    frame.modelStates,
  );
  const modelStates = tooManyModels ? noModel : frame.modelStates;
  const { solids, instanced, bounds } = drawsOf(list, models, modelStates);

  const buckets = new Map<string, SolidDraw[]>();
  for (const solid of solids) {
    const key = `${solid.shape}:${Math.round(solid.opacity * 100)}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(solid);
    } else {
      buckets.set(key, [solid]);
    }
  }

  const { renderer, canvas, scene } = sharedStage();
  const meshes: InstancedMesh[] = [];
  const addMesh = (
    geometry: BufferGeometry,
    material: Material | Material[],
    count: number,
  ): InstancedMesh => {
    const mesh = new InstancedMesh(geometry, material, count);
    // The camera is fitted to what is drawn, so little is ever out of view.
    mesh.frustumCulled = false;
    meshes.push(mesh);
    scene.add(mesh);
    return mesh;
  };
  for (const bucket of buckets.values()) {
    const [first] = bucket;
    if (!first) {
      continue;
    }
    const mesh = addMesh(
      unitGeometries[first.shape],
      materialFor(first.opacity),
      bucket.length,
    );
    bucket.forEach((solid, index) => {
      mesh.setMatrixAt(index, solid.matrix);
      mesh.setColorAt(index, colorOf(solid.color));
    });
  }
  for (const [primitive, matrices] of instanced) {
    const mesh = addMesh(
      primitive.geometry,
      primitive.material,
      matrices.length,
    );
    matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
  }

  // The shared canvas only grows: each scene draws into its corner of it.
  if (canvas.width < width || canvas.height < height) {
    renderer.setSize(
      Math.max(canvas.width, width),
      Math.max(canvas.height, height),
      false,
    );
  }
  renderer.setViewport(0, 0, width, height);
  renderer.setScissor(0, 0, width, height);
  const camera = sceneCamera({
    options: picture.options,
    bounds,
    fit:
      frame.fitTo &&
      drawsOf(buildDrawList(frame.fitTo), models, modelStates).bounds,
    orbit: frame.orbit,
    aspect: width / height,
  });
  try {
    renderer.render(scene, camera);
  } finally {
    for (const mesh of meshes) {
      scene.remove(mesh);
      mesh.dispose();
    }
  }

  context.clearRect(0, 0, width, height);
  if (picture.options.backgroundColor !== undefined) {
    context.fillStyle = picture.options.backgroundColor;
    context.fillRect(0, 0, width, height);
  }
  // WebGL counts rows from the bottom, so the corner drawn is the lower left.
  context.drawImage(
    canvas,
    0,
    canvas.height - height,
    width,
    height,
    0,
    0,
    width,
    height,
  );
  drawLabels(context, list.labels, camera, width, height, pixelRatio);
  return tooManyModels
    ? "This scene draws too many copies of its models. A box stands in for each."
    : null;
};
