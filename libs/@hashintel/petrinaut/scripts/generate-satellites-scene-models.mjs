/**
 * Writes the models the 3D Satellite Launcher story draws: three bodies to
 * orbit, a satellite, a piece of debris and a field of stars. Shapes and
 * textures are computed here, so the files hold nothing taken from elsewhere.
 *
 * Run it with `node scripts/generate-satellites-scene-models.mjs` from the
 * package root after changing a shape or a texture. The files it writes are
 * committed, so that the story loads its models the way a document does,
 * from URLs.
 */
import { writeFileSync } from "node:fs";

import { addBox, createPart, glb, png } from "./glb-writer.mjs";

const turn = Math.PI * 2;

// Smooth textures, repeated around the seam of a sphere.
const smoothSampler = {
  magFilter: 9729,
  minFilter: 9987,
  wrapS: 10497,
  wrapT: 33071,
};

/* eslint-disable no-bitwise -- both functions below mix 32-bit integers */

/** A repeatable source of numbers from zero up to one. */
const randomFrom = (seed) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const latticeValue = (x, y, z, seed) => {
  let mixed =
    Math.imul(x, 374_761_393) ^
    Math.imul(y, 668_265_263) ^
    Math.imul(z, 1_440_662_683) ^
    Math.imul(seed, 1_274_126_177);
  mixed = Math.imul(mixed ^ (mixed >>> 13), 1_274_126_177);
  return ((mixed ^ (mixed >>> 16)) >>> 0) / 4_294_967_296;
};

/* eslint-enable no-bitwise */

const ease = (value) => value * value * (3 - 2 * value);
const mix = (from, to, amount) => from + (to - from) * amount;

/** Noise that varies smoothly through space, from zero to one. */
const noise = ([x, y, z], seed) => {
  const [cellX, cellY, cellZ] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [ease(x - cellX), ease(y - cellY), ease(z - cellZ)];
  const corner = (dx, dy, dz) =>
    latticeValue(cellX + dx, cellY + dy, cellZ + dz, seed);
  return mix(
    mix(
      mix(corner(0, 0, 0), corner(1, 0, 0), u),
      mix(corner(0, 1, 0), corner(1, 1, 0), u),
      v,
    ),
    mix(
      mix(corner(0, 0, 1), corner(1, 0, 1), u),
      mix(corner(0, 1, 1), corner(1, 1, 1), u),
      v,
    ),
    w,
  );
};

/** Several layers of noise, each twice as fine and half as strong as the last. */
const layeredNoise = (point, scale, layers, seed) => {
  let total = 0;
  let reach = 0;
  for (let layer = 0; layer < layers; layer++) {
    const detail = scale * 2 ** layer;
    const weight = 0.5 ** layer;
    total +=
      weight *
      noise(
        point.map((value) => value * detail),
        seed + layer * 17,
      );
    reach += weight;
  }
  return total / reach;
};

const hex = (color) => [
  Number.parseInt(color.slice(1, 3), 16),
  Number.parseInt(color.slice(3, 5), 16),
  Number.parseInt(color.slice(5, 7), 16),
];

const blend = (from, to, amount) =>
  from.map((channel, index) => Math.round(mix(channel, to[index], amount)));

/** The last of `steps` whose `from` is not above `value`: flat bands, as on a printed map. */
const band = (steps, value) => {
  let color = steps[0].color;
  for (const step of steps) {
    if (value >= step.from) {
      color = step.color;
    }
  }
  return color;
};

const bands = (steps) =>
  steps.map(([from, color]) => ({ from, color: hex(color) }));

/**
 * The picture wrapped around a body: `colorAt` is asked for the colour at
 * each direction from the body's centre and at its latitude, in radians.
 */
const surface = (width, colorAt) => {
  const height = width / 2;
  return png(width, height, (x, y) => {
    const longitude = ((x + 0.5) / width) * turn;
    const latitude = (0.5 - (y + 0.5) / height) * Math.PI;
    return colorAt(
      [
        Math.cos(latitude) * Math.cos(longitude),
        Math.sin(latitude),
        -Math.cos(latitude) * Math.sin(longitude),
      ],
      latitude,
    );
  });
};

