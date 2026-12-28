/**
 * Works out the memory a model takes once it is loaded, from what its file
 * says of itself and before any of it is decoded.
 *
 * A small file can ask for any amount: values it declares and does not hold,
 * parts that overlap, or a texture that is one colour. So each thing the
 * loader makes is counted: a copy of every part of the file, the values it
 * fills in, the pixels of each texture, and what goes to the graphics card.
 */
import { readImageSize } from "./image-size";

type GltfPrimitive = {
  mode?: unknown;
  indices?: unknown;
  attributes?: Record<string, unknown>;
};

/** What the checks of a file read of its JSON. Nothing in it is trusted. */
export type GltfJson = {
  accessors?: {
    bufferView?: unknown;
    componentType?: unknown;
    count?: unknown;
    sparse?: unknown;
    type?: unknown;
  }[];
  bufferViews?: {
    buffer?: unknown;
    byteLength?: unknown;
    byteOffset?: unknown;
    byteStride?: unknown;
  }[];
  buffers?: { uri?: unknown }[];
  extensionsRequired?: unknown[];
  images?: { bufferView?: unknown; uri?: unknown }[];
  meshes?: { primitives?: GltfPrimitive[] }[];
  nodes?: {
    extensions?: Record<string, { attributes?: Record<string, unknown> }>;
    mesh?: unknown;
  }[];
  textures?: { source?: unknown }[];
};

const componentBytes: Readonly<Record<string, number>> = {
  5120: 1,
  5121: 1,
  5122: 2,
  5123: 2,
  5125: 4,
  5126: 4,
};

const typeComponents: Readonly<Record<string, number>> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT2: 4,
  MAT3: 9,
  MAT4: 16,
};

const triangleStrip = 5;
const triangleFan = 6;

/** Three corners for each triangle, each a number of four bytes. */
const triangleBytes = 12;

/** Red, green, blue and alpha. */
const pixelBytes = 4;

/** What a texture takes on the graphics card with its smaller versions. */
const withSmallerVersions = 4 / 3;

/** An amount the file states. One that is not an amount is more than there is room for. */
export const statedAmount = (stated: unknown): number => {
  if (stated === undefined) {
    return 0;
  }
  return typeof stated === "number" && stated >= 0 ? stated : Infinity;
};

const sum = (amounts: readonly number[]): number =>
  amounts.reduce((total, amount) => total + amount, 0);

/**
 * The item a file refers to by its position in one of its lists. The loader
 * takes a position in any form, a string among them, and so does this.
 */
export const itemAt = <Item>(
  items: readonly Item[] | undefined,
  position: unknown,
): Item | undefined =>
  (items as Readonly<Record<string, Item | undefined>> | undefined)?.[
    String(position)
  ];

/** The values of each accessor, on the graphics card and where the loader fills them in. */
const accessorBytes = ({ accessors = [], bufferViews }: GltfJson): number[] =>
  accessors.map(({ bufferView, componentType, count, sparse, type }) => {
    const itemBytes =
      (componentBytes[String(componentType)] ?? Infinity) *
      (typeComponents[String(type)] ?? Infinity);
    const stride = statedAmount(itemAt(bufferViews, bufferView)?.byteStride);
    const filledIn = bufferView === undefined || sparse !== undefined;
    return (
      statedAmount(count) * Math.max(itemBytes, stride) * (filledIn ? 2 : 1)
    );
  });

/** Strips and fans, which the loader writes out as single triangles. */
const writtenOutBytes = ({ accessors, meshes = [] }: GltfJson): number[] =>
  meshes.flatMap(({ primitives = [] }) =>
    primitives.map(({ attributes, indices, mode }) =>
      mode === triangleStrip || mode === triangleFan
        ? triangleBytes *
          statedAmount(
            itemAt(accessors, indices ?? attributes?.POSITION)?.count,
          )
        : 0,
    ),
  );

/** The pixels of each image. Throws for one whose size it cannot read. */
const imageBytes = (
  { bufferViews, images = [] }: GltfJson,
  body: Uint8Array,
): number[] =>
  images.map(({ bufferView }) => {
    const part = itemAt(bufferViews, bufferView);
    const start = statedAmount(part?.byteOffset);
    const size =
      part?.buffer === 0
        ? readImageSize(
            body.subarray(start, start + statedAmount(part.byteLength)),
          )
        : null;
    if (size === null) {
      throw new Error(
        "The file holds a texture that is not a PNG or JPEG image.",
      );
    }
    return size.width * size.height * pixelBytes;
  });

/**
 * The bytes a model takes once it is loaded.
 *
 * `body` is the binary part of its file. Throws when the file holds a
 * texture whose size it cannot read.
 */
export const modelMemory = (json: GltfJson, body: Uint8Array): number => {
  const images = imageBytes(json, body);
  const largestImage = images.reduce(
    (largest, bytes) => Math.max(largest, bytes),
    0,
  );
  // A texture that names its image some other way may be any of them.
  const textures = (json.textures ?? []).map(
    ({ source }) =>
      (itemAt(images, source) ?? largestImage) * withSmallerVersions,
  );
  const parts = (json.bufferViews ?? []).map(({ byteLength }) =>
    statedAmount(byteLength),
  );
  return sum([
    ...parts,
    ...accessorBytes(json),
    ...writtenOutBytes(json),
    ...images,
    ...textures,
  ]);
};
