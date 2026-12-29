/**
 * The grain of brushed steel, drawn on the bare metal of a model: fine lines
 * along the length of each piece that catch the light one by one.
 *
 * The grain is worked out from where a point is in its model, so it needs no
 * texture and stays on a part that moves. Its lines are drawn at a size the
 * view can show, from a millimetre or two up close to a hand's width across a
 * hall, because lines finer than a pixel would only flicker.
 */
import { BufferAttribute, Matrix4, MeshStandardMaterial, Vector3 } from "three";

import type { BufferGeometry, Material } from "three";

/**
 * Marks the vertices of each connected piece of a mesh with the axis its grain
 * follows: 0, 1 or 2 for x, y or z of the model. A rolled sheet is brushed
 * around, so a piece is brushed upright only when it is much taller than wide,
 * as a post is.
 */
const markGrain = (geometry: BufferGeometry, place: Matrix4): void => {
  const { position } = geometry.attributes;
  const { index } = geometry;
  const corners = index?.count ?? position?.count ?? 0;
  // Many meshes of a file can share one long list of vertices and each draw a
  // few. Going through the list for every one could take hours, so the work is
  // held to what a mesh draws. Without marks, its grain runs level.
  if (
    !position ||
    position.count > corners ||
    geometry.hasAttribute("grainAxis")
  ) {
    return;
  }
  const parents = Uint32Array.from({ length: position.count }, (_, at) => at);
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

  const pieces = new Map<number, { min: Vector3; max: Vector3 }>();
  const point = new Vector3();
  for (let vertex = 0; vertex < position.count; vertex++) {
    point.fromBufferAttribute(position, vertex).applyMatrix4(place);
    const piece = pieces.get(pieceOf(vertex));
    if (piece) {
      piece.min.min(point);
      piece.max.max(point);
    } else {
      pieces.set(pieceOf(vertex), { min: point.clone(), max: point.clone() });
    }
  }
  const axes = new Map(
    [...pieces].map(([piece, { min, max }]) => {
      const { x, y, z } = max.sub(min);
      return [piece, y > 3 * Math.max(x, z) ? 1 : x >= z ? 0 : 2];
    }),
  );
  geometry.setAttribute(
    "grainAxis",
    new BufferAttribute(
      Float32Array.from(parents, (_, at) => axes.get(pieceOf(at)) ?? 0),
      1,
    ),
  );
};

const vertexHead = `
  attribute float grainAxis;
  uniform mat4 grainPlace;
  varying vec3 vGrainPoint;
  varying float vGrainAxis;
`;

const vertexBody = `
  vGrainPoint = (grainPlace * vec4(position, 1.)).xyz;
  vGrainAxis = grainAxis;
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

/**
 * Brushes `material`, which `geometry` is drawn with, when it is bare metal.
 * `place` puts the mesh in its model.
 */
export const brushSteel = (
  material: Material,
  geometry: BufferGeometry,
  place: Matrix4,
): void => {
  if (!isBareMetal(material)) {
    return;
  }
  markGrain(geometry, place);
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
