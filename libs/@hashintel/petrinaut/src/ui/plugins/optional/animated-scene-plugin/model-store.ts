/**
 * The models scenes draw, loaded once per URL and shared by every scene.
 *
 * A model's file is on another host more often than not, and fetching it
 * tells that host that someone opened this document. So a file on the host
 * that serves the editor, or inside a `data:` URL, loads at once, and any
 * other waits until the person allows its host, once for the session.
 *
 * The files outlive the pictures that asked for them, so the store is the
 * module's own.
 */
import { Box3, LoadingManager, Matrix4, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { fetchGlb } from "./read-glb";

import type { ModelDraw } from "./draw-list";
import type { SceneModels } from "./scene";
import type { BufferGeometry, Material, Mesh, Object3D } from "three";

/** One mesh of a model, with the matrix that places it in the model. */
export type ModelPrimitive = {
  geometry: BufferGeometry;
  material: Material | Material[];
  matrix: Matrix4;
};

/**
 * A model as it is drawn: its meshes flattened out of the file's own tree,
 * so that many copies of the model are a few instanced draws.
 */
export type LoadedModel = {
  primitives: readonly ModelPrimitive[];
  /** The corners the graphics card goes through to draw the model once. */
  vertexCount: number;
  box: Box3;
};

/** The most meshes the models of one scene are drawn with, copies included. */
const maxDrawnMeshes = 50_000;

/** The most vertices the models of one scene are drawn with, copies included. */
const maxDrawnVertices = 50_000_000;

export type ModelState =
  | { status: "loading" }
  | { status: "blocked"; host: string }
  | { status: "failed"; message: string }
  | { status: "ready"; model: LoadedModel };

/** The state of every file asked for, by its URL as the scene wrote it. */
export type ModelStates = ReadonlyMap<string, ModelState>;

const states = new Map<string, ModelState>();
const listeners = new Set<() => void>();
const allowedHosts = new Set<string>();

const setState = (url: string, state: ModelState): void => {
  states.set(url, state);
  for (const listener of listeners) {
    listener();
  }
};

// A file was checked to hold its own buffers and textures, which the loader
// reads through `blob:` URLs. Anything else it asks for is answered empty.
const manager = new LoadingManager().setURLModifier((url) =>
  /^(?:blob|data):/iu.test(url) ? url : "data:,",
);
const loader = new GLTFLoader(manager);

const isMesh = (object: Object3D): object is Mesh =>
  (object as Partial<Mesh>).isMesh === true;

const parseModel = async (data: ArrayBuffer): Promise<LoadedModel> => {
  const { scene } = await loader.parseAsync(data, "");
  scene.updateMatrixWorld(true);
  const primitives: ModelPrimitive[] = [];
  let vertexCount = 0;
  scene.traverse((object) => {
    if (isMesh(object)) {
      const { index, attributes } = object.geometry;
      vertexCount += (index ?? attributes.position)?.count ?? 0;
      primitives.push({
        geometry: object.geometry,
        material: object.material,
        matrix: object.matrixWorld.clone(),
      });
    }
  });
  if (primitives.length === 0) {
    throw new Error("The file holds no mesh.");
  }
  return { primitives, vertexCount, box: new Box3().setFromObject(scene) };
};

const load = async (url: string): Promise<void> => {
  setState(url, { status: "loading" });
  try {
    const data = await fetchGlb(new URL(url, document.baseURI).href);
    setState(url, { status: "ready", model: await parseModel(data) });
  } catch (error) {
    setState(url, {
      status: "failed",
      message:
        error instanceof Error ? error.message : "The file could not be read.",
    });
  }
};

/** The host the person must allow before `url` is fetched, or `null` when it loads freely. */
const hostToAllow = (url: string): string | null => {
  const resolved = new URL(url, document.baseURI);
  if (
    resolved.protocol === "data:" ||
    resolved.origin === window.location.origin ||
    allowedHosts.has(resolved.host)
  ) {
    return null;
  }
  return resolved.host;
};

export const modelStore = {
  /** Calls `listener` with every change, until `signal` aborts. */
  subscribe: (listener: () => void, signal: AbortSignal): void => {
    if (!signal.aborted) {
      listeners.add(listener);
      signal.addEventListener("abort", () => listeners.delete(listener), {
        once: true,
      });
    }
  },
  /** What is known now. It changes with the store: read it for each frame. */
  getStates: (): ModelStates => states,
  /** Asks for a file. Asking again for one already asked for does nothing. */
  request: (url: string): void => {
    const current = states.get(url);
    if (current && current.status !== "blocked") {
      return;
    }
    const host = hostToAllow(url);
    if (host === null) {
      void load(url);
    } else if (!current) {
      setState(url, { status: "blocked", host });
    }
  },
  /** Lets every file on `host` load, for as long as the page is open. */
  allowHost: (host: string): void => {
    allowedHosts.add(host);
    for (const [url, state] of states) {
      if (state.status === "blocked" && state.host === host) {
        void load(url);
      }
    }
  },
};

/** What a scene tells the person about its models: the hosts to allow, and the files that failed. */
export type ModelNotices = {
  blockedHosts: string[];
  failures: { name: string; message: string }[];
};

export const modelNotices = (
  models: SceneModels,
  modelStates: ModelStates,
): ModelNotices => {
  const blockedHosts = new Set<string>();
  const failures: ModelNotices["failures"] = [];
  for (const [name, url] of models) {
    const state = modelStates.get(url);
    if (state?.status === "blocked") {
      blockedHosts.add(state.host);
    } else if (state?.status === "failed") {
      failures.push({ name, message: state.message });
    }
  }
  return { blockedHosts: [...blockedHosts], failures };
};

/**
 * Whether the models of a scene take more to draw than a frame has room
 * for. A small file and a few lines of code can ask for any number of
 * copies, so it is counted before any of them is placed.
 */
export const exceedsModelBudget = (
  draws: readonly ModelDraw[],
  models: SceneModels,
  modelStates: ModelStates,
): boolean => {
  let meshes = 0;
  let vertices = 0;
  for (const { name } of draws) {
    const state = modelStates.get(models.get(name) ?? "");
    if (state?.status === "ready") {
      meshes += state.model.primitives.length;
      vertices += state.model.vertexCount;
    }
  }
  return meshes > maxDrawnMeshes || vertices > maxDrawnVertices;
};

/**
 * The matrix that fits a model to `size`: its longest side that long, its
 * middle over the origin and its base on the ground. With no size the model
 * keeps the units and the origin of its file.
 */
export const modelFit = (model: LoadedModel, size: number | null): Matrix4 => {
  const fit = new Matrix4();
  if (size === null || model.box.isEmpty()) {
    return fit;
  }
  const extent = model.box.getSize(new Vector3());
  const longest = Math.max(extent.x, extent.y, extent.z);
  if (longest === 0) {
    return fit;
  }
  const center = model.box.getCenter(new Vector3());
  const scale = size / longest;
  return fit
    .makeScale(scale, scale, scale)
    .multiply(
      new Matrix4().makeTranslation(-center.x, -model.box.min.y, -center.z),
    );
};
