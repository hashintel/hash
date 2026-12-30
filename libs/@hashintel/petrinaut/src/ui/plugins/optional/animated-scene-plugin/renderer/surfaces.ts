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

/** White paint gives back about two thirds of the light, not all of it. */
const paint = `
    float white = smoothstep(.35, .75, min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)));
    diffuseColor.rgb *= mix(1., .66, white);
    roughnessFactor = max(roughnessFactor - .08 * white, .12);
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
    // Ground and sealed: stone shows in the paste, and the seal has worn uneven.
    float stone = cloud(at * 120.) * shows(.0085, step);
    float worn = cloud(at * .31 + 19.);
    diffuseColor.rgb *= vec3(.76, .757, .745)
      * (1. + .16 * pour + .06 * stone + .03 * worn);
    roughnessFactor = clamp(.27 + .14 * worn + .08 * stone, .16, 1.);
  `,
  // Upright ribs of folded sheet, half a metre apart.
  wall: `
    float along = dot(vWorldPoint, vBoxAlong);
    float step = fwidth(along);
    float rib = abs(fract(along / .5) - .5) * .5;
    float groove = (1. - smoothstep(.02, .035 + step, rib)) * shows(.2, step);
    diffuseColor.rgb *= 1. - .2 * groove
      + .05 * cloud(vec2(along * .4, vWorldPoint.y * .12));
    // Less light reaches the foot of a wall.
    diffuseColor.rgb *= vec3(1.02, 1.03, 1.04)
      * (.86 + .14 * smoothstep(0., .5, vBoxUp));
  `,
  // The fine orange peel of powder coat, seen from close by, and the slight
  // drift in tone of a large sheet.
  coat: `${onFace}
    float peel = cloud(at * 260.) * shows(.004, step);
    float sheet = cloud(at * 1.7 + 3.);
    diffuseColor.rgb *= 1. + .05 * peel + .05 * sheet;
    roughnessFactor = clamp(roughnessFactor + .2 * peel + .12 * sheet, .05, 1.);
    // The texture of a dark coat catches the light, so it is seen from further off.
    float dark = 1. - smoothstep(.06, .16, max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)));
    float bead = cloud(at * 95.) * shows(.0105, step) + .5 * cloud(at * 21.) * shows(.048, step);
    diffuseColor.rgb *= 1. + dark * (.3 * bead + .16 * sheet);
    roughnessFactor = clamp(roughnessFactor + dark * (.1 + .3 * bead), .05, 1.);
    ${paint}
  `,
  // Gloss paint, film and moulded plastic: smooth, and never quite even.
  gloss: `${onFace}
    float sheet = .6 * cloud(at * 1.3 + 5.) + .4 * cloud(at * 6.) * shows(.16, step);
    diffuseColor.rgb *= 1. + .03 * sheet;
    ${paint}
    roughnessFactor = clamp(roughnessFactor + .14 * sheet, .04, 1.);
  `,
  // Cast concrete: coarser than the floor, and as clean.
  concrete: `${onFace}
    float pour = .6 * cloud(at * .9) + .4 * cloud(at * 3.7 + 11.);
    float grit = cloud(at * 70.) * shows(.014, step);
    diffuseColor.rgb *= .72 * (1. + .22 * pour + .16 * grit);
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
  // A belt of moulded plastic links: ribs across it, and joints in a bond.
  belt: `${onFace}
    vec2 link = vec2(at.x / .05, at.y / .15);
    link.y += .5 * mod(floor(link.x), 2.);
    vec2 side = abs(fract(link) - .5);
    float rib = (1. - smoothstep(.3, .5, side.x)) * shows(.05, step);
    float joint = smoothstep(.485, .5, side.y) * shows(.02, step);
    float used = cloud(floor(link) * 7.3) * shows(.1, step);
    diffuseColor.rgb = vec3(.052, .056, .06) * (.8 + .45 * rib - .45 * joint + .3 * used)
      + .012 * cloud(at * vec2(.7, 5.));
    roughnessFactor = clamp(.55 - .16 * rib + .1 * used, .3, 1.);
  `,
  // Upright strips of heavy film that hang side by side and lap over.
  curtain: `${onFace}
    float strip = (facing.x > facing.z ? vOwnPoint.z : vOwnPoint.x) / .12;
    float lap = fract(strip), own = speck(vec2(floor(strip), 3.)) - .5;
    float bend = lap * (1. - lap) * 4.;
    float seam = 1. - smoothstep(.0, .1 + step / .12, lap);
    diffuseColor.rgb = vec3(.085, .1, .108) * max(.62 + .6 * bend + .5 * own - .4 * seam, 0.);
    roughnessFactor = clamp(.3 + .16 * own + .2 * seam, .12, 1.);
  `,
  // Painted plate rolled into a tank: no sheet is quite flat, so the sheen drifts
  // around it. It goes by the way the plate faces, which has no seam.
  plate: `
    #ifdef FLAT_SHADED
      vec3 out3 = cross(dFdx(vWorldPoint), dFdy(vWorldPoint));
    #else
      vec3 out3 = (vec4(vNormal, 0.) * viewMatrix).xyz;
    #endif
    out3 /= max(length(out3), 1e-9);
    vec2 around = out3.xz * 2.3 + vWorldPoint.y * vec2(.55, -.4);
    float sheen = .65 * cloud(around) + .35 * cloud(around * 2.7 + 9.);
    diffuseColor.rgb *= 1. + .07 * sheen;
    ${paint}
    roughnessFactor = clamp(.3 + .3 * sheen, .12, 1.);
  `,
  // Tinted glass with a dark cab behind it.
  windscreen: `
    diffuseColor.rgb = vec3(.014, .022, .026);
    roughnessFactor = .04;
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
      // The sheet is folded, so each rib has a lit and a shaded side.
      alterShader(material, "ribs", (shader) => {
        Object.assign(shader, {
          fragmentShader: shader.fragmentShader.replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>
            {
              float along = dot(vWorldPoint, vBoxAlong);
              float at = fract(along / .5), px = fwidth(along) / .5;
              float slope = smoothstep(.0, .05 + px, at) * (1. - smoothstep(.11, .16 + px, at))
                          - smoothstep(.5, .55 + px, at) * (1. - smoothstep(.61, .66 + px, at));
              slope *= 1. - smoothstep(.12, .4, px);
              normal = normalize(normal + .55 * slope * (viewMatrix * vec4(vBoxAlong, 0.)).xyz);
            }`,
          ),
        });
      });
      return material;
    }
    case "window": {
      const material = new MeshStandardMaterial({
        color: new Color(0.03, 0.035, 0.04),
        roughness: 0.12,
        metalness: 0,
      });
      // Panes of cellular daylight panel: brighter towards the sky, with fine
      // upright cells, so there is glass to see and nothing behind it to watch.
      alterShader(material, "daylight-panel", (shader) => {
        Object.assign(shader, {
          fragmentShader: `${noise}${shader.fragmentShader.replace(
            "#include <emissivemap_fragment>",
            `{
              float along = dot(vWorldPoint, vBoxAlong);
              float px = fwidth(along);
              float up = smoothstep(0., 1., vBoxUp);
              float sheet = speck(vec2(floor(along / 1.2), step(.5, vBoxUp))) - .5;
              float cell = (abs(fract(along / .05) - .5) - .25) * shows(.05, px);
              float seam = (1. - smoothstep(.006, .012 + px, abs(fract(along / 1.2) - .5) * 1.2)) * shows(.03, px);
              vec3 day = mix(vec3(.6, .665, .69), vec3(.9, .97, 1.04), up);
              totalEmissiveRadiance = day * (1. + .05 * sheet + .12 * cell - .12 * seam
                + .05 * cloud(vec2(along * .16, vWorldPoint.y * .3)));
            }`,
          )}`,
        });
      });
      return material;
    }
  }
};

/** What the file of a model can say a part is made of, as `realisticMaterial`. */
const named = new Map<unknown, keyof typeof details>([
  ["modular-belt", "belt"],
  ["strip-curtain", "curtain"],
  ["rubber", "rubber"],
  ["rolled-plate", "plate"],
  ["windscreen", "windscreen"],
]);

/**
 * Has the clear pane of a machine guard show what it reflects, more so at a
 * slant, and takes no light itself, so the sun does not turn it to milk. What
 * it reflects is held down, so the machine behind it stays easy to see.
 * Returns whether the material is such a pane.
 */
export const glaze = (material: MeshStandardMaterial): boolean => {
  // Glass that lets light through without alpha would turn solid.
  if (
    !material.transparent ||
    material.userData.realisticMaterial !== "guard"
  ) {
    return false;
  }
  Object.assign(material, { metalness: 0, roughness: 0.05 });
  alterShader(material, "guard", (shader) => {
    Object.assign(shader, {
      fragmentShader: shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `{
          vec3 mirrored = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
          float shown = min(diffuseColor.a * 9., 1.);
          float glare = min(max(mirrored.r, max(mirrored.g, mirrored.b)), .2) * shown;
          float tint = diffuseColor.a * .3;
          diffuseColor.a = glare + tint * (1. - glare);
          outgoingLight = (min(mirrored, vec3(1.)) * glare + vec3(.3, .42, .42) * tint * (1. - glare))
            / max(diffuseColor.a, 1e-4);
        }
        #include <opaque_fragment>`,
      ),
    });
  });
  return true;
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
    addDetail(
      material,
      named.get(material.userData.realisticMaterial) ?? makeOf(material),
    );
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
