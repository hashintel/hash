/**
 * The grain of brushed steel, drawn on the bare metal of a model: fine lines
 * along the length of each piece that catch the light one by one.
 *
 * The grain is worked out from where a point is in its model, so it needs no
 * texture and stays on a part that moves. Its lines are drawn at a size the
 * view can show, from a millimetre or two up close to a hand's width across a
 * hall, because lines finer than a pixel would only flicker.
 */
import { BufferAttribute, MeshStandardMaterial } from "three";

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
  const { position } = geometry.attributes;
  if (!position) {
    return;
  }
  const { count } = position;
  const parents = new Uint32Array(count);
  for (let vertex = 0; vertex < count; vertex++) {
    parents[vertex] = vertex;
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
  const sizes = new Float32Array(count * 3);
  for (let vertex = 0; vertex < count; vertex++) {
    const piece = pieceOf(vertex) * 3;
    for (let axis = 0; axis < 3; axis++) {
      sizes[vertex * 3 + axis] =
        (high[piece + axis] ?? 0) - (low[piece + axis] ?? 0);
    }
  }
  geometry.setAttribute("grainPiece", new BufferAttribute(sizes, 3));
};

// A rolled sheet is brushed around, so a piece is brushed upright only when it
// is much taller than wide, as a post is. The axis is 0, 1 or 2 for x, y or z of
// the model. Metal without marks has a size of zero, and its grain runs level.
const vertexHead = `
  attribute vec3 grainPiece;
  uniform mat4 grainPlace;
  varying vec3 vGrainPoint;
  varying float vGrainAxis;
`;

const vertexBody = `
  vGrainPoint = (grainPlace * vec4(position, 1.)).xyz;
  vec3 grainSize = abs(grainPlace[0].xyz) * grainPiece.x
                 + abs(grainPlace[1].xyz) * grainPiece.y
                 + abs(grainPlace[2].xyz) * grainPiece.z;
  vGrainAxis = grainSize.y > 3. * max(grainSize.x, grainSize.z) ? 1.
             : grainSize.x >= grainSize.z ? 0. : 2.;
`;

const fragmentHead = `
  varying vec3 vGrainPoint;
  varying float vGrainAxis;
  float grainHash(vec2 p) {
    vec3 seed = fract(p.xyx * vec3(.1031, .103, .0973));
    seed += dot(seed, seed.yzx + 33.33);
    return fract((seed.x + seed.y) * seed.z);
  }
  // \`p\` is along and across the grain, in metres. \`lines\` go to a metre.
  float grainLines(vec2 p, float lines) {
    p *= lines * vec2(.004, 1.);
    vec2 cell = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(grainHash(cell), grainHash(cell + vec2(1., 0.)), f.x),
               mix(grainHash(cell + vec2(0., 1.)), grainHash(cell + 1.), f.x), f.y) - .5;
  }
`;

const fragmentBody = `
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
    vec2 climb = vec2(dot(stepX, over), dot(stepY, over));
    // The finest lines are a few pixels apart. Each size fades into the next as
    // the view comes closer.
    float size = clamp(log2(.18 / max(length(climb), 1e-7)), 3., 9.);
    float lines = exp2(floor(size));
    float middle = grainLines(grainAt, lines);
    float grain = .5 * (middle + mix(grainLines(grainAt, lines * .5),
                                     grainLines(grainAt, lines * 2.), fract(size)));
    // From afar strong lines would look like dents.
    grain *= mix(.14, 1.9, smoothstep(3.5, 7., size));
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
 * Whether a material of a model is bare metal: opaque, all metal, and without
 * a surface texture of its own. A coated panel is part metal.
 */
const isBareMetal = (material: Material): material is MeshStandardMaterial =>
  material instanceof MeshStandardMaterial &&
  !material.transparent &&
  material.metalness >= 0.9 &&
  !material.roughnessMap &&
  !material.normalMap;

/** Brushes the bare metal of one picture. */
export const createBrush = () => {
  let cornersLeft = maxGrainCorners;
  /**
   * Brushes `material`, which `geometry` is drawn with, when it is bare metal.
   * `place` puts the mesh in its model.
   */
  return (
    material: Material,
    geometry: BufferGeometry,
    place: Matrix4,
  ): void => {
    if (!isBareMetal(material)) {
      return;
    }
    const vertices = geometry.attributes.position?.count ?? 0;
    const corners = geometry.index?.count ?? vertices;
    // Many meshes of a file can share one long list of vertices and each draw
    // a few. Those go unmarked, as going through the list for each adds up.
    if (
      !geometry.hasAttribute("grainPiece") &&
      vertices <= corners &&
      corners <= cornersLeft
    ) {
      cornersLeft -= corners;
      markPieces(geometry, corners);
    }
    Object.assign(material, {
      customProgramCacheKey: () => "brushed-steel",
      onBeforeCompile: (shader: Parameters<Material["onBeforeCompile"]>[0]) => {
        Object.assign(shader.uniforms, { grainPlace: { value: place } });
        Object.assign(shader, {
          vertexShader: `${vertexHead}${shader.vertexShader.replace(
            "#include <begin_vertex>",
            `#include <begin_vertex>${vertexBody}`,
          )}`,
          fragmentShader: `${fragmentHead}${shader.fragmentShader.replace(
            "#include <normal_fragment_maps>",
            `#include <normal_fragment_maps>${fragmentBody}`,
          )}`,
        });
      },
    });
  };
};
