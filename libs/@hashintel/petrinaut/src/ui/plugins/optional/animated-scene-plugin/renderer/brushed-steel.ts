/**
 * The grain of brushed steel, drawn on the bare metal of a model: fine lines
 * along the length of each piece, or in rings on a disc, that catch the light
 * one by one.
 *
 * The grain is worked out from where a point is in its model, so it needs no
 * texture and stays on a part that moves. Its lines are drawn at a size the
 * view can show, from a millimetre or two up close to a hand's width across a
 * hall, because lines finer than a pixel would only flicker.
 */
import { BufferAttribute, MeshStandardMaterial } from "three";

import { alterShader } from "./alter-shader";

import type { BufferGeometry, Material, Matrix4 } from "three";

/**
 * The most triangle corners one picture goes through to find the pieces of its
 * metal. A small file can name far more than it holds, and the page waits
 * meanwhile. The grain of the metal left over runs level.
 */
export const maxGrainCorners = 1_000_000;

/**
 * Marks the vertices of each connected piece of a mesh with the size of that
 * piece, in the mesh's own axes. Every place the mesh is put can share them.
 */
const markPieces = (geometry: BufferGeometry, corners: number): void => {
  const { index } = geometry;
  const { position, normal } = geometry.attributes;
  if (!position) {
    return;
  }
  const { count } = position;
  const parents = new Uint32Array(count);
  // Without an index every triangle has corners of its own. The ones in one
  // place that face one way are one, as an index would have them.
  const cornerIn = index ? null : new Map<string, number>();
  for (let vertex = 0; vertex < count; vertex++) {
    parents[vertex] = vertex;
    if (cornerIn) {
      let place = `${position.getX(vertex)},${position.getY(vertex)},${position.getZ(vertex)}`;
      if (normal) {
        place += `,${normal.getX(vertex)},${normal.getY(vertex)},${normal.getZ(vertex)}`;
      }
      const first = cornerIn.get(place);
      if (first === undefined) {
        cornerIn.set(place, vertex);
      } else {
        parents[vertex] = first;
      }
    }
  }
  const pieceOf = (vertex: number): number => {
    let at = vertex;
    while (parents[at] !== at) {
      parents[at] = parents[parents[at] ?? at] ?? at;
      at = parents[at] ?? at;
    }
    return at;
  };
  const cornerAt = (at: number) => index?.getX(at) ?? at;
  for (let at = 0; at + 2 < corners; at += 3) {
    const triangle = [
      cornerAt(at),
      cornerAt(at + 1),
      cornerAt(at + 2),
    ] as const;
    // A file can name a vertex it does not hold, such as 999 or -1, which is
    // part of no piece. Looking for its piece would never end.
    if (triangle.some((corner) => parents[corner] === undefined)) {
      continue;
    }
    const piece = pieceOf(triangle[0]);
    parents[pieceOf(triangle[1])] = piece;
    parents[pieceOf(triangle[2])] = piece;
  }

  const low = new Float32Array(count * 3).fill(Infinity);
  const high = new Float32Array(count * 3).fill(-Infinity);
  for (let vertex = 0; vertex < count; vertex++) {
    const piece = pieceOf(vertex) * 3;
    for (let axis = 0; axis < 3; axis++) {
      const value = position.getComponent(vertex, axis);
      low[piece + axis] = Math.min(low[piece + axis] ?? value, value);
      high[piece + axis] = Math.max(high[piece + axis] ?? value, value);
    }
  }
  const middleOf = (piece: number, axis: number) =>
    ((high[piece + axis] ?? 0) + (low[piece + axis] ?? 0)) / 2;
  const sizeOf = (piece: number, axis: number) =>
    (high[piece + axis] ?? 0) - (low[piece + axis] ?? 0);
  // How far a piece reaches from its upright axis, squared, by its number.
  const reach = new Float32Array(count);
  for (let vertex = 0; vertex < count; vertex++) {
    const piece = pieceOf(vertex);
    reach[piece] = Math.max(
      reach[piece] ?? 0,
      (position.getX(vertex) - middleOf(piece * 3, 0)) ** 2 +
        (position.getZ(vertex) - middleOf(piece * 3, 2)) ** 2,
    );
  }
  const sizes = new Float32Array(count * 3);
  const turns = new Float32Array(count * 3);
  for (let vertex = 0; vertex < count; vertex++) {
    const number = pieceOf(vertex);
    const piece = number * 3;
    for (let axis = 0; axis < 3; axis++) {
      sizes[vertex * 3 + axis] = sizeOf(piece, axis);
    }
    // A disc is as wide as deep and has no corners past its rim.
    const wide = sizeOf(piece, 0);
    const deep = sizeOf(piece, 2);
    const isRound =
      Math.abs(wide - deep) < 0.04 * wide &&
      Math.sqrt(reach[number] ?? 0) < 0.56 * wide;
    turns[vertex * 3] = middleOf(piece, 0);
    turns[vertex * 3 + 1] = middleOf(piece, 2);
    turns[vertex * 3 + 2] = isRound ? 1 : 0;
  }
  geometry.setAttribute("grainPiece", new BufferAttribute(sizes, 3));
  geometry.setAttribute("grainTurn", new BufferAttribute(turns, 3));
};

