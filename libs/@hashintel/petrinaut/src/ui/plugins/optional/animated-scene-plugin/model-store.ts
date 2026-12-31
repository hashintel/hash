/**
 * The models scenes draw, loaded once per URL and shared by every scene.
 *
 * A model's file is on another host more often than not, and fetching it
 * tells that host that someone opened this document. So a file on the host
 * that serves the editor, or inside a `data:` URL, loads at once, and any
 * other waits until the person allows its host, once for the session.
 *
 * That host may learn that the document was opened, and nothing of what the
 * net holds. So what it is asked for, and when, must not depend on what a scene
 * shows: a scene asks for all of its files there at once, they load in slots of
 * their own, one that finds no room is not fetched again, and all go when the
 * last picture using them ends.
 *
 * Any other loaded model outlives the pictures that use it while memory allows,
 * and by a minute the last picture of all, so switching between views of a net
 * loads nothing twice. Only the permission outlives that.
 */
import { Box3, LoadingManager, Matrix4, Texture, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { fetchGlb, maxDecodedBytes } from "./read-glb";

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
  | { status: "ready"; model: LoadedModel; bytes: number };

/** The state of every file asked for, by its URL as the scene wrote it. */
export type ModelStates = ReadonlyMap<string, ModelState>;

const states = new Map<string, ModelState>();
const consumers = new Map<string, Set<() => void>>();
const pending = new Map<string, AbortController>();
const allowedHosts = new Set<string>();
// Zero for a first load. A retry waits for its last estimate to fit, without
// holding the file in memory. The fresh response is checked again before parsing.
const queued = new Map<string, number>();
/** Local loads hold a slot through parsing; external slots cover only fetching. */
const maxConcurrentLoads = 2;
const activeLoads = { here: 0, elsewhere: 0 };
let reservedBytes = 0;

const setState = (url: string, state: ModelState): void => {
  states.set(url, state);
  for (const listener of consumers.get(url) ?? []) {
    listener();
  }
};

// A file was checked to hold its own buffers and textures, which the loader
// reads through `blob:` URLs. Anything else it asks for is answered empty.
const manager = new LoadingManager().setURLModifier((url) =>
  /^(?:blob|data):/iu.test(url) ? url : "data:,",
);
// GLTFLoader revokes embedded texture URLs only on successful decode.
// A failed texture can still leave the rest of the model ready to draw.
manager.onError = (url) => {
  if (url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
};
const loader = new GLTFLoader(manager);

const isMesh = (object: Object3D): object is Mesh =>
  (object as Partial<Mesh>).isMesh === true;

/**
 * Whether the file of a model keeps a part for realistic materials, such as
 * bolts and seams, with `"extras": { "realisticOnly": true }` on its material.
 */
export const isRealisticOnly = (
  material: ModelPrimitive["material"],
): boolean =>
  [material].flat().every(({ userData }) => userData.realisticOnly === true);

/** What is drawn at times only has no say in the size or place of a model. */
const boxAround = (
  scene: Object3D,
  primitives: readonly ModelPrimitive[],
): Box3 => {
  const lasting = primitives.filter(
    ({ material }) => !isRealisticOnly(material),
  );
  if (lasting.length === 0 || lasting.length === primitives.length) {
    return new Box3().setFromObject(scene);
  }
  const box = new Box3();
  for (const { geometry, matrix } of lasting) {
    // The loader reads the bounds from the file. Many parts can share one long
    // list of vertices, so going through it again for each can hold the page up.
    if (!geometry.boundingBox) {
      geometry.computeBoundingBox();
    }
    if (geometry.boundingBox) {
      box.union(geometry.boundingBox.clone().applyMatrix4(matrix));
    }
  }
  return box;
};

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
  return { primitives, vertexCount, box: boxAround(scene, primitives) };
};

const disposeModel = ({ primitives }: LoadedModel): void => {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const images = new Set<ImageBitmap>();
  for (const { geometry, material } of primitives) {
    geometries.add(geometry);
    for (const part of Array.isArray(material) ? material : [material]) {
      materials.add(part);
    }
  }
  for (const geometry of geometries) {
    geometry.dispose();
  }
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof Texture) {
        textures.add(value);
      }
    }
    material.dispose();
  }
  for (const texture of textures) {
    if (
      typeof ImageBitmap !== "undefined" &&
      texture.image instanceof ImageBitmap
    ) {
      images.add(texture.image);
    }
    texture.dispose();
  }
  for (const image of images) {
    image.close();
  }
};

