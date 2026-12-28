/** Makes the files the tests of models read. */

const chunkOf = (kind: number, contents: Uint8Array, filler: number) => {
  const padded = Math.ceil(contents.length / 4) * 4;
  const chunk = new Uint8Array(8 + padded).fill(filler, 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, padded, true);
  view.setUint32(4, kind, true);
  chunk.set(contents, 8);
  return chunk;
};

export const jsonChunkOf = (json: unknown): Uint8Array =>
  chunkOf(0x4e4f534a, new TextEncoder().encode(JSON.stringify(json)), 0x20);

export const binaryChunkOf = (body: Uint8Array): Uint8Array =>
  chunkOf(0x004e4942, body, 0);

/** A binary glTF of `chunks`, in that order. */
export const glbOfChunks = (...chunks: Uint8Array[]): ArrayBuffer => {
  const length = chunks.reduce((total, chunk) => total + chunk.length, 12);
  const data = new ArrayBuffer(length);
  const view = new DataView(data);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, length, true);
  let offset = 12;
  for (const chunk of chunks) {
    new Uint8Array(data).set(chunk, offset);
    offset += chunk.length;
  }
  return data;
};

/** A binary glTF that holds `json`, and `body` when there is one. */
export const glbOf = (json: unknown, body?: Uint8Array): ArrayBuffer =>
  body
    ? glbOfChunks(jsonChunkOf(json), binaryChunkOf(body))
    : glbOfChunks(jsonChunkOf(json));

export const dataUrlOf = (data: ArrayBuffer): string =>
  `data:model/gltf-binary;base64,${btoa(
    String.fromCharCode(...new Uint8Array(data)),
  )}`;

/** A glTF of one triangle, and the three corners it reads. */
export const triangle = {
  json: {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36 }],
  },
  body: new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer),
};

/** The start of a PNG, as far as its size. */
export const pngOf = (width: number, height: number): Uint8Array => {
  const png = new Uint8Array(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  png.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(png.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return png;
};

/** The start of a JPEG, with a segment before the one of its size. */
export const jpegOf = (width: number, height: number): Uint8Array => {
  const jpeg = new Uint8Array([
    // Start, then a segment of four bytes that holds what a size starts with.
    0xff, 0xd8, 0xff, 0xe0, 0, 4, 0xff, 0xc0,
    // A filler, then the segment of the size.
    0xff, 0xff, 0xc2, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0,
  ]);
  const view = new DataView(jpeg.buffer);
  view.setUint16(14, height);
  view.setUint16(16, width);
  return jpeg;
};