// A rolled sheet is brushed around, so a piece is brushed upright only when it
// is much taller than wide, as a post is, and along z only when it is much
// deeper than wide: the parts of one plate then run the same way. The axis is
// 0, 1 or 2 for x, y or z of the model. Metal without marks has a size of zero,
// and its grain runs level.
const vertexHead = `
  attribute vec3 grainPiece;
  // The axis a round piece was turned on, x and z, and whether it is round.
  attribute vec3 grainTurn;
  uniform mat4 grainPlace;
  varying vec3 vGrainTurn;
  varying vec3 vGrainPoint;
  varying float vGrainAxis;
`;

const vertexBody = `
  vGrainPoint = (grainPlace * vec4(position, 1.)).xyz;
  vec3 grainSize = abs(grainPlace[0].xyz) * grainPiece.x
                 + abs(grainPlace[1].xyz) * grainPiece.y
                 + abs(grainPlace[2].xyz) * grainPiece.z;
  vGrainAxis = grainSize.y > 3. * max(grainSize.x, grainSize.z) ? 1.
             : 3. * grainSize.x >= grainSize.z ? 0. : 2.;
  // A part laid on its side is not a disc that faces up.
  vGrainTurn = vec3((grainPlace * vec4(grainTurn.x, position.y, grainTurn.y, 1.)).xz,
                    grainTurn.z * step(.99, abs(normalize(grainPlace[1].xyz).y)));
`;

const fragmentHead = `
  varying vec3 vGrainPoint;
  varying float vGrainAxis;
  varying vec3 vGrainTurn;
  float grainHash(vec2 p) {
    vec3 seed = fract(p.xyx * vec3(.1031, .103, .0973));
    seed += dot(seed, seed.yzx + 33.33);
    return fract((seed.x + seed.y) * seed.z);
  }
  // From -.5 to .5, one bump to a unit.
  float grainCloud(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(grainHash(cell), grainHash(cell + vec2(1., 0.)), f.x),
               mix(grainHash(cell + vec2(0., 1.)), grainHash(cell + 1.), f.x), f.y) - .5;
  }
  // \`p\` is along and across the grain, in metres. \`lines\` go to a metre.
  float grainLines(vec2 p, float lines) {
    return grainCloud(p * lines * vec2(.004, 1.));
  }
`;

// Each slat of a chain has worn a little differently, which shows from close by.
const slats = `
      float worn = (grainHash(floor(vGrainTurn.xy * 25. + .25)) - .5)
                 * (1. - smoothstep(.004, .012, length(climb)));
      diffuseColor.rgb *= 1. + .1 * worn;
      roughnessFactor = clamp(roughnessFactor + .045 * worn, 0., 1.);
`;

