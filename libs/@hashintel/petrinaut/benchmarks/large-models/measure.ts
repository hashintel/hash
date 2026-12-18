/**
 * Loads the models of one scene through the viewer's model store, draws the
 * scene through the viewer's renderer, and reports what each step took.
 */
import { Vector3 } from "three";

import type {
  LoadedModel,
  ModelState,
  ModelStates,
  modelStore,
} from "../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/model-store";
import type {
  drawScene,
  SceneFrame,
} from "../../src/ui/visualizer/place-state-visualization/render-visualizer-hir/visualizer-scene/scene-renderer";
import type {
  SceneNode,
  SceneVector,
  VisualizerScene,
} from "@hashintel/petrinaut-core";
import type { BufferGeometry, Texture, WebGLRenderer } from "three";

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

type ModelContents = {
  /** The sides of the box around the model, in the units of its file. */
  extent: [x: number, y: number, z: number];
  triangles: number;
  /** Meshes after flattening: each is one draw call, however many copies are drawn. */
  primitives: number;
  textures: number;
  /** The side of the largest texture, in pixels. */
  largestTexture: number;
  /** Vertex and index data as the graphics card holds it. */
  geometryBytes: number;
  /** Textures as the graphics card holds them, with their mipmaps. */
  textureBytes: number;
};

/** One model of the scene, with its contents when it loaded. */
export type ModelReport = Partial<ModelContents> & {
  name: string;
  url: string;
  /** The size of the file, as its host declares it. */
  bytes: number | null;
  /** The message the viewer shows for a file it did not load. */
  failure: string | null;
};

export type Report = {
  settings: Settings;
  environment: { userAgent: string; webglRenderer: string };
  models: ModelReport[];
  /** From the first request to the last model loaded or refused, all models at once. */
  loadMs: number;
  /** The first frame with the models, which uploads every buffer and texture and compiles the shaders. */
  firstDrawMs: number | null;
  /** One frame as the renderer counts it. */
  frame: { drawCalls: number; triangles: number } | null;
  /** The median call that draws a frame, and the same call until the graphics card is done. */
  draw: { callMs: number; finishedMs: number } | null;
  /** The share of the picture the models cover: zero means nothing was drawn. */
  coverage: number | null;
};

export type Viewer = {
  modelStore: typeof modelStore;
  drawScene: typeof drawScene;
  /** The viewer's renderer, once the first frame has made it. */
  renderer: () => WebGLRenderer | null;
};

const median = (values: number[]): number =>
  [...values].sort((left, right) => left - right)[
    Math.floor(values.length / 2)
  ] ?? 0;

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

const describeModel = (model: LoadedModel): ModelContents => {
  const geometries = new Set<BufferGeometry>();
  const textures = new Map<string, Texture>();
  let triangles = 0;
  for (const { geometry, material } of model.primitives) {
    triangles +=
      (geometry.index?.count ?? geometry.attributes.position?.count ?? 0) / 3;
    geometries.add(geometry);
    for (const part of [material].flat()) {
      for (const value of Object.values(part)) {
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
    primitives: model.primitives.length,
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

/**
 * Asks the model store for every file, as a scene's canvas does, and waits
 * until none is still loading.
 */
const loadModels = async (
  store: Viewer["modelStore"],
  urls: string[],
): Promise<ModelStates> =>
  new Promise((resolve) => {
    const resolveWhenLoaded = () => {
      const states = store.getSnapshot();
      if (urls.every((url) => states.get(url)?.status !== "loading")) {
        resolve(states);
      }
    };
    store.subscribe(resolveWhenLoaded);
    for (const url of urls) {
      store.request(url);
    }
    resolveWhenLoaded();
  });

const reportModel = async (
  name: string,
  url: string,
  state: ModelState | undefined,
): Promise<ModelReport> => {
  const bytes = await declaredBytes(url);
  if (state?.status === "ready") {
    return { name, url, bytes, failure: null, ...describeModel(state.model) };
  }
  // The harness serves its models itself, so only a scene that names another
  // host is left waiting for it to be allowed.
  const failure =
    state?.status === "failed" ? state.message : "The file is on another host.";
  return { name, url, bytes, failure };
};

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

  // The first frame, of an empty scene, makes the renderer's stage.
  viewer.drawScene(target, {
    ...frameOf(new Map(), 0),
    scene: { ...scene, nodes: [] },
  });
  const renderer = viewer.renderer();
  if (!renderer) {
    throw new Error("The viewer made no renderer.");
  }
  const gl = renderer.getContext();
  const pixel = new Uint8Array(4);
  /**
   * A draw returns once its commands are queued, and Chrome's `finish` does
   * not wait for them either. Reading a pixel back does: the answer exists
   * only once the graphics card has drawn the frame.
   */
  const waitForGraphicsCard = () =>
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  // What setting up the stage left queued is not charged to the first draw.
  waitForGraphicsCard();

  const loadStarted = performance.now();
  const modelStates = await loadModels(viewer.modelStore, [...models.values()]);
  const loadMs = performance.now() - loadStarted;

  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const report: Report = {
    settings,
    environment: {
      userAgent: navigator.userAgent,
      webglRenderer: String(
        debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : "unknown",
      ),
    },
    models: await Promise.all(
      [...models].map(async ([name, url]) =>
        reportModel(name, url, modelStates.get(url)),
      ),
    ),
    loadMs,
    firstDrawMs: null,
    frame: null,
    draw: null,
    coverage: null,
  };
  // A scene none of whose models loaded would time a draw of placeholders.
  if (models.size > 0 && report.models.every((model) => model.failure)) {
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

  report.firstDrawMs = timeDraw(0).finishedMs;
  const { render } = renderer.info;
  report.frame = { drawCalls: render.calls, triangles: render.triangles };

  const draws = Array.from({ length: settings.draws }, (_, index) =>
    timeDraw((index + 1) * 0.02),
  );
  report.draw = {
    callMs: median(draws.map((draw) => draw.callMs)),
    finishedMs: median(draws.map((draw) => draw.finishedMs)),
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
  return report;
};