const dot = (first, second) =>
  first[0] * second[0] + first[1] * second[1] + first[2] * second[2];

/** Round marks scattered over a body: each a direction and an angle across. */
const craters = (count, [smallest, largest], seed) => {
  const random = randomFrom(seed);
  return Array.from({ length: count }, () => {
    const height = random() * 2 - 1;
    const around = random() * turn;
    const ring = Math.sqrt(1 - height * height);
    // Small ones are common, large ones rare.
    const across = mix(smallest, largest, random() ** 3);
    return {
      center: [ring * Math.cos(around), height, ring * Math.sin(around)],
      edge: Math.cos(across),
      floor: Math.cos(across * 0.78),
    };
  });
};

/** How a crater changes the ground at `point`: darker on its floor, lighter on its rim. */
const craterShade = (marks, point) => {
  let shade = 0;
  for (const mark of marks) {
    const closeness = dot(mark.center, point);
    if (closeness > mark.floor) {
      shade = -1;
    } else if (closeness > mark.edge && shade === 0) {
      shade = 1;
    }
  }
  return shade;
};

const white = [255, 255, 255];
const black = [0, 0, 0];
const shaded = (color, shade, strength) =>
  shade === 0 ? color : blend(color, shade > 0 ? white : black, strength);

const earthLand = bands([
  [-1, "#2b4862"],
  [-0.1, "#335673"],
  [-0.045, "#44708a"],
  [0, "#869f7d"],
  [0.03, "#7a9470"],
  [0.075, "#a4a27b"],
  [0.13, "#a8967d"],
  [0.2, "#b6aa96"],
]);
const ice = hex("#aebcc5");
const cloud = hex("#d3dce1");

const earthSurface = surface(512, (point, latitude) => {
  // A second noise bends the first, so that coasts wander.
  const bend = layeredNoise(point, 2.3, 3, 71) - 0.5;
  const height =
    layeredNoise(
      point.map((value) => value + bend * 0.55),
      1.35,
      5,
      11,
    ) - 0.53;
  const frost =
    Math.abs(latitude) + (layeredNoise(point, 5, 3, 29) - 0.5) * 0.3;
  const ground = frost > 1.3 ? ice : band(earthLand, height);
  // Clouds lie in streaks along the latitudes.
  const cover = layeredNoise([point[0], point[1] * 2.6, point[2]], 2.4, 4, 43);
  const veil = cover > 0.66 ? 0.46 : cover > 0.6 ? 0.22 : 0;
  return blend(ground, cloud, veil);
});

const moonGround = bands([
  [0, "#6c6f76"],
  [0.4, "#787b82"],
  [0.47, "#8d9096"],
  [0.56, "#9c9ea3"],
  [0.66, "#a9abaf"],
]);
const moonCraters = craters(150, [0.018, 0.16], 5);

const moonSurface = surface(512, (point) =>
  shaded(
    band(moonGround, layeredNoise(point, 1.5, 4, 3)),
    craterShade(moonCraters, point),
    0.12,
  ),
);

const marsGround = bands([
  [0, "#70463a"],
  [0.38, "#875341"],
  [0.45, "#a2674a"],
  [0.53, "#b57b56"],
  [0.63, "#c18d66"],
]);
const marsFrost = hex("#c9beb3");
const marsCraters = craters(40, [0.02, 0.09], 9);

const marsSurface = surface(512, (point, latitude) => {
  const frost =
    Math.abs(latitude) + (layeredNoise(point, 6, 3, 37) - 0.5) * 0.22;
  return frost > 1.36
    ? marsFrost
    : shaded(
        band(marsGround, layeredNoise(point, 1.7, 5, 21)),
        craterShade(marsCraters, point),
        0.1,
      );
});

/** A ball of radius one, its picture wrapped once around it with north at the top. */
const addBall = (part, around, down) => {
  for (let row = 0; row <= down; row++) {
    const fromNorth = (row / down) * Math.PI;
    for (let column = 0; column <= around; column++) {
      const east = (column / around) * turn;
      const point = [
        Math.sin(fromNorth) * Math.cos(east),
        Math.cos(fromNorth),
        -Math.sin(fromNorth) * Math.sin(east),
      ];
      part.positions.push(...point);
      part.normals.push(...point);
      part.uvs.push(column / around, row / down);
    }
  }
  for (let row = 0; row < down; row++) {
    for (let column = 0; column < around; column++) {
      const here = row * (around + 1) + column;
      const below = here + around + 1;
      part.indices.push(here, below, below + 1, here, below + 1, here + 1);
    }
  }
};

