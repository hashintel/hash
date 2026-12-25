/**
 * Fetches the file of a model and checks that it is a binary glTF that
 * holds everything it needs.
 *
 * A model is the one thing a visualizer loads from outside the document, so
 * the request says as little as it can: no cookies and no referrer. A file
 * that names further files is refused, so loading a model reaches the one
 * URL the scene declares and no other.
 */

/** The largest file a scene loads. */
export const maxModelBytes = 16 * 1024 * 1024;

/** Shared by all files being parsed or held by open pictures. */
export const maxDecodedBytes = 64 * 1024 * 1024;

/**
 * The most meshes one file places. A file can place one small mesh any
 * number of times, so its size alone does not bound them.
 */
export const maxModelMeshes = 5_000;

/**
 * The most values a file declares without holding them. The loader makes
 * room for each, whatever the size of the file.
 */
const maxDeclaredValues = 4_000_000;

const glbMagic = 0x46546c67;
const jsonChunk = 0x4e4f534a;
const headerBytes = 12;
const chunkHeaderBytes = 8;

/** The extensions that need a decoder the editor does not ship. */
const unsupportedExtensions: Readonly<Record<string, string>> = {
  KHR_draco_mesh_compression: "Draco",
  EXT_meshopt_compression: "Meshopt",
  KHR_texture_basisu: "Basis Universal",
};

type GltfJson = {
  bufferViews?: {
    byteLength: number;
    byteOffset?: number;
    byteStride?: number;
  }[];
  accessors?: {
    bufferView?: number;
    count: number;
    sparse?: { count: number };
    componentType: number;
    type: string;
  }[];
  meshes?: { primitives?: unknown[] }[];
  nodes?: { mesh?: unknown; extensions?: Record<string, unknown> }[];
  extensionsUsed?: unknown[];
  buffers?: { uri?: unknown }[];
  images?: { uri?: unknown }[];
  extensionsRequired?: unknown[];
};

const megabytes = (bytes: number): string =>
  `${(bytes / (1024 * 1024)).toFixed(0)} MB`;

const tooLarge = (): Error =>
  new Error(
    `The file is larger than ${megabytes(maxModelBytes)}, the most a scene loads.`,
  );

/** The meshes the file places: one for each part of the mesh of each node. */
const countMeshes = ({ meshes = [], nodes = [] }: GltfJson): number => {
  let count = 0;
  for (const { mesh } of nodes) {
    if (typeof mesh === "number") {
      count += meshes[mesh]?.primitives?.length ?? 0;
    }
  }
  return count;
};

const components = new Map([
  ["SCALAR", 1],
  ["VEC2", 2],
  ["VEC3", 3],
  ["VEC4", 4],
  ["MAT2", 4],
  ["MAT3", 9],
  ["MAT4", 16],
]);
const componentBytes = new Map([
  [5120, 1],
  [5121, 1],
  [5122, 2],
  [5123, 2],
  [5125, 4],
  [5126, 4],
]);

/** The loader slices each buffer view. Charge each accessor at full width too:
 * a missing view allocates zeroes and a sparse patch copies the entire array. */
const decodedBytes = ({
  accessors = [],
  bufferViews = [],
}: GltfJson): number => {
  let bytes = 0;
  for (const { byteLength, byteOffset = 0, byteStride = 0 } of bufferViews) {
    if (
      !Number.isSafeInteger(byteLength) ||
      byteLength < 0 ||
      !Number.isSafeInteger(byteOffset) ||
      byteOffset < 0 ||
      !Number.isSafeInteger(byteStride) ||
      byteStride < 0
    ) {
      throw new Error("The file has an invalid buffer view.");
    }
    bytes += byteLength;
  }
  let values = 0;
  for (const { bufferView, count, sparse, type, componentType } of accessors) {
    if (bufferView === undefined || sparse !== undefined) {
      values += count;
      if (values > maxDeclaredValues) {
        throw new Error("The file declares more values than it holds.");
      }
    }
    const width = components.get(type);
    const size = componentBytes.get(componentType);
    if (
      !width ||
      !size ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      (sparse !== undefined &&
        (!Number.isSafeInteger(sparse.count) ||
          sparse.count < 1 ||
          sparse.count > count))
    ) {
      throw new Error("The file has an invalid accessor.");
    }
    const stride =
      bufferView === undefined ? 0 : (bufferViews[bufferView]?.byteStride ?? 0);
    bytes += count * Math.max(width * size, stride);
  }
  return bytes;
};

/** Check the file and return the bytes to reserve before handing it to Three.js. */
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
  const jsonLength = view.getUint32(headerBytes, true);
  const jsonStart = headerBytes + chunkHeaderBytes;
  if (
    view.getUint32(8, true) !== data.byteLength ||
    view.getUint32(headerBytes + 4, true) !== jsonChunk ||
    jsonStart + jsonLength > data.byteLength
  ) {
    throw new Error("The file is not a complete binary glTF.");
  }
  // Three.js uses the last JSON chunk. It must read the one we check here.
  let offset = jsonStart + jsonLength;
  while (offset < data.byteLength) {
    if (
      offset + chunkHeaderBytes > data.byteLength ||
      offset + chunkHeaderBytes + view.getUint32(offset, true) > data.byteLength
    ) {
      throw new Error("The file is not a complete binary glTF.");
    }
    if (view.getUint32(offset + 4, true) === jsonChunk) {
      throw new Error("A binary glTF must have only one JSON chunk.");
    }
    offset += chunkHeaderBytes + view.getUint32(offset, true);
  }

  let json: GltfJson;
  try {
    json = JSON.parse(
      new TextDecoder().decode(new Uint8Array(data, jsonStart, jsonLength)),
    ) as GltfJson;
  } catch {
    throw new Error("The file is not a complete binary glTF.");
  }

  for (const resource of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    const { uri } = resource;
    if (
      uri !== undefined &&
      !(typeof uri === "string" && /^data:/iu.test(uri))
    ) {
      throw new Error(
        "The file refers to other files. A model must hold its meshes and textures itself.",
      );
    }
  }
  // Flattening keeps one transform per mesh, not one per GPU instance.
  const instancing = "EXT_mesh_gpu_instancing";
  if (
    json.extensionsUsed?.includes(instancing) ||
    json.extensionsRequired?.includes(instancing) ||
    json.nodes?.some(({ extensions }) => extensions?.[instancing] !== undefined)
  ) {
    throw new Error("Models with GPU instancing are not supported.");
  }
  if (countMeshes(json) > maxModelMeshes) {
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
  return data.byteLength + decodedBytes(json);
};

/**
 * The body of `response`, read no further than the largest file a scene
 * loads: a host need not say how long its answer is, or say it truly.
 */
const readBody = async (response: Response): Promise<ArrayBuffer> => {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  const reader = response.body?.getReader();
  for (
    let part = await reader?.read();
    part?.value;
    part = await reader?.read()
  ) {
    length += part.value.byteLength;
    if (length > maxModelBytes) {
      await reader?.cancel();
      throw tooLarge();
    }
    parts.push(part.value);
  }
  return new Blob(parts).arrayBuffer();
};

export const fetchGlb = async (
  url: string,
  signal?: AbortSignal,
): Promise<{ data: ArrayBuffer; bytes: number }> => {
  let response: Response;
  try {
    response = await fetch(url, {
      signal,
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch {
    throw new Error(
      "The file could not be fetched. Its host may not allow other sites to read it.",
    );
  }
  if (!response.ok) {
    throw new Error(`The host answered ${response.status}.`);
  }
  const data = await readBody(response);
  return { data, bytes: checkGlb(data) };
};
