/**
 * The finishes realistic materials give what is not bare metal: a concrete
 * floor, painted wall panels, windows with daylight behind them, and the
 * paint, plastic, rubber, timber and concrete of the objects in a hall. All of
 * it is worked out from where a point is, so it needs no textures, and detail
 * finer than a pixel fades out.
 */
import { Color, MeshStandardMaterial } from "three";

import { alterShader } from "./alter-shader";
import { bareMetalness } from "./brushed-steel";

import type { Surface } from "./hall";

const noise = `
  float speck(vec2 p) {
    vec3 seed = fract(p.xyx * vec3(.1031, .103, .0973));
    seed += dot(seed, seed.yzx + 33.33);
    return fract((seed.x + seed.y) * seed.z);
  }
  // From -.5 to .5, one bump to a unit.
  float cloud(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(speck(cell), speck(cell + vec2(1., 0.)), f.x),
               mix(speck(cell + vec2(0., 1.)), speck(cell + 1.), f.x), f.y) - .5;
  }
  // How much of a detail \`size\` metres wide a pixel \`step\` metres wide shows.
  float shows(float size, float step) {
    return 1. - smoothstep(.2, .7, step / size);
  }
`;

/** The point on a face of an object that `at` is, whichever way it faces. */
const onFace = `
    vec3 facing = abs(cross(dFdx(vOwnPoint), dFdy(vOwnPoint)));
    vec2 at = facing.y > max(facing.x, facing.z) ? vOwnPoint.xz
            : facing.x > facing.z ? vOwnPoint.zy : vOwnPoint.xy;
    float step = max(length(dFdx(at)), length(dFdy(at)));
`;

/** Changes `diffuseColor` and `roughnessFactor`. */
const details = {
  // The tone drifts as in a slab poured in one go. No stains and no joints:
  // a scene draws its own joints.
  floor: `
    vec2 at = vWorldPoint.xz;
    float step = max(length(dFdx(at)), length(dFdy(at)));
    float pour = .5 * cloud(at * .23) + .3 * cloud(at * 1.1 + 7.)
               + .2 * cloud(at * 4.7) * shows(.21, step);
    float grit = cloud(at * 55.) * shows(.018, step);
    diffuseColor.rgb *= 1. + .16 * pour + .07 * grit;
    roughnessFactor = clamp(roughnessFactor + .22 * pour + .1 * grit, .2, 1.);
  `,
  // Upright ribs of folded sheet, half a metre apart.
  wall: `
    vec3 facing = abs(cross(dFdx(vWorldPoint), dFdy(vWorldPoint)));
    float along = facing.z > facing.x ? vWorldPoint.x : vWorldPoint.z;
    float step = fwidth(along);
    float rib = abs(fract(along / .5) - .5) * .5;
    float groove = (1. - smoothstep(.02, .035 + step, rib)) * shows(.2, step);
    diffuseColor.rgb *= 1. - .2 * groove
      + .05 * cloud(vec2(along * .4, vWorldPoint.y * .12));
  `,
  // The fine orange peel of powder coat, seen from close by, and the slight
  // drift in tone of a large sheet.
  coat: `${onFace}
    float peel = cloud(at * 260.) * shows(.004, step);
    float sheet = cloud(at * 1.7 + 3.);
    diffuseColor.rgb *= 1. + .05 * peel + .05 * sheet;
    roughnessFactor = clamp(roughnessFactor + .2 * peel + .12 * sheet, .05, 1.);
  `,
  // Gloss paint, film and moulded plastic: smooth, and never quite even.
  gloss: `${onFace}
    float sheet = .6 * cloud(at * 1.3 + 5.) + .4 * cloud(at * 6.) * shows(.16, step);
    diffuseColor.rgb *= 1. + .03 * sheet;
    roughnessFactor = clamp(roughnessFactor + .14 * sheet, .04, 1.);
  `,
  // Cast concrete: coarser than the floor, and as clean.
  concrete: `${onFace}
    float pour = .6 * cloud(at * .9) + .4 * cloud(at * 3.7 + 11.);
    float grit = cloud(at * 70.) * shows(.014, step);
    diffuseColor.rgb *= 1. + .22 * pour + .16 * grit;
  `,
  // Sawn softwood: the grain runs level, in streaks as wide as a year's growth.
  timber: `${onFace}
    vec2 grain = facing.x > max(facing.y, facing.z) ? vOwnPoint.zy
               : facing.y > facing.z ? vOwnPoint.xz : vOwnPoint.xy;
    float bow = .02 * cloud(grain * vec2(3., 9.));
    float ring = cloud(vec2(grain.x * 1.6, (grain.y + bow) * 45.)) * shows(.022, step);
    float fibre = cloud(vec2(grain.x * 12., grain.y * 520.)) * shows(.002, step);
    float board = cloud(floor(grain / vec2(4., .1)) + .5);
    diffuseColor.rgb *= 1. + .8 * ring + .25 * fibre + .3 * board;
  `,
  // Rubber: matt, greyer where it is dry.
  rubber: `${onFace}
    float bloom = .5 * cloud(at * 5.) + .5 * cloud(at * 45.) * shows(.022, step);
    diffuseColor.rgb = diffuseColor.rgb * (1. + .5 * bloom) + .008 + .01 * bloom;
    roughnessFactor = clamp(roughnessFactor + .16 * bloom, .5, 1.);
  `,
};

