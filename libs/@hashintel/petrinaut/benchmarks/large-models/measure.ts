/**
 * Loads the models of one scene through the viewer's loader, draws the scene
 * through the viewer's renderer, and reports what each step took.
 */
import { Vector3 } from "three";

import type { LoadedModel } from "../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/model-store";
import type { SceneFrame } from "../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/scene-renderer";
import type { Stage } from "./hooks";
import type {
  SceneNode,
  SceneVector,
  VisualizerScene,
} from "@hashintel/petrinaut-core";
import type { BufferGeometry, Material, Texture } from "three";

/** A scene as a file describes it: the models it declares and where each is drawn. */
export type SceneDescription = {
  models: Record<string, string>;
  nodes: SceneNode[];
  /** Where the viewer stands and what it looks at. Absent: fitted to what is drawn. */
  camera?: SceneVector;
  target?: SceneVector;
};

export type Settings = {
  /** `prototype` measures the viewer as it ships, `lifted` without its size limit and with decoders. */
  limits: "prototype" | "lifted";
  size: { width: number; height: number };
  pixelRatio: number;
  /** How many draws are timed one after another. */
  draws: number;
};

type Spread = { median: number; p90: number; max: number };

export type ModelReport = {
  name: string;
  url: string;
  /** The size of the file, as its host declares it. */
  bytes: number | null;
  /** The step the model stopped at, and the message the viewer would show. */
  failure: { step: "fetch" | "parse"; message: string } | null;
  /** Request, download into memory, and the file check. */
  fetchMs: number | null;
  /** three's parser, with every texture decoded. */
  parseMs: number | null;
  /** The sides of the box around the model, in the units of its file. */
  extent: [x: number, y: number, z: number];
  triangles: number;
  vertices: number;
  /** Meshes after flattening: each is one draw call, however many copies are drawn. */
  primitives: number;
  materials: number;
  textures: number;
  /** The side of the largest texture, in pixels. */
  largestTexture: number;
  /** Vertex and index data as the graphics card holds it. */
  geometryBytes: number;
  /** Textures as the graphics card holds them, with their mipmaps. */
  textureBytes: number;
};

export type Report = {
  settings: Settings;
  environment: {
    userAgent: string;
    webglRenderer: string;
    webglVendor: string;
    hardwareConcurrency: number;
    maxTextureSize: number;
  };
  /** The renderer's first frame of an empty scene: context, environment map, lights. */
  stageSetupMs: number;
  models: ModelReport[];
  /** From the first request to the last model parsed, all models at once. */
  loadMs: number;
  /** How many `model` nodes the scene draws. */
  placements: number;
  /** The first frame with the models: uploads every buffer and texture and compiles the shaders. */
  firstDraw: { callMs: number; finishedMs: number } | null;
  /** One frame as the renderer counts it. */
  frame: { drawCalls: number; triangles: number } | null;
  /** The call that draws a frame, and the same call until the graphics card is done. */
  draw: { call: Spread; finished: Spread } | null;
  /** The share of the picture the models cover: zero means nothing was drawn. */
  coverage: number | null;
  /** How often the WebGL context was made. More than once means it was lost. */
  contexts: number;
  jsHeapBytes: { start: number; loaded: number; drawn: number } | null;
};

export type Viewer = {
  fetchGlb: (url: string) => Promise<ArrayBuffer>;
  parseModel: (data: ArrayBuffer) => Promise<LoadedModel>;
  drawScene: (target: HTMLCanvasElement, frame: SceneFrame) => void;
  /** The renderer's stage, once the first frame has made it. */
  stage: () => Stage | null;
  /** How many stages the renderer has made. */
  contexts: () => number;
  /** Called once the stage exists and before any model is parsed. */
  onStageReady?: (stage: Stage) => void;
};

