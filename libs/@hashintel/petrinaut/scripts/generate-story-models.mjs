/**
 * Writes the sample model the 3D stories draw: a small machine made of
 * boxes, as a binary glTF with three materials and one embedded texture.
 *
 * Run it with `node scripts/generate-story-models.mjs` from the package
 * root after changing the shape. The file it writes is committed, so that
 * the stories load a model the way a document does, from a URL.
 */
import { writeFileSync } from "node:fs";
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

/** A group of boxes that share one material. */
const createPart = () => ({ positions: [], normals: [], uvs: [], indices: [] });

const addBox = (part, [cx, cy, cz], [sx, sy, sz]) => {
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

/** A square PNG whose pixel at (x, y) is `colorAt(x, y)`, as `[r, g, b]`. */
const png = (side, colorAt) => {
  const rows = Buffer.alloc(side * (1 + side * 3));
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      rows.set(colorAt(x, y), y * (1 + side * 3) + 1 + x * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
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

/** Builds a binary glTF from parts, each with the material it is made of. */
const glb = (parts, texture) => {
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

  const primitives = parts.map(({ part }, material) => ({
    attributes: {
      POSITION: addAccessor(part.positions, "VEC3", 3, bounds(part.positions)),
      NORMAL: addAccessor(part.normals, "VEC3", 3),
      TEXCOORD_0: addAccessor(part.uvs, "VEC2", 2),
    },
    indices: addAccessor(part.indices, "SCALAR", 1),
    material,
  }));
  const image = addView(texture);

  const json = padded(
    Buffer.from(
      JSON.stringify({
        asset: { version: "2.0", generator: "Petrinaut story models" },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ name: "Machine", mesh: 0 }],
        meshes: [{ name: "Machine", primitives }],
        materials: parts.map(({ material }) => material),
        textures: [{ source: 0, sampler: 0 }],
        samplers: [
          { magFilter: 9728, minFilter: 9728, wrapS: 10497, wrapT: 10497 },
        ],
        images: [{ bufferView: image, mimeType: "image/png" }],
        accessors,
        bufferViews,
        buffers: [{ byteLength: length }],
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

// The body: a cabinet on a plinth, with two columns behind the table.
const body = createPart();
addBox(body, [0, 0.33, 0], [1.6, 0.5, 1]);
addBox(body, [-0.66, 1.06, -0.36], [0.16, 0.96, 0.16]);
addBox(body, [0.66, 1.06, -0.36], [0.16, 0.96, 0.16]);
addBox(body, [0, 1.5, -0.36], [1.48, 0.2, 0.24]);

// The steel: the table the part lies on, and the tool above it.
const steel = createPart();
addBox(steel, [0, 0.61, 0], [1.24, 0.06, 0.8]);
addBox(steel, [0, 1.02, -0.1], [0.07, 0.24, 0.07]);

// The head that carries the tool.
const head = createPart();
addBox(head, [0, 1.28, -0.1], [0.34, 0.32, 0.34]);

// The plinth, painted with warning stripes from the texture.
const plinth = createPart();
addBox(plinth, [0, 0.04, 0], [1.7, 0.08, 1.1]);

const stripes = png(16, (x, y) =>
  (x + y) % 8 < 4 ? [0xfa, 0xcc, 0x15] : [0x1f, 0x29, 0x37],
);

const machine = glb(
  [
    {
      part: body,
      material: {
        name: "Body",
        pbrMetallicRoughness: {
          baseColorFactor: [0.2, 0.26, 0.33, 1],
          metallicFactor: 0.1,
          roughnessFactor: 0.6,
        },
      },
    },
    {
      part: steel,
      material: {
        name: "Steel",
        pbrMetallicRoughness: {
          baseColorFactor: [0.8, 0.84, 0.88, 1],
          metallicFactor: 0.8,
          roughnessFactor: 0.3,
        },
      },
    },
    {
      part: head,
      material: {
        name: "Head",
        pbrMetallicRoughness: {
          baseColorFactor: [0.09, 0.64, 0.29, 1],
          metallicFactor: 0,
          roughnessFactor: 0.5,
        },
      },
    },
    {
      part: plinth,
      material: {
        name: "Stripes",
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0,
          roughnessFactor: 0.8,
        },
      },
    },
  ],
  stripes,
);

const target = new URL("../src/ui/stories/models/machine.glb", import.meta.url);
writeFileSync(target, machine);
console.log(`${target.pathname}: ${machine.length} bytes`);