const body = (name, image) => {
  const ball = createPart();
  addBall(ball, 48, 24);
  return glb({
    name,
    parts: [
      {
        part: ball,
        material: {
          name: "Surface",
          pbrMetallicRoughness: {
            baseColorTexture: { index: 0 },
            metallicFactor: 0,
            roughnessFactor: 0.95,
          },
        },
      },
    ],
    textures: [{ image, sampler: smoothSampler }],
  });
};

const subtract = (first, second) => first.map((value, i) => value - second[i]);
const scaled = (vector, factor) => vector.map((value) => value * factor);
const cross = ([ax, ay, az], [bx, by, bz]) => [
  ay * bz - az * by,
  az * bx - ax * bz,
  ax * by - ay * bx,
];
const unit = (vector) => scaled(vector, 1 / Math.hypot(...vector));

/**
 * A round tube from `from` to `to`, as wide as `fromRadius` at one end and
 * `toRadius` at the other, closed at the ends named in `caps`.
 */
const addTube = (
  part,
  from,
  to,
  fromRadius,
  toRadius,
  { sides = 16, caps = ["from", "to"] } = {},
) => {
  const span = subtract(to, from);
  const length = Math.hypot(...span);
  const axis = unit(span);
  const across = unit(
    cross(axis, Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]),
  );
  const along = cross(axis, across);
  const outward = (angle) =>
    across.map(
      (value, i) => value * Math.cos(angle) + along[i] * Math.sin(angle),
    );
  const ring = (center, radius, angle) =>
    center.map((value, i) => value + outward(angle)[i] * radius);

  const first = part.positions.length / 3;
  for (let side = 0; side <= sides; side++) {
    const angle = (side / sides) * turn;
    const normal = unit(
      outward(angle).map(
        (value, i) => value * length + axis[i] * (fromRadius - toRadius),
      ),
    );
    part.positions.push(
      ...ring(from, fromRadius, angle),
      ...ring(to, toRadius, angle),
    );
    part.normals.push(...normal, ...normal);
    part.uvs.push(side / sides, 1, side / sides, 0);
  }
  for (let side = 0; side < sides; side++) {
    const here = first + side * 2;
    part.indices.push(here, here + 2, here + 3, here, here + 3, here + 1);
  }

  for (const end of caps) {
    const [center, radius, facing] =
      end === "from"
        ? [from, fromRadius, scaled(axis, -1)]
        : [to, toRadius, axis];
    const middle = part.positions.length / 3;
    part.positions.push(...center);
    part.normals.push(...facing);
    part.uvs.push(0.5, 0.5);
    for (let side = 0; side <= sides; side++) {
      const angle = (side / sides) * turn;
      part.positions.push(...ring(center, radius, angle));
      part.normals.push(...facing);
      part.uvs.push(0.5 + Math.cos(angle) / 2, 0.5 + Math.sin(angle) / 2);
    }
    for (let side = 0; side < sides; side++) {
      const here = middle + 1 + side;
      part.indices.push(
        middle,
        ...(end === "from" ? [here + 1, here] : [here, here + 1]),
      );
    }
  }
};

/** Adds what `build` draws around the origin, turned about each axis in turn and then moved. */
const addPlaced = (part, build, { turned = [0, 0, 0], moved = [0, 0, 0] }) => {
  const piece = createPart();
  build(piece);
  const [aroundX, aroundY, aroundZ] = turned;
  const turnPoint = ([x, y, z]) => {
    const [y1, z1] = [
      y * Math.cos(aroundX) - z * Math.sin(aroundX),
      y * Math.sin(aroundX) + z * Math.cos(aroundX),
    ];
    const [x2, z2] = [
      x * Math.cos(aroundY) + z1 * Math.sin(aroundY),
      -x * Math.sin(aroundY) + z1 * Math.cos(aroundY),
    ];
    return [
      x2 * Math.cos(aroundZ) - y1 * Math.sin(aroundZ),
      x2 * Math.sin(aroundZ) + y1 * Math.cos(aroundZ),
      z2,
    ];
  };
  const first = part.positions.length / 3;
  for (let index = 0; index < piece.positions.length; index += 3) {
    const point = turnPoint(piece.positions.slice(index, index + 3));
    part.positions.push(...point.map((value, i) => value + moved[i]));
    part.normals.push(...turnPoint(piece.normals.slice(index, index + 3)));
  }
  part.uvs.push(...piece.uvs);
  part.indices.push(...piece.indices.map((index) => index + first));
};