const addDetail = (
  material: MeshStandardMaterial,
  detail: keyof typeof details,
): void =>
  alterShader(material, `detail-${detail}`, (shader) => {
    Object.assign(shader, {
      fragmentShader: `${noise}${shader.fragmentShader.replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>\n{${details[detail]}}`,
      )}`,
    });
  });

/** The material of a floor, wall or window, whose instances bring the colour. */
export const surfaceMaterial = (surface: Surface): MeshStandardMaterial => {
  switch (surface) {
    case "floor": {
      const material = new MeshStandardMaterial({
        color: new Color(0.78, 0.78, 0.765),
        roughness: 0.5,
        metalness: 0,
      });
      addDetail(material, "floor");
      return material;
    }
    case "wall": {
      const material = new MeshStandardMaterial({
        color: new Color(0.8, 0.8, 0.8),
        roughness: 0.6,
        metalness: 0,
      });
      addDetail(material, "wall");
      return material;
    }
    case "window":
      return new MeshStandardMaterial({
        color: new Color(0.2, 0.2, 0.2),
        roughness: 0.3,
        metalness: 0,
        emissive: new Color(0.86, 0.96, 1.06),
      });
  }
};

/**
 * What a material that is not bare metal looks to be made of. A file says only
 * how rough it is and its colour, so a name is not asked for.
 */
const makeOf = ({
  color: { r, g, b },
  roughness,
}: MeshStandardMaterial): keyof typeof details => {
  const peak = Math.max(r, g, b);
  if (roughness >= 0.55 && peak < 0.09) {
    return "rubber";
  }
  if (roughness >= 0.7 && r > g && g > b && b < r * 0.5) {
    return "timber";
  }
  if (roughness >= 0.7 && Math.min(r, g, b) > peak * 0.8) {
    return "concrete";
  }
  return roughness < 0.32 ? "gloss" : "coat";
};

/** Gives an opaque part that is not bare metal the detail of what it is made of. */
export const coat = (material: MeshStandardMaterial): void => {
  if (
    !material.transparent &&
    material.metalness < bareMetalness &&
    !material.map &&
    !material.roughnessMap &&
    !material.normalMap
  ) {
    // Nothing is half a metal. As one, a white cover mirrors a dark roof.
    Object.assign(material, { metalness: 0 });
    addDetail(material, makeOf(material));
  }
};

/**
 * The material of a plain shape, whose instances bring the colour. Its round
 * grey parts are pipes and rollers, and all others are painted.
 */
export const shapeMaterial = (
  finish: { roughness: number; metalness: number },
  isPipe: boolean,
): MeshStandardMaterial => {
  if (isPipe) {
    return new MeshStandardMaterial({ roughness: 0.3, metalness: 1 });
  }
  const material = new MeshStandardMaterial({
    // A grey drawn as half metal is lighter as paint, so it is toned down.
    color: new Color().setScalar(finish.metalness > 0.5 ? 0.5 : 1),
    roughness: Math.max(finish.roughness, 0.4),
    metalness: 0,
  });
  addDetail(material, finish.roughness > 0.7 ? "rubber" : "coat");
  return material;
};