const spreadOf = (values: number[]): Spread => {
  const sorted = [...values].sort((left, right) => left - right);
  const at = (share: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
  return { median: at(0.5), p90: at(0.9), max: sorted.at(-1) ?? 0 };
};

const jsHeap = (): number =>
  (performance as { memory?: { usedJSHeapSize: number } }).memory
    ?.usedJSHeapSize ?? 0;

const isTexture = (value: unknown): value is Texture =>
  (value as Partial<Texture> | null)?.isTexture === true;

const textureBytesOf = (texture: Texture): number => {
  const mipmaps = texture.mipmaps as { data?: ArrayBufferView }[] | undefined;
  if (
    (texture as { isCompressedTexture?: boolean }).isCompressedTexture &&
    mipmaps
  ) {
    return mipmaps.reduce(
      (total, mipmap) => total + (mipmap.data?.byteLength ?? 0),
      0,
    );
  }
  const { width = 0, height = 0 } = texture.image as {
    width?: number;
    height?: number;
  };
  // Four bytes a pixel, and a third more for the mipmaps three generates.
  return Math.round(width * height * 4 * (texture.generateMipmaps ? 4 / 3 : 1));
};

const geometryBytesOf = (geometry: BufferGeometry): number => {
  const arrays = new Set<ArrayBufferLike>();
  let bytes = 0;
  const count = (array: ArrayBufferView) => {
    if (!arrays.has(array.buffer)) {
      arrays.add(array.buffer);
      bytes += array.byteLength;
    }
  };
  for (const attribute of Object.values(geometry.attributes)) {
    count(
      "data" in attribute
        ? (attribute.data.array as ArrayBufferView)
        : (attribute.array as ArrayBufferView),
    );
  }
  if (geometry.index) {
    count(geometry.index.array as ArrayBufferView);
  }
  return bytes;
};

const describeModel = (
  model: LoadedModel,
): Pick<
  ModelReport,
  | "extent"
  | "triangles"
  | "vertices"
  | "primitives"
  | "materials"
  | "textures"
  | "largestTexture"
  | "geometryBytes"
  | "textureBytes"
> => {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Map<string, Texture>();
  let triangles = 0;
  let vertices = 0;
  for (const primitive of model.primitives) {
    const { geometry } = primitive;
    const positions = geometry.attributes.position?.count ?? 0;
    triangles += (geometry.index?.count ?? positions) / 3;
    vertices += positions;
    geometries.add(geometry);
    for (const material of [primitive.material].flat()) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (isTexture(value)) {
          textures.set(value.source.uuid, value);
        }
      }
    }
  }
  let largestTexture = 0;
  let textureBytes = 0;
  for (const texture of textures.values()) {
    const { width = 0, height = 0 } = texture.image as {
      width?: number;
      height?: number;
    };
    largestTexture = Math.max(largestTexture, width, height);
    textureBytes += textureBytesOf(texture);
  }
  let geometryBytes = 0;
  for (const geometry of geometries) {
    geometryBytes += geometryBytesOf(geometry);
  }
  const extent = model.box.getSize(new Vector3());
  return {
    extent: [extent.x, extent.y, extent.z],
    triangles: Math.round(triangles),
    vertices,
    primitives: model.primitives.length,
    materials: materials.size,
    textures: textures.size,
    largestTexture,
    geometryBytes,
    textureBytes,
  };
};