// Solar cells: dark slate squares between fine lighter lines.
const cellColors = ["#23344d", "#263852", "#213148"].map(hex);
const cellLine = hex("#5a6d8c");
const cells = png(64, 48, (x, y) =>
  x % 16 === 0 || y % 16 === 0
    ? cellLine
    : cellColors[
        Math.floor(
          latticeValue(Math.floor(x / 16), Math.floor(y / 16), 0, 7) * 3,
        )
      ],
);

// Insulating foil: a pale gold, creased.
const foilColors = bands([
  [0, "#b9a47c"],
  [0.42, "#c6b28a"],
  [0.55, "#d2bf98"],
  [0.68, "#dccaa5"],
]);
const foil = png(32, 32, (x, y) =>
  band(foilColors, layeredNoise([x / 5, y / 5, 0], 1, 3, 13)),
);

// Sharp-edged squares, as the story's machine has.
const crispSampler = {
  magFilter: 9728,
  minFilter: 9987,
  wrapS: 10497,
  wrapT: 10497,
};
const craftTextures = [
  { image: cells, sampler: crispSampler },
  { image: foil, sampler: smoothSampler },
];

const craftMaterials = (shade) => ({
  cells: {
    name: "Cells",
    pbrMetallicRoughness: {
      baseColorFactor: [shade, shade, shade, 1],
      baseColorTexture: { index: 0 },
      metallicFactor: 0.35,
      roughnessFactor: 0.35,
    },
  },
  foil: {
    name: "Foil",
    pbrMetallicRoughness: {
      baseColorFactor: [shade, shade, shade, 1],
      baseColorTexture: { index: 1 },
      metallicFactor: 0.55,
      roughnessFactor: 0.5,
    },
  },
  frame: {
    name: "Frame",
    pbrMetallicRoughness: {
      baseColorFactor: [0.55 * shade, 0.58 * shade, 0.62 * shade, 1],
      metallicFactor: 0.7,
      roughnessFactor: 0.4,
    },
  },
  dish: {
    name: "Dish",
    doubleSided: true,
    pbrMetallicRoughness: {
      baseColorFactor: [0.9 * shade, 0.91 * shade, 0.92 * shade, 1],
      metallicFactor: 0.1,
      roughnessFactor: 0.6,
    },
  },
});

/**
 * The satellite as the scene holds it: `x` points away from the planet, `y`
 * along the axis of its orbit and `-z` the way it flies. The panels span
 * `y`, the longest side, so that a scene sizes the satellite by them.
 */
const satellite = () => {
  const bus = createPart();
  addBox(bus, [0, 0, 0], [1, 1, 1.5]);

  const panels = createPart();
  addBox(panels, [0, 1.65, 0], [0.05, 1.7, 1.1]);
  addBox(panels, [0, -1.65, 0], [0.05, 1.7, 1.1]);

  const frame = createPart();
  addBox(frame, [0, 0.65, 0], [0.08, 0.3, 0.08]);
  addBox(frame, [0, -0.65, 0], [0.08, 0.3, 0.08]);
  // An aerial on the side away from the planet, and the engine behind.
  addTube(frame, [0.5, 0.25, -0.4], [1.25, 0.25, -0.4], 0.025, 0.025, {
    sides: 8,
  });
  addTube(frame, [0, 0, 0.75], [0, 0, 1], 0.16, 0.27, { caps: ["from"] });
  // The neck of the dish.
  addTube(frame, [-0.5, 0, 0], [-0.78, 0, 0], 0.07, 0.07, { sides: 8 });

  // The dish looks down at the planet.
  const dish = createPart();
  addTube(dish, [-0.74, 0, 0], [-1.2, 0, 0], 0.1, 0.62, {
    sides: 24,
    caps: ["from"],
  });

  const materials = craftMaterials(1);
  return glb({
    name: "Satellite",
    parts: [
      { part: bus, material: materials.foil },
      { part: panels, material: materials.cells },
      { part: frame, material: materials.frame },
      { part: dish, material: materials.dish },
    ],
    textures: craftTextures,
  });
};