/** The host of `url` when it is another site's, or `null`. Throws for a URL that is invalid on this page. */
const otherHost = (url: string): string | null => {
  if (/^\s*data:/iu.test(url)) {
    return null;
  }
  const { origin, host } = new URL(url, document.baseURI);
  return origin === window.location.origin ? null : host;
};

export const isOnOtherSite = (url: string): boolean => {
  try {
    return otherHost(url) !== null;
  } catch {
    return false;
  }
};

/** The files each picture asks for now. It can keep others that it asked for before. */
const shown = new Map<() => void, ReadonlySet<string>>();

const isShown = (url: string): boolean =>
  [...shown.values()].some((urls) => urls.has(url));

/** Forgets a file: stops its load, or frees its model. */
const release = (url: string): void => {
  consumers.delete(url);
  queued.delete(url);
  pending.get(url)?.abort();
  pending.delete(url);
  const state = states.get(url);
  states.delete(url);
  if (state?.status === "ready") {
    reservedBytes -= state.bytes;
    disposeModel(state.model);
  }
};

/**
 * Lets go of a file a picture no longer uses. Once no picture uses it, a
 * loaded model stays, so that the next picture to show it, such as another
 * view of the same net, draws it without loading it again. Any other state is
 * forgotten, and so is a model from another site: how long it could stay would
 * depend on what other scenes show, and its host would see when it is gone.
 */
const letGo = (url: string): void => {
  if (states.get(url)?.status === "ready" && !isOnOtherSite(url)) {
    consumers.delete(url);
  } else {
    release(url);
  }
};

/** How long models no picture uses outlive the last picture. */
const unusedModelLifetime = 60_000;
let releaseUnused: ReturnType<typeof setTimeout> | undefined;

/**
 * The loaded models `url` may take the place of, the one out of view longest
 * first. A file on screen takes any that no picture shows; a file a picture
 * keeps out of view takes only those no picture uses.
 */
const spareModels = (url: string): { url: string; bytes: number }[] => {
  const spare = isShown(url)
    ? (other: string) => !isShown(other)
    : (other: string) => !consumers.has(other);
  return [...states].flatMap(([other, state]) =>
    state.status === "ready" && spare(other)
      ? [{ url: other, bytes: state.bytes }]
      : [],
  );
};

/** Whether `bytes` fit for `url`, in place of models it may take the place of. */
const canFit = (url: string, bytes: number): boolean =>
  bytes <=
  spareModels(url).reduce(
    (sum, spare) => sum + spare.bytes,
    maxDecodedBytes - reservedBytes,
  );

/** Puts `url` last in line to make room: it has just gone out of view. */
const touch = (url: string): void => {
  const state = states.get(url);
  if (state) {
    states.delete(url);
    states.set(url, state);
  }
};

const load = async (url: string, fetched: () => void): Promise<void> => {
  const controller = new AbortController();
  pending.set(url, controller);
  const { signal } = controller;
  let reservation = 0;
  try {
    let file: Awaited<ReturnType<typeof fetchGlb>>;
    try {
      file = await fetchGlb(new URL(url, document.baseURI).href, signal);
    } finally {
      fetched();
    }
    const { data, bytes } = file;
    signal.throwIfAborted();
    if (!canFit(url, bytes)) {
      if (isOnOtherSite(url)) {
        throw new Error(
          "There is not enough memory for it. Close other scenes or use smaller models, then open this scene again.",
        );
      }
      queued.set(url, bytes);
      throw new Error(
        "Petrinaut will try again when there is enough memory. Close another scene or use a smaller model.",
      );
    }
    for (const spare of spareModels(url)) {
      if (bytes <= maxDecodedBytes - reservedBytes) {
        break;
      }
      release(spare.url);
    }
    // Parsing cannot be cancelled. Even an abandoned parse owns its space
    // until it settles, independently of a new request for the same URL.
    reservedBytes += bytes;
    reservation = bytes;
    const model = await parseModel(data);
    if (signal.aborted) {
      disposeModel(model);
      return;
    }
    reservation = 0; // The last consumer now releases the reservation.
    setState(url, { status: "ready", model, bytes });
  } catch (error) {
    if (signal.aborted) {
      return;
    }
    setState(url, {
      status: "failed",
      message:
        error instanceof Error ? error.message : "The file could not be read.",
    });
  } finally {
    reservedBytes -= reservation;
    if (pending.get(url) === controller) {
      pending.delete(url);
    }
  }
};

