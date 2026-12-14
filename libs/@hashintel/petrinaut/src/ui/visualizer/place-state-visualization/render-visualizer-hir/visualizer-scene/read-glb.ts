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
  buffers?: { uri?: unknown }[];
  images?: { uri?: unknown }[];
  extensionsRequired?: unknown[];
};

const megabytes = (bytes: number): string =>
  `${(bytes / (1024 * 1024)).toFixed(0)} MB`;

/** Throws, with a message for the person looking at the scene, unless `data` is a self-contained binary glTF. */
export const checkGlb = (data: ArrayBuffer): void => {
  if (data.byteLength > maxModelBytes) {
    throw new Error(
      `The file is larger than ${megabytes(maxModelBytes)}, the most a scene loads.`,
    );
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
    view.getUint32(headerBytes + 4, true) !== jsonChunk ||
    jsonStart + jsonLength > data.byteLength
  ) {
    throw new Error("The file is not a complete binary glTF.");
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
};

export const fetchGlb = async (url: string): Promise<ArrayBuffer> => {
  let response: Response;
  try {
    response = await fetch(url, {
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
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxModelBytes) {
    throw new Error(
      `The file is larger than ${megabytes(maxModelBytes)}, the most a scene loads.`,
    );
  }
  const data = await response.arrayBuffer();
  checkGlb(data);
  return data;
};