const fragmentBody = (isChain: boolean) => `
  {
    vec3 stepX = dFdx(vGrainPoint), stepY = dFdy(vGrainPoint);
    vec3 facing = cross(stepX, stepY);
    bool lying = abs(facing.y) > .75 * length(facing);
    // Which way is along the grain, and which across it, on this face.
    vec3 level = vec3(1., 0., .71), up = vec3(0., 1., 0.);
    vec3 along = vGrainAxis > .5 && vGrainAxis < 1.5 ? up
               : !lying ? level
               : vGrainAxis < .5 ? vec3(1., 0., 0.) : vec3(0., 0., 1.);
    vec3 over = along == up ? level
              : !lying ? up
              : vGrainAxis < .5 ? vec3(0., 0., 1.) : vec3(1., 0., 0.);
    vec2 grainAt = vec2(dot(vGrainPoint, along), dot(vGrainPoint, over));
    if (lying && vGrainTurn.z > .5) {
      // Turned on a lathe: the lines are rings around the axis.
      vec2 out2 = vGrainPoint.xz - vGrainTurn.xy;
      float ring = max(length(out2), 1e-4);
      over = vec3(out2.x, 0., out2.y) / ring;
      grainAt = vec2(0., ring);
    }
    vec2 climb = vec2(dot(stepX, over), dot(stepY, over));
    // The finest lines are a few pixels apart. Each size fades into the next as
    // the view comes closer.
    float size = clamp(log2(.18 / max(length(climb), 1e-7)), 3., 9.);
    float grain;
    if (lying && vGrainTurn.z < .5) {
      // Broad lines on a plate that lies flat would look like planks. It is
      // sanded in short, fine strokes that blur into a satin sheen.
      float fine = grainCloud(grainAt * vec2(9., 260.))
                 * (1. - smoothstep(.25, .8, length(climb) * 260.));
      float hand = grainCloud(grainAt * vec2(2.3, 3.1));
      float stroke = grainCloud(grainAt * vec2(5., 38.))
                   * (1. - smoothstep(.2, .7, length(climb) * 38.));
      grain = .42 * fine + .14 * stroke + .12 * hand;
      diffuseColor.rgb *= .86 + .08 * hand;
      roughnessFactor = clamp(roughnessFactor + .09 * hand + .045 * stroke, 0., 1.);
      ${isChain ? slats : ""}
    } else {
      // Rings on a disc that lies flat are finer and fainter.
      float lines = exp2(floor(size)) * (lying ? 2.5 : 1.);
      float middle = grainLines(grainAt, lines);
      grain = .5 * (middle + mix(grainLines(grainAt, lines * .5),
                                 grainLines(grainAt, lines * 2.), fract(size)));
      // From afar strong lines would look like dents.
      grain *= mix(.14, 1.9, smoothstep(3.5, 7., size)) * (lying ? .4 : 1.);
    }
    diffuseColor.rgb *= 1. + .45 * grain;
    // Never smoother than the metal was: a mirror shows the lamps as dots.
    roughnessFactor = min(roughnessFactor + .04 + .3 * max(grain, 0.), 1.);
    // Tilt the surface across the lines, which draws a highlight out over them.
    vec3 seenX = dFdx(-vViewPosition), seenY = dFdy(-vViewPosition);
    vec3 acrossX = cross(seenY, normal), acrossY = cross(normal, seenX);
    vec3 across = (climb.x * acrossX + climb.y * acrossY) * sign(dot(seenX, acrossX));
    normal = normalize(normal + .14 * grain * across / max(length(across), 1e-9));
  }
`;

/**
 * The least metalness of bare metal. A file can give plain steel 0.74, and
 * parts that are not bare metal, such as a white cover, up to 0.63.
 */
export const bareMetalness = 0.7;

/**
 * Whether a material of a model is bare metal: opaque, mostly metal, and
 * without a surface texture of its own.
 */
const isBareMetal = (material: Material): material is MeshStandardMaterial =>
  material instanceof MeshStandardMaterial &&
  !material.transparent &&
  material.metalness >= bareMetalness &&
  !material.roughnessMap &&
  !material.normalMap;

/**
 * Whether the file of a model says that a part is the steel chain of a
 * conveyor, with `"extras": { "realisticMaterial": "steel-chain" }` on its
 * material. Its own colour is for when realistic materials are off. A part
 * with textures keeps the look they give it.
 */
const isSteelChain = (material: Material): material is MeshStandardMaterial =>
  material instanceof MeshStandardMaterial &&
  material.userData.realisticMaterial === "steel-chain" &&
  !material.map &&
  !material.roughnessMap &&
  !material.normalMap;

/** Brushes the bare metal of one picture, going through `corners` at most. */
export const createBrush = (corners: number) => {
  let cornersLeft = corners;
  /**
   * Brushes `material`, which `geometry` is drawn with, when it is bare metal.
   * `place` puts the mesh in its model.
   */
  return (
    material: Material,
    geometry: BufferGeometry,
    place: Matrix4,
  ): void => {
    const isChain = isSteelChain(material);
    if (isChain) {
      material.color.setRGB(0.17, 0.185, 0.2);
      Object.assign(material, { metalness: 1, roughness: 0.34 });
    }
    if (!isBareMetal(material)) {
      return;
    }
    const vertices = geometry.attributes.position?.count ?? 0;
    const drawn = geometry.index?.count ?? vertices;
    // Many meshes of a file can share one long list of vertices and each draw
    // a few. Going through the list for each adds up, so it counts as well.
    // Without an index, finding the corners in one place takes far longer.
    const work = Math.max(vertices, drawn) * (geometry.index ? 1 : 30);
    if (!geometry.hasAttribute("grainPiece") && work <= cornersLeft) {
      cornersLeft -= work;
      markPieces(geometry, drawn);
    }
    alterShader(
      material,
      isChain ? "brushed-chain" : "brushed-steel",
      (shader) => {
        Object.assign(shader.uniforms, { grainPlace: { value: place } });
        Object.assign(shader, {
          vertexShader: `${vertexHead}${shader.vertexShader.replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>${vertexBody}`,
          )}`,
          fragmentShader: `${fragmentHead}${shader.fragmentShader.replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>${fragmentBody(isChain)}`,
          )}`,
        });
      },
    );
  };
};
