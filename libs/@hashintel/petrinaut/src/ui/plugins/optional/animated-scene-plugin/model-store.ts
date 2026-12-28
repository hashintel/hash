/**
 * The models scenes draw, loaded once per URL and shared by every open scene.
 *
 * A model's file is on another host more often than not, and fetching it
 * tells that host that someone opened this document. So a file on the host
 * that serves the editor, or inside a `data:` URL, loads at once, and any
 * other waits until the person allows its host, once for the session.
 *
 * A model stays for as long as a picture asks for it, and its memory is given
 * back with the last of them. The models of every open picture share one
 * amount of memory, and a file that needs more than is left is not loaded.
 */
import {
  AnimationClip,
  Box3,
  LoadingManager,
  Matrix4,
  Texture,
  Vector3,
} from "three";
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

/** The most memory the models of every open picture take together. */
export const maxModelsMemory = 512 * 1024 * 1024;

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

/** A file some picture asks for. */
type ModelFile = {
  /** One signal for each picture that asks for the file, aborted when it no longer does. */
  askers: Set<AbortSignal>;
  /** Aborts when no picture asks for the file any more. */
  unasked: AbortController;
};

const states = new Map<string, ModelState>();
const files = new Map<string, ModelFile>();
/** The bytes each file takes, from its first byte until its model is disposed of. */
const inMemory = new Map<ModelFile, number>();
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
// A model is drawn at rest, so nothing is made of the file's animations.
const loader = new GLTFLoader(manager).register(() => ({
  name: "at-rest",
  loadAnimation: () => Promise.resolve(new AnimationClip()),
}));

const isMesh = (object: Object3D): object is Mesh =>
  (object as Partial<Mesh>).isMesh === true;

const parseModel = async (data: ArrayBuffer): Promise<LoadedModel> => {
  const { scene } = await loader.parseAsync(data, "");
  scene.updateMatrixWorld(true);
  const primitives: ModelPrimitive[] = [];
  let vertexCount = 0;
  scene.traverse((object) => {
    if (isMesh(object)) {
      const { index, attributes, morphAttributes } = object.geometry;
      // The other shapes of the mesh, which only an animation shows.
      delete morphAttributes.position;
      delete morphAttributes.normal;
      delete morphAttributes.color;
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

/** Gives back what `model` takes in memory and on the graphics card. */
const disposeModel = ({ primitives }: LoadedModel): void => {
  for (const { geometry, material } of primitives) {
    geometry.dispose();
    for (const surface of [material].flat()) {
      for (const value of Object.values(surface) as unknown[]) {
        if (value instanceof Texture) {
          value.dispose();
          // The pixels themselves, which the texture leaves to its owner.
          (value.source.data as Partial<ImageBitmap> | null)?.close?.();
        }
      }
      surface.dispose();
    }
  }
};

/** Counts `bytes` as what `file` takes. Throws when the open pictures have no room for them. */
const reserve = (file: ModelFile, bytes: number): void => {
  let others = 0;
  for (const [other, taken] of inMemory) {
    others += other === file ? 0 : taken;
  }
  // Written so that an amount that is not a number is refused as well.
  if (!(others + bytes <= maxModelsMemory)) {
    throw new Error(
      "The models of the open pictures need more than 512 MB of memory, the most they can take.",
    );
  }
  inMemory.set(file, bytes);
};

const load = async (url: string, file: ModelFile): Promise<void> => {
  const { signal } = file.unasked;
  setState(url, { status: "loading" });
  try {
    const data = await fetchGlb(new URL(url, document.baseURI).href, {
      signal,
      reserve: (bytes) => reserve(file, bytes),
    });
    const model = await parseModel(data);
    if (signal.aborted) {
      disposeModel(model);
      inMemory.delete(file);
    } else {
      setState(url, { status: "ready", model });
    }
  } catch (error) {
    inMemory.delete(file);
    if (!signal.aborted) {
      setState(url, {
        status: "failed",
        message:
          error instanceof Error
            ? error.message
            : "The file could not be read.",
      });
    }
  }
};

/** Lets go of a file no picture asks for. One still on its way gives its memory back when it stops. */
const release = (url: string, file: ModelFile): void => {
  const state = states.get(url);
  files.delete(url);
  states.delete(url);
  file.unasked.abort();
  if (state?.status === "ready") {
    disposeModel(state.model);
    inMemory.delete(file);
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
  /** Asks for a file until `signal` aborts. A file already asked for is not loaded again. */
  request: (url: string, signal: AbortSignal): void => {
    const asked = files.get(url);
    const file = asked ?? {
      askers: new Set(),
      unasked: new AbortController(),
    };
    if (signal.aborted || file.askers.has(signal)) {
      return;
    }
    file.askers.add(signal);
    signal.addEventListener(
      "abort",
      () => {
        file.askers.delete(signal);
        if (file.askers.size === 0) {
          release(url, file);
        }
      },
      { once: true },
    );
    if (!asked) {
      files.set(url, file);
      const host = hostToAllow(url);
      if (host === null) {
        void load(url, file);
      } else {
        setState(url, { status: "blocked", host });
      }
    }
  },
  /** Lets every file on `host` load, for as long as the page is open. */
  allowHost: (host: string): void => {
    allowedHosts.add(host);
    for (const [url, file] of files) {
      const state = states.get(url);
      if (state?.status === "blocked" && state.host === host) {
        void load(url, file);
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