const startNext = (): void => {
  for (const site of ["here", "elsewhere"] as const) {
    const next =
      activeLoads[site] < maxConcurrentLoads &&
      Array.from(queued).find(
        ([url, bytes]) =>
          isOnOtherSite(url) === (site === "elsewhere") && canFit(url, bytes),
      );
    if (next) {
      const [url, bytes] = next;
      queued.delete(url);
      activeLoads[site] += 1;
      const finished = () => {
        activeLoads[site] -= 1;
        startNext();
      };
      // Start the next external request before consulting shared decode memory
      // or starting a parse. No downloaded file waits in a staging queue: it
      // either reserves decoded memory immediately or fails without a refetch.
      // Thus fetch buffers are bounded by the slots and maxModelBytes, while
      // all in-progress parses and retained models share maxDecodedBytes.
      void load(url, site === "elsewhere" ? finished : () => {}).finally(
        site === "here" ? finished : startNext,
      );
      if (bytes > 0) {
        setState(url, { status: "loading" });
      }
    }
  }
};

const enqueue = (url: string): void => {
  queued.set(url, 0);
  setState(url, { status: "loading" });
  startNext();
};

/** The host the person must allow before `url` is fetched, or `null` when it loads freely. */
const hostToAllow = (url: string): string | null => {
  const host = otherHost(url);
  return host !== null && allowedHosts.has(host) ? null : host;
};

export const modelStore = {
  /**
   * Replace the files this picture shows, letting go of them when it ends. With
   * `keep`, the files it showed before stay, loaded or on their way, until a
   * file on screen needs their space: a model that comes and goes as the net
   * runs loads once, however short each visit is.
   */
  subscribe: (redraw: () => void, signal: AbortSignal) => {
    const listener = () => redraw();
    let current = new Set<string>();
    const update = (urls: Iterable<string>, keep: boolean) => {
      const next = new Set(urls);
      const kept = new Set(next);
      const before = shown.get(listener);
      shown.set(listener, next);
      for (const url of current) {
        if (next.has(url)) {
          continue;
        }
        const users = consumers.get(url);
        if (!users?.has(listener)) {
          continue; // It made room for another file.
        }
        // One that was hidden already keeps its place in line.
        if (before?.has(url) && !isShown(url)) {
          touch(url);
        }
        const status = states.get(url)?.status;
        if (keep && (status === "loading" || status === "ready")) {
          kept.add(url);
          continue;
        }
        users.delete(listener);
        if (users.size === 0) {
          letGo(url);
        }
      }
      current = kept;
      // Remove all abandoned requests before waking a waiting model.
      startNext();
      for (const url of next) {
        const users = consumers.get(url);
        if (users) {
          users.add(listener);
          continue;
        }
        consumers.set(url, new Set([listener]));
        if (states.get(url)?.status === "ready") {
          continue;
        }
        let host: string | null;
        try {
          host = hostToAllow(url);
        } catch {
          setState(url, {
            status: "failed",
            message: "The URL is invalid on this page.",
          });
          continue;
        }
        if (host === null) {
          enqueue(url);
        } else {
          setState(url, { status: "blocked", host });
        }
      }
    };
    // A picture that ended before it began shows nothing, and never ends again.
    if (!signal.aborted) {
      clearTimeout(releaseUnused);
    }
    signal.addEventListener(
      "abort",
      () => {
        update([], false);
        shown.delete(listener);
        if (shown.size === 0) {
          clearTimeout(releaseUnused);
          releaseUnused = setTimeout(() => {
            for (const url of states.keys()) {
              if (!consumers.has(url)) {
                release(url);
              }
            }
          }, unusedModelLifetime);
        }
      },
      { once: true },
    );
    return (urls: Iterable<string>, keep = false) => {
      if (!signal.aborted) {
        update(urls, keep);
      }
    };
  },
  /** What is known now. It changes with the store: read it for each frame. */
  getStates: (): ModelStates => states,
  /** Lets every file on `host` load, for as long as the page is open. */
  allowHost: (host: string): void => {
    allowedHosts.add(host);
    for (const [url, state] of states) {
      if (state.status === "blocked" && state.host === host) {
        enqueue(url);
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