const declaredBytes = async (url: string): Promise<number | null> => {
  try {
    const response = await fetch(url, { method: "HEAD" });
    const length = Number(response.headers.get("content-length"));
    return response.ok && length > 0 ? length : null;
  } catch {
    return null;
  }
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

const loadModel = async (
  viewer: Viewer,
  name: string,
  url: string,
): Promise<{ report: ModelReport; model: LoadedModel | null }> => {
  const empty = {
    extent: [0, 0, 0] as [number, number, number],
    triangles: 0,
    vertices: 0,
    primitives: 0,
    materials: 0,
    textures: 0,
    largestTexture: 0,
    geometryBytes: 0,
    textureBytes: 0,
  };
  const bytes = await declaredBytes(url);
  const started = performance.now();
  let data: ArrayBuffer;
  try {
    data = await viewer.fetchGlb(url);
  } catch (error) {
    return {
      model: null,
      report: {
        name,
        url,
        bytes,
        failure: { step: "fetch", message: messageOf(error) },
        fetchMs: performance.now() - started,
        parseMs: null,
        ...empty,
      },
    };
  }
  const fetched = performance.now();
  try {
    const model = await viewer.parseModel(data);
    return {
      model,
      report: {
        name,
        url,
        bytes,
        failure: null,
        fetchMs: fetched - started,
        parseMs: performance.now() - fetched,
        ...describeModel(model),
      },
    };
  } catch (error) {
    return {
      model: null,
      report: {
        name,
        url,
        bytes,
        failure: { step: "parse", message: messageOf(error) },
        fetchMs: fetched - started,
        parseMs: performance.now() - fetched,
        ...empty,
      },
    };
  }
};

const countPlacements = (nodes: readonly SceneNode[]): number =>
  nodes.reduce(
    (total, node) =>
      total +
      (node.kind === "model"
        ? 1
        : node.kind === "group"
          ? countPlacements(node.children)
          : 0),
    0,
  );

export const measure = async (
  viewer: Viewer,
  target: HTMLCanvasElement,
  description: SceneDescription,
  settings: Settings,
): Promise<Report> => {
  const scene: VisualizerScene = {
    options: {
      navigation: "orbit",
      projection: "perspective",
      camera: description.camera,
      target: description.target,
    },
    nodes: description.nodes,
  };
  const models = new Map(Object.entries(description.models));
  const frameOf = (
    modelStates: SceneFrame["modelStates"],
    yaw: number,
  ): SceneFrame => ({
    scene,
    models,
    modelStates,
    orbit: { yaw, pitch: 0, zoom: 1 },
    size: settings.size,
    pixelRatio: settings.pixelRatio,
  });

  const setupStarted = performance.now();
  viewer.drawScene(target, {
    ...frameOf(new Map(), 0),
    scene: { ...scene, nodes: [] },
  });
  const stage = viewer.stage();
  if (!stage) {
    throw new Error("The renderer made no stage.");
  }
  const gl = stage.renderer.getContext();
  const pixel = new Uint8Array(4);
  /**
   * A draw returns once its commands are queued, and Chrome's `finish` does
   * not wait for them either. Reading a pixel back does: the answer exists
   * only once the graphics card has drawn the frame.
   */
  const waitForGraphicsCard = () => {
    const context = viewer.stage()?.renderer.getContext();
    context?.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, pixel);
  };
  waitForGraphicsCard();
  const stageSetupMs = performance.now() - setupStarted;
  viewer.onStageReady?.(stage);
  const debug = gl.getExtension("WEBGL_debug_renderer_info");

  const heapStart = jsHeap();
  const loadStarted = performance.now();
  const loaded = await Promise.all(
    [...models].map(async ([name, url]) => loadModel(viewer, name, url)),
  );
  const loadMs = performance.now() - loadStarted;
  const heapLoaded = jsHeap();

  const modelStates: SceneFrame["modelStates"] = new Map(
    loaded.flatMap(({ report, model }) =>
      model ? [[report.url, { status: "ready", model }] as const] : [],
    ),
  );
  const report: Report = {
    settings,
    environment: {
      userAgent: navigator.userAgent,
      webglRenderer: String(
        debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "unknown",
      ),
      webglVendor: String(
        debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : "unknown",
      ),
      hardwareConcurrency: navigator.hardwareConcurrency,
      maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
    },
    stageSetupMs,
    models: loaded.map((entry) => entry.report),
    loadMs,
    placements: countPlacements(description.nodes),
    firstDraw: null,
    frame: null,
    draw: null,
    coverage: null,
    contexts: viewer.contexts(),
    jsHeapBytes: null,
  };
  // A scene none of whose models loaded would time a draw of placeholders.
  if (models.size > 0 && modelStates.size === 0) {
    return report;
  }

  const timeDraw = (yaw: number) => {
    const started = performance.now();
    viewer.drawScene(target, frameOf(modelStates, yaw));
    const called = performance.now();
    waitForGraphicsCard();
    return {
      callMs: called - started,
      finishedMs: performance.now() - started,
    };
  };

  report.firstDraw = timeDraw(0);
  const { render } = stage.renderer.info;
  report.frame = { drawCalls: render.calls, triangles: render.triangles };

  const draws = Array.from({ length: settings.draws }, (_, index) =>
    timeDraw((index + 1) * 0.02),
  );
  report.draw = {
    call: spreadOf(draws.map((draw) => draw.callMs)),
    finished: spreadOf(draws.map((draw) => draw.finishedMs)),
  };

  viewer.drawScene(target, frameOf(modelStates, 0));
  const pixels = target
    .getContext("2d")
    ?.getImageData(0, 0, target.width, target.height).data;
  if (pixels) {
    let covered = 0;
    for (let index = 3; index < pixels.length; index += 4) {
      if (pixels[index] !== 0) {
        covered++;
      }
    }
    report.coverage = covered / (pixels.length / 4);
  }
  report.contexts = viewer.contexts();
  report.jsHeapBytes = {
    start: heapStart,
    loaded: heapLoaded,
    drawn: jsHeap(),
  };
  return report;
};