/** What a collision leaves: a snapped panel, a torn corner of the body and a bent strut. */
const debris = () => {
  const panels = createPart();
  addPlaced(panels, (piece) => addBox(piece, [0, 0, 0], [0.04, 1.1, 0.8]), {
    turned: [0.3, 0.2, 0.5],
    moved: [-0.15, 0.2, 0],
  });
  addPlaced(panels, (piece) => addBox(piece, [0, 0, 0], [0.04, 0.6, 0.7]), {
    turned: [-0.4, 0.9, -0.7],
    moved: [0.3, -0.45, 0.25],
  });

  const bus = createPart();
  addPlaced(bus, (piece) => addBox(piece, [0, 0, 0], [0.5, 0.42, 0.55]), {
    turned: [0.6, 0.3, 0.2],
    moved: [0.2, 0.05, -0.35],
  });

  const frame = createPart();
  addPlaced(frame, (piece) => addBox(piece, [0, 0, 0], [0.06, 0.9, 0.06]), {
    turned: [0.9, 0, -0.8],
    moved: [-0.1, -0.2, -0.1],
  });

  // Darker than the satellite: scorched.
  const materials = craftMaterials(0.62);
  return glb({
    name: "Debris",
    parts: [
      { part: panels, material: materials.cells },
      { part: bus, material: materials.foil },
      { part: frame, material: materials.frame },
    ],
    textures: craftTextures,
  });
};

/**
 * Stars: small triangles on a far sphere, in three brightnesses. They are
 * drawn as they are, with no light on them, and from either side.
 */
const sky = () => {
  const random = randomFrom(2);
  const brightnesses = [
    { share: 0.62, color: [0.38, 0.42, 0.5], size: 0.08 },
    { share: 0.9, color: [0.6, 0.64, 0.72], size: 0.11 },
    { share: 1, color: [0.88, 0.88, 0.85], size: 0.15 },
  ].map((brightness) => ({ ...brightness, part: createPart() }));

  for (let star = 0; star < 420; star++) {
    const height = random() * 2 - 1;
    const around = random() * turn;
    const ring = Math.sqrt(1 - height * height);
    const outward = [ring * Math.cos(around), height, ring * Math.sin(around)];
    const across = unit(
      cross(outward, Math.abs(height) < 0.9 ? [0, 1, 0] : [1, 0, 0]),
    );
    const along = cross(outward, across);
    const pick = random();
    const { part, size } = brightnesses.find(({ share }) => pick < share);
    const spin = random() * turn;
    const first = part.positions.length / 3;
    for (let corner = 0; corner < 3; corner++) {
      const angle = spin + (corner / 3) * turn;
      part.positions.push(
        ...outward.map(
          (value, i) =>
            value * 100 +
            (across[i] * Math.cos(angle) + along[i] * Math.sin(angle)) * size,
        ),
      );
    }
    part.indices.push(first, first + 1, first + 2);
  }

  return glb({
    name: "Sky",
    parts: brightnesses.map(({ part, color }, index) => ({
      part,
      material: {
        name: `Stars ${index + 1}`,
        doubleSided: true,
        pbrMetallicRoughness: { baseColorFactor: [...color, 1] },
        extensions: { KHR_materials_unlit: {} },
      },
    })),
  });
};

const files = {
  earth: body("Earth", earthSurface),
  moon: body("Moon", moonSurface),
  mars: body("Mars", marsSurface),
  satellite: satellite(),
  debris: debris(),
  sky: sky(),
};

for (const [name, file] of Object.entries(files)) {
  const target = new URL(
    `../src/ui/stories/models/satellites/${name}.glb`,
    import.meta.url,
  );
  writeFileSync(target, file);
  console.log(`${target.pathname}: ${file.length} bytes`);
}
