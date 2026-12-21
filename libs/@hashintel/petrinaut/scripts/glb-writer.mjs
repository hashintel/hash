/**
 * What the scripts that write the stories' models share: boxes, PNG images
 * and the binary glTF container, with no dependency beyond Node.
 */
import { crc32, deflateSync } from "node:zlib";

const axes = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** Each face as its normal and the two edges that turn counter-clockwise around it. */
const faces = [
  { normal: "x", sign: 1, u: "y", v: "z" },
  { normal: "x", sign: -1, u: "z", v: "y" },
  { normal: "y", sign: 1, u: "z", v: "x" },
  { normal: "y", sign: -1, u: "x", v: "z" },
  { normal: "z", sign: 1, u: "x", v: "y" },
  { normal: "z", sign: -1, u: "y", v: "x" },
];

const corners = [
  [-1, -1, 0, 0],
  [1, -1, 1, 0],
  [1, 1, 1, 1],
  [-1, 1, 0, 1],
];

/** The triangles of one material. `normals` and `uvs` may stay empty. */
export const createPart = () => ({
  positions: [],
  normals: [],
  uvs: [],
  indices: [],
});

export const addBox = (part, [cx, cy, cz], [sx, sy, sz]) => {
  const center = { x: cx, y: cy, z: cz };
  const half = { x: sx / 2, y: sy / 2, z: sz / 2 };
  for (const face of faces) {
    const first = part.positions.length / 3;
    for (const [alongU, alongV, s, t] of corners) {
      const point = { ...center };
      point[face.normal] += face.sign * half[face.normal];
      point[face.u] += alongU * half[face.u];
      point[face.v] += alongV * half[face.v];
      part.positions.push(point.x, point.y, point.z);
      part.normals.push(...axes[face.normal].map((value) => value * face.sign));
      part.uvs.push(s, t);
    }
    part.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
};

const pngChunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const chunk = Buffer.alloc(8 + data.length + 4);
  chunk.writeUInt32BE(data.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), 8 + data.length);
  return chunk;
};

/** A PNG whose pixel at (x, y) is `colorAt(x, y)`, as `[r, g, b]`. */
export const png = (width, height, colorAt) => {
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      rows.set(colorAt(x, y), y * (1 + width * 3) + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // Eight bits a channel, RGB.
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
};

const padded = (buffer, fill) => {
  const rest = (4 - (buffer.length % 4)) % 4;
  return rest === 0
    ? buffer
    : Buffer.concat([buffer, Buffer.alloc(rest, fill)]);
};

/**
 * Builds a binary glTF of one mesh named `name`. Each of `parts` is a part
 * and the material it is made of. Each of `textures` is a PNG `image` and
 * the `sampler` it is read through, and a material names one by its index.
 */
export const glb = ({ name, parts, textures = [] }) => {
  const bufferViews = [];
  const accessors = [];
  const chunks = [];
  let length = 0;

  const addView = (buffer, target) => {
    const view = { buffer: 0, byteOffset: length, byteLength: buffer.length };
    if (target !== undefined) {
      view.target = target;
    }
    bufferViews.push(view);
    const chunk = padded(buffer, 0);
    chunks.push(chunk);
    length += chunk.length;
    return bufferViews.length - 1;
  };

  const addAccessor = (values, type, size, extra = {}) => {
    const indices = type === "SCALAR";
    const array = indices ? new Uint16Array(values) : new Float32Array(values);
    accessors.push({
      bufferView: addView(Buffer.from(array.buffer), indices ? 34963 : 34962),
      componentType: indices ? 5123 : 5126,
      count: values.length / size,
      type,
      ...extra,
    });
    return accessors.length - 1;
  };

  const bounds = (positions) => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    positions.forEach((value, index) => {
      min[index % 3] = Math.min(min[index % 3], value);
      max[index % 3] = Math.max(max[index % 3], value);
    });
    return { min, max };
  };

  const primitives = parts.map(({ part }, material) => {
    if (part.positions.length / 3 > 65_536) {
      throw new Error(`A part of ${name} has too many points for its indices.`);
    }
    const attributes = {
      POSITION: addAccessor(part.positions, "VEC3", 3, bounds(part.positions)),
    };
    if (part.normals.length > 0) {
      attributes.NORMAL = addAccessor(part.normals, "VEC3", 3);
    }
    if (part.uvs.length > 0) {
      attributes.TEXCOORD_0 = addAccessor(part.uvs, "VEC2", 2);
    }
    return {
      attributes,
      indices: addAccessor(part.indices, "SCALAR", 1),
      material,
    };
  });
  const images = textures.map(({ image }) => addView(image));
  const materials = parts.map(({ material }) => material);
  const extensions = [
    ...new Set(
      materials.flatMap(({ extensions: used = {} }) => Object.keys(used)),
    ),
  ];

  const json = padded(
    Buffer.from(
      JSON.stringify({
        asset: { version: "2.0", generator: "Petrinaut story models" },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ name, mesh: 0 }],
        meshes: [{ name, primitives }],
        materials,
        ...(textures.length > 0 && {
          textures: textures.map((_, index) => ({
            source: index,
            sampler: index,
          })),
          samplers: textures.map(({ sampler }) => sampler),
          images: images.map((bufferView) => ({
            bufferView,
            mimeType: "image/png",
          })),
        }),
        accessors,
        bufferViews,
        buffers: [{ byteLength: length }],
        ...(extensions.length > 0 && { extensionsUsed: extensions }),
      }),
    ),
    0x20,
  );
  const binary = Buffer.concat(chunks);

  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + binary.length, 8);
  const chunkHeader = (chunkLength, type) => {
    const chunk = Buffer.alloc(8);
    chunk.writeUInt32LE(chunkLength, 0);
    chunk.writeUInt32LE(type, 4);
    return chunk;
  };
  return Buffer.concat([
    header,
    chunkHeader(json.length, 0x4e4f534a),
    json,
    chunkHeader(binary.length, 0x004e4942),
    binary,
  ]);
};
