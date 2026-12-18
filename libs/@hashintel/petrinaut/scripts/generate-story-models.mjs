/**
 * Writes the sample model the 3D stories draw: a small machine made of
 * boxes, as a binary glTF with three materials and one embedded texture.
 *
 * Run it with `node scripts/generate-story-models.mjs` from the package
 * root after changing the shape. The file it writes is committed, so that
 * the stories load a model the way a document does, from a URL.
 */
import { writeFileSync } from "node:fs";

import { addBox, createPart, glb, png } from "./glb-writer.mjs";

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

const stripes = png(16, 16, (x, y) =>
  (x + y) % 8 < 4 ? [0xfa, 0xcc, 0x15] : [0x1f, 0x29, 0x37],
);

const machine = glb({
  name: "Machine",
  parts: [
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
  textures: [
    {
      image: stripes,
      sampler: { magFilter: 9728, minFilter: 9728, wrapS: 10497, wrapT: 10497 },
    },
  ],
});

const target = new URL("../src/ui/stories/models/machine.glb", import.meta.url);
writeFileSync(target, machine);
console.log(`${target.pathname}: ${machine.length} bytes`);
