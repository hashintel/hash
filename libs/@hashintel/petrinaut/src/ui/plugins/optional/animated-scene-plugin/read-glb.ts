/**
 * Fetches the file of a model and checks that it is a binary glTF that
 * holds everything it needs.
 *
 * A model is the one thing a visualizer loads from outside the document, so
 * the request says as little as it can: no cookies and no referrer. A file
 * that names further files is refused, so loading a model reaches the one
 * URL the scene declares and no other.
 */

import { itemAt, modelMemory, statedAmount } from "./model-memory";

import type { GltfJson } from "./model-memory";

/** The largest file a scene loads. */
export const maxModelBytes = 16 * 1024 * 1024;

/**
 * The most meshes one file places. A file can place one small mesh any
 * number of times, so its size alone does not bound them.
 */
export const maxModelMeshes = 5_000;

const glbMagic = 0x46546c67;
const jsonChunk = 0x4e4f534a;
const binaryChunk = 0x004e4942;
const headerBytes = 12;
const chunkHeaderBytes = 8;

/** The extensions that need a decoder the editor does not ship. */
const unsupportedExtensions: Readonly<Record<string, string>> = {
  KHR_draco_mesh_compression: "Draco",
  EXT_meshopt_compression: "Meshopt",
  KHR_texture_basisu: "Basis Universal",
};

const megabytes = (bytes: number): string =>
  `${(bytes / (1024 * 1024)).toFixed(0)} MB`;

const tooLarge = (): Error =>
  new Error(
    `The file is larger than ${megabytes(maxModelBytes)}, the most a scene loads.`,
  );

const incomplete = (): Error =>
  new Error("The file is not a complete binary glTF.");

/** The times a node places its mesh: once, or once for each copy it lists. */
const countCopies = (
  { extensions }: NonNullable<GltfJson["nodes"]>[number],
  { accessors }: GltfJson,
): number => {
  const listed = extensions?.EXT_mesh_gpu_instancing?.attributes ?? {};
  return Object.values(listed).reduce<number>(
    (most, position) =>
      Math.max(most, statedAmount(itemAt(accessors, position)?.count)),
    1,
  );
};

/** The meshes the file places: one for each part of the mesh of each node. */
const countMeshes = (json: GltfJson): number => {
  let count = 0;
  for (const node of json.nodes ?? []) {
    if (node.mesh !== undefined) {
      const parts = itemAt(json.meshes, node.mesh)?.primitives?.length ?? 0;
      count += parts * countCopies(node, json);
    }
  }
  return count;
};

/**
 * The two parts of the file: what it says of itself, and its binary part.
 *
 * The loader takes the last of several parts of a kind. A file with more
 * than one of each is refused, so what is checked is what is loaded.
 */
const readParts = (data: ArrayBuffer): { json: GltfJson; body: Uint8Array } => {
  const view = new DataView(data);
  const end = view.getUint32(8, true);
  if (end > data.byteLength) {
    throw incomplete();
  }
  const parts: { kind: number; bytes: Uint8Array }[] = [];
  for (let start = headerBytes; start < end;) {
    const contents = start + chunkHeaderBytes;
    if (contents > end) {
      throw incomplete();
    }
    const length = view.getUint32(start, true);
    if (contents + length > end) {
      throw incomplete();
    }
    parts.push({
      kind: view.getUint32(start + 4, true),
      bytes: new Uint8Array(data, contents, length),
    });
    start = contents + length;
  }
  const [first, second] = parts;
  if (
    first?.kind !== jsonChunk ||
    (second && second.kind !== binaryChunk) ||
    parts.length > 2
  ) {
    throw incomplete();
  }
  try {
    return {
      json: JSON.parse(new TextDecoder().decode(first.bytes)) as GltfJson,
      body: second?.bytes ?? new Uint8Array(),
    };
  } catch {
    throw incomplete();
  }
};

/**
 * The bytes the model in `data` takes once it is loaded. Throws, with a
 * message for the person looking at the scene, unless `data` is a binary
 * glTF that holds all it needs.
 */
export const checkGlb = (data: ArrayBuffer): number => {
  if (data.byteLength > maxModelBytes) {
    throw tooLarge();
  }
  const view = new DataView(data);
  if (
    data.byteLength < headerBytes + chunkHeaderBytes ||
    view.getUint32(0, true) !== glbMagic
  ) {
    throw new Error("The file is not a binary glTF (.glb).");
  }
  if (view.getUint32(4, true) !== 2) {
    throw new Error("Only version 2 of glTF is supported.");
  }
  const { json, body } = readParts(data);

  for (const { uri } of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    if (uri !== undefined) {
      throw new Error(
        "The file refers to other files. A model must hold its meshes and textures itself.",
      );
    }
  }
  // Written so that a count that is not a number is refused as well.
  if (!(countMeshes(json) <= maxModelMeshes)) {
    throw new Error(
      `The file places more than ${maxModelMeshes.toLocaleString("en-US")} meshes, the most a model can have.`,
    );
  }
  for (const extension of json.extensionsRequired ?? []) {
    const compression =
      typeof extension === "string"
        ? unsupportedExtensions[extension]
        : undefined;
    if (compression !== undefined) {
      throw new Error(
        `The file is compressed with ${compression}, which is not supported yet.`,
      );
    }
  }
  return modelMemory(json, body);
};

/** Takes room for a file and for what is made of it. Throws when there is none. */
export type Reserve = (bytes: number) => void;

/**
 * The body of `response`, read no further than the largest file a scene
 * loads: a host need not say how long its answer is, or say it truly.
 */
const readBody = async (
  response: Response,
  reserve: Reserve,
): Promise<ArrayBuffer> => {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  const reader = response.body?.getReader();
  try {
    for (
      let part = await reader?.read();
      part?.value;
      part = await reader?.read()
    ) {
      length += part.value.byteLength;
      if (length > maxModelBytes) {
        throw tooLarge();
      }
      reserve(length);
      parts.push(part.value);
    }
  } catch (error) {
    await reader?.cancel();
    throw error;
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    body.set(part, offset);
    offset += part.byteLength;
  }
  return body.buffer;
};

/**
 * Fetches the file of a model, until `signal` aborts, and checks it.
 * `reserve` is told the bytes to make room for: those of the file while it
 * arrives, then those of the model as well.
 */
export const fetchGlb = async (
  url: string,
  { signal, reserve }: { signal: AbortSignal; reserve: Reserve },
): Promise<ArrayBuffer> => {
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
    });
  } catch {
    throw new Error(
      "The file could not be fetched. Its host may not allow other sites to read it.",
    );
  }
  if (!response.ok) {
    throw new Error(`The host answered ${response.status}.`);
  }
  const data = await readBody(response, reserve);
  reserve(data.byteLength + checkGlb(data));
  return data;
};
