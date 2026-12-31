/**
 * What is done to a frame after its meshes are drawn: shading where
 * surfaces meet, read from the depth of the frame, the air of a hall when
 * asked for, then a soft clip of the highlights on the way to the screen.
 */
import {
  Box3,
  Color,
  DepthTexture,
  HalfFloatType,
  Matrix4,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

import type {
  DirectionalLight,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from "three";

/** The air of a hall, which is drawn only with realistic materials. */
export type Air = {
  /** What the hall holds, which the air fills as far as the walls are high. */
  room: Box3;
  /** How much of it, from 0 for none to 1. */
  amount: number;
  /** Sunlight through windows. Without it, the air is only haze. */
  sun: DirectionalLight | null;
  /** The walls of the hall, which hold the air that sunlight lights. */
  walls: readonly Matrix4[];
};

const unitBox = new Box3(
  new Vector3(-0.5, -0.5, -0.5),
  new Vector3(0.5, 0.5, 0.5),
);

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0., 1.);
  }`;

// A frame is the lower left corner of textures that are as large as the
// largest picture drawn: `size` is the frame's, in pixels, and `used` the part
// of a texture it takes. A sample past the frame's edge reads the edge.
const common = `
  varying vec2 vUv;
  uniform vec2 size, used;
  vec2 inFrame(vec2 uv) {
    return clamp(uv, .5 / size, 1. - .5 / size) * used;
  }
  float hash(vec2 p) {
    vec3 seed = fract(p.xyx * .1031);
    seed += dot(seed, seed.yzx + 33.33);
    return fract((seed.x + seed.y) * seed.z);
  }`;

// Reconstruct view positions for either projection. Use the nearer neighbour
// on each axis so the normal doesn't span a silhouette. Short-range samples
// darken contacts wherever they occur, without a baked factory footprint.
const ambient = `${common}
  uniform sampler2D depthMap;
  uniform mat4 unproject, world;
  uniform float radius, spread, base, floorReach, touch, bevel, level;
  vec3 positionAt(vec2 uv) {
    vec4 p = unproject * vec4(uv * 2. - 1., texture2D(depthMap, inFrame(uv)).r * 2. - 1., 1.);
    return p.xyz / (p.w * radius);
  }
  void main() {
    if (texture2D(depthMap, inFrame(vUv)).r >= 1.) {
      gl_FragColor = vec4(1., 0., 0., 1.);
      return;
    }
    vec3 p = positionAt(vUv);
    vec2 dx = vec2(1. / size.x, 0.), dy = vec2(0., 1. / size.y);
    vec3 left = p - positionAt(vUv - dx), right = positionAt(vUv + dx) - p;
    vec3 down = p - positionAt(vUv - dy), up = positionAt(vUv + dy) - p;
    vec3 normal = normalize(cross(abs(left.z) < abs(right.z) ? left : right,
                                  abs(down.z) < abs(up.z) ? down : up));
    // An outer edge is never quite sharp: a narrow rounding catches the light.
    float edge = 0.;
    if (bevel > 0.) {
      float pixel = max(min(length(left), length(right)), min(length(down), length(up)));
      for (int i = 0; i < 8; i++) {
        float turn = float(i) * .785398;
        // From the middle of a pixel: depth read between two is off its face.
        vec2 aside = floor(bevel * vec2(cos(turn), sin(turn)) + .5);
        vec3 delta = positionAt(vUv + aside / size) - p;
        float away = length(delta);
        // Past an outline is something else, further off than a step across a face.
        edge = max(edge, max(0., -dot(normal, delta) / (away + 1e-6) - .12)
                         * (1. - smoothstep(4., 7., away / (pixel * bevel + 1e-6))));
      }
      edge = smoothstep(.0, .5, edge) * (.45 + .55 * smoothstep(-.2, .7, (mat3(world) * normal).y));
    }
    float phase = hash(gl_FragCoord.xy) * 6.283185;
    vec2 dir = vec2(cos(phase), sin(phase));
    float occ = 0., contact = 0.;
    for (int i = 0; i < 28; i++) {
      dir = mat2(-.73737, .67549, -.67549, -.73737) * dir;
      float k = (float(i) + .5) / 28.;
      vec2 offset = dir * (1.3 + spread * (.031 * k + .943 * k * k));
      vec3 delta = positionAt(vUv + offset / size) - p;
      float distanceToSample = length(delta);
      float facing = max(0., dot(normal, delta) / (distanceToSample + .0001) - .077);
      occ += facing * max(0., 1. - distanceToSample * distanceToSample);
      contact += facing * max(0., 1. - distanceToSample * 4.);
    }
    // The floor is drawn at two thirds of its light, which sets what stands
    // on it apart: a face that looks up and lies near the lowest point of
    // what stays. The lowest point is asked for because a floor need not be
    // at y = 0.
    float height = (world * vec4(p * radius, 1.)).y - base;
    float upward = (mat3(world) * normal).y;
    // Where the floor is known, joints and low plinths on it are dimmed on all
    // sides: a side left out would be a bright line around each.
    float floorMask = max(level, smoothstep(.96, 1., upward)) * (1. - smoothstep(.21, .32, height / floorReach));
    float shade = max(.108, 1. - occ * .128) * max(.4, 1. - contact * .09 * touch);
    gl_FragColor = vec4(shade, p.z, normal.z, mix(1., .67, floorMask) * (1. + .55 * edge));
  }`;

// The air of a hall. Things further away than what the view looks at take a
// little of its colour, and the sunlight that windows let in lights it.
const airPart = `
  uniform sampler2D shaftMap;
  uniform vec3 airColor, shaftColor;
  uniform float hazeAmount, hazeReach, hazeFrom, shaftAmount;
  uniform vec2 shaftSize, shaftUsed;
  vec3 air(vec3 color) {
    float depth = texture2D(depthMap, inFrame(vUv)).r;
    // From where this pixel's ray starts, which in a parallel view is a
    // point of its own and not the camera.
    vec4 view = unproject * vec4(vUv * 2. - 1., depth * 2. - 1., 1.);
    vec4 near = unproject * vec4(vUv * 2. - 1., -1., 1.);
    // Past what a half float holds, there is nothing.
    float away = depth < 1. ? min(length(view.xyz / view.w - near.xyz / near.w), 6e4) : 6e4;
    if (depth < 1.) {
      color = mix(color, airColor, hazeAmount * (1. - exp(-max(0., away - hazeFrom) / hazeReach)));
    }
    #ifdef SHAFTS
    // Gathered at half size: each sample counts by how near its depth is to
    // this pixel's own, read at full size, so light stays off nearer edges.
    float sum = 0., total = 0.;
    for (int i = 0; i < 13; i++) {
      float angle = 2.4 * float(i);
      vec2 offset = i == 0 ? vec2(0.) : (.75 + float(i) * .35) * vec2(cos(angle), sin(angle));
      vec2 uv = clamp(vUv + offset / shaftSize, .5 / shaftSize, 1. - .5 / shaftSize) * shaftUsed;
      vec4 there = texture2D(shaftMap, uv);
      float weight = 1. / (1. + pow(abs(there.y - away) / (.03 * away + .001), 2.));
      sum += weight * there.x;
      total += weight;
    }
    color += shaftColor * shaftAmount * sum / max(total, 1e-4);
    #endif
    return color;
  }`;

// Sunlight let in by the windows, gathered along each ray through the air of
// the hall. A scene draws no roof, so light that could only have come in
// through one is left out: the air is lit only by light that crossed the
// outline of the walls below their top.
const shaftPass = `${common}
  uniform sampler2D depthMap;
  uniform sampler2DShadow shadowMap;
  uniform mat4 unproject, world, shadowMatrix;
  uniform vec3 sunDirection;
  uniform vec4 footprint, walls;
  uniform float floorY, roof, reach, shadowBias;
  void main() {
    float depth = texture2D(depthMap, inFrame(vUv)).r;
    vec4 view = unproject * vec4(vUv * 2. - 1., depth * 2. - 1., 1.);
    vec4 near = unproject * vec4(vUv * 2. - 1., -1., 1.);
    // Each ray starts on the near plane: in a parallel view, not at the camera.
    vec3 eye = (world * vec4(near.xyz / near.w, 1.)).xyz;
    vec3 ray = mat3(world) * (view.xyz / view.w - near.xyz / near.w);
    float farthest = depth < 1. ? min(length(ray), 6e4) : 6e4;
    vec3 dir = normalize(ray);
    // Where the ray is inside the walls, from the floor to their top.
    vec3 across = 1. / (sign(dir) * max(abs(dir), 1e-6) + vec3(equal(dir, vec3(0.))) * 1e-6);
    vec3 one = (vec3(footprint.x, floorY, footprint.y) - eye) * across;
    vec3 other = (vec3(footprint.z, roof, footprint.w) - eye) * across;
    vec3 enter = min(one, other), leave = max(one, other);
    float t0 = max(max(enter.x, enter.y), max(enter.z, 0.));
    float t1 = min(min(leave.x, leave.y), min(leave.z, farthest));
    // Towards the sun, where light leaves the walls' outline.
    vec2 toSun = 1. / (sign(sunDirection.xz) * max(abs(sunDirection.xz), 1e-6) + vec2(equal(sunDirection.xz, vec2(0.))) * 1e-6);
    float lit = 0.;
    if (t1 > t0) {
      float stepLength = (t1 - t0) / 24.;
      float t = t0 + hash(gl_FragCoord.xy) * stepLength;
      for (int i = 0; i < 24; i++) {
        vec3 p = eye + dir * t;
        // Lit only by light that crossed the walls below their top: what
        // came in above them would have come through a roof.
        vec2 a = (walls.xy - p.xz) * toSun, b = (walls.zw - p.xz) * toSun;
        vec2 into = min(a, b), outOf = max(a, b);
        float leaves = min(outOf.x, outOf.y);
        if (leaves > max(max(into.x, into.y), 0.) && p.y + sunDirection.y * leaves < roof) {
          vec4 there = shadowMatrix * vec4(p, 1.);
          lit += texture(shadowMap, vec3(there.xy / there.w, there.z / there.w + shadowBias));
        }
        t += stepLength;
      }
      lit *= stepLength;
    }
    // Most of the light goes on forwards: looking towards the sun, more of it.
    float phase = .84 / pow(1.16 - .8 * dot(dir, sunDirection), 1.5);
    gl_FragColor = vec4(lit / reach * phase, farthest, 0., 1.);
  }`;

const composite = `${common}
  uniform sampler2D imageMap, ambientMap;
  uniform float contrast;
  vec3 softClip(vec3 color) {
    float peak = max(max(color.r, color.g), color.b);
    if (peak < .685) return color;
    float value = 1. - .099225 / (peak - .37);
    return mix(color * (value / peak), vec3(value), 1. - 1. / (1. + .25 * (peak - value)));
  }
  #ifdef AIR
  uniform sampler2D depthMap;
  uniform mat4 unproject;
  ${airPart}
  #endif
  void main() {
    // Blending leaves the image premultiplied, and only a frame drawn without
    // a background has alpha below one: shade the colour, then multiply back.
    vec4 image = texture2D(imageMap, inFrame(vUv));
    vec3 color = image.rgb / max(image.a, .0001);
    vec4 center = texture2D(ambientMap, inFrame(vUv));
    float sum = center.x * 1.45, total = 1.45;
    for (int i = 0; i < 12; i++) {
      float angle = 2.4 * float(i);
      vec2 offset = (1. + float(i) * .183) * vec2(cos(angle), sin(angle));
      vec3 sampleAo = texture2D(ambientMap, inFrame(vUv + offset / size)).xyz;
      float weight = 1. / (1. + abs(sampleAo.y - center.y) * 8. + abs(sampleAo.z - center.z) * 1.2);
      sum += weight * sampleAo.x;
      total += weight;
    }
    float light = center.w;
    if (contrast > 0.) {
      // A bright edge is as smooth as the picture under it.
      vec2 px = 1. / size;
      light = .4 * light + .15 * (texture2D(ambientMap, inFrame(vUv + vec2(px.x, 0.))).w
        + texture2D(ambientMap, inFrame(vUv - vec2(px.x, 0.))).w
        + texture2D(ambientMap, inFrame(vUv + vec2(0., px.y))).w
        + texture2D(ambientMap, inFrame(vUv - vec2(0., px.y))).w);
    }
    color *= light * pow(sum / total, .809);
    if (contrast > 0.) {
      float luma = max(dot(color, vec3(.2126, .7152, .0722)), .0001);
      // Only what is dark: more light would burn out white covers.
      color *= pow(min(luma / .42, 1.), contrast);
    }
    #ifdef AIR
    color = air(color);
    #endif
    color *= 1. - .155 * pow(length(vUv - .5) * 1.19, 2.);
    gl_FragColor = vec4(softClip(color * vec3(.994, 1., 1.012) * 1.01), 1.);
    #include <colorspace_fragment>
    gl_FragColor.rgb += (hash(gl_FragCoord.xy) - .5) * .011;
    gl_FragColor = vec4(gl_FragColor.rgb * image.a, image.a);
  }`;

export const createPostProcess = (renderer: WebGLRenderer) => {
  const image = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    depthTexture: new DepthTexture(1, 1),
    samples: 4,
  });
  const occlusion = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    depthBuffer: false,
  });
  // Half as many pixels each way as the frame: light in the air has no edges
  // of its own, and the composite keeps it off nearer ones.
  const shafts = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    depthBuffer: false,
  });
  const uniforms = {
    imageMap: { value: image.texture },
    depthMap: { value: image.depthTexture },
    ambientMap: { value: occlusion.texture },
    unproject: { value: new Matrix4() },
    world: { value: new Matrix4() },
    base: { value: 0 },
    size: { value: new Vector2() },
    used: { value: new Vector2(1, 1) },
    radius: { value: 1 },
    floorReach: { value: 1 },
    touch: { value: 1 },
    bevel: { value: 0 },
    level: { value: 0 },
    contrast: { value: 0 },
    spread: { value: 1 },
    shaftMap: { value: shafts.texture },
    shadowMap: { value: null as DepthTexture | null },
    shadowMatrix: { value: new Matrix4() },
    shadowBias: { value: 0 },
    sunDirection: { value: new Vector3() },
    footprint: { value: new Vector4() },
    walls: { value: new Vector4() },
    floorY: { value: 0 },
    roof: { value: 0 },
    reach: { value: 1 },
    airColor: { value: new Color() },
    shaftColor: { value: new Color() },
    hazeAmount: { value: 0 },
    hazeReach: { value: 1 },
    hazeFrom: { value: 0 },
    shaftAmount: { value: 0 },
    shaftSize: { value: new Vector2(1, 1) },
    shaftUsed: { value: new Vector2(1, 1) },
  };
  const pass = (fragmentShader: string, defines: Record<string, string> = {}) =>
    new ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      defines,
      depthTest: false,
      depthWrite: false,
    });
  const shade = pass(ambient);
  const finish = pass(composite);
  // Compiled when first asked for, so that a frame without air pays nothing.
  let scatter: ShaderMaterial | null = null;
  let hazy: ShaderMaterial | null = null;
  let hazyLit: ShaderMaterial | null = null;
  const quad = new FullScreenQuad(shade);
  const hall = new Box3();
  const render = (
    scene: Scene,
    camera: OrthographicCamera | PerspectiveCamera,
    {
      extent,
      center,
      base,
      ground,
    }: { extent: number; center: Vector3; base: number; ground: number | null },
    { width, height }: { width: number; height: number },
    /**
     * What the view looks at, for shade that stays close to where things touch
     * and is stronger there.
     */
    focus: Vector3 | null,
    air: Air | null = null,
  ) => {
    const shared = renderer.domElement;
    for (const target of [image, occlusion]) {
      // Sizing a target sets its viewport to all of it, so the frame's
      // corner is named after.
      target.setSize(shared.width, shared.height);
      target.viewport.set(0, 0, width, height);
      target.scissor.set(0, 0, width, height);
      target.scissorTest = true;
    }
    renderer.setViewport(0, 0, width, height);
    renderer.setScissor(0, 0, width, height);
    renderer.setScissorTest(true);
    uniforms.size.value.set(width, height);
    uniforms.used.value.set(width / shared.width, height / shared.height);
    uniforms.unproject.value.copy(camera.projectionMatrixInverse);
    uniforms.world.value.copy(camera.matrixWorld);
    const span =
      "top" in camera
        ? camera.top - camera.bottom
        : camera.getViewSize(
            camera.position.distanceTo(focus ?? center),
            new Vector2(),
          ).y;
    const reach = extent * 0.12;
    // Shade gathers within a set share of the view, so a close view has none
    // of the wide dark outlines that suit a whole hall.
    const radius = focus ? Math.min(reach, span * 0.09) : reach;
    uniforms.radius.value = radius;
    // Where the floor is known, only what lies on it is dimmed, and not the top
    // of every machine.
    const floor = focus ? ground : null;
    uniforms.base.value = floor ?? base;
    uniforms.level.value = floor === null ? 0 : 1;
    uniforms.floorReach.value = floor === null ? reach : reach * 0.1;
    uniforms.touch.value = focus ? 4 : 1;
    // A few pixels: about a centimetre where a scene is drawn in metres.
    uniforms.bevel.value = focus
      ? Math.min(3, Math.max(1.2, (height * 0.008) / span))
      : 0;
    uniforms.contrast.value = focus ? 0.16 : 0;
    uniforms.spread.value = Math.min(
      125,
      Math.max(9, (height * radius) / span),
    );
    // Air is measured from what the view looks at, which every realistic
    // view names.
    const drawn = air && focus ? { ...air, focus } : null;
    const amount = drawn?.amount ?? 0;
    // Air fills the room, and the walls there with windows as high as they
    // are: a hall with walls on one side still has air in front of them.
    hall.makeEmpty();
    for (const wall of drawn?.walls ?? []) {
      hall.union(unitBox.clone().applyMatrix4(wall));
    }
    uniforms.walls.value.set(hall.min.x, hall.min.z, hall.max.x, hall.max.z);
    if (drawn && !hall.isEmpty()) {
      hall.min.x = Math.min(hall.min.x, drawn.room.min.x);
      hall.min.z = Math.min(hall.min.z, drawn.room.min.z);
      hall.max.x = Math.max(hall.max.x, drawn.room.max.x);
      hall.max.z = Math.max(hall.max.z, drawn.room.max.z);
    }
    const sun =
      drawn?.sun &&
      !hall.isEmpty() &&
      hall.max.x - hall.min.x > 1e-3 &&
      hall.max.z - hall.min.z > 1e-3
        ? drawn.sun
        : null;
    if (drawn) {
      uniforms.hazeAmount.value = 0.16 * amount;
      uniforms.hazeReach.value = extent * 0.7;
      // From what the view looks at, along the view: the air between a
      // camera and what it looks at is none that a person looks through.
      uniforms.hazeFrom.value = camera.position.distanceTo(drawn.focus);
      uniforms.airColor.value.setRGB(
        ...((sun ? [0.6, 0.595, 0.58] : [0.56, 0.6, 0.64]) as [
          number,
          number,
          number,
        ]),
      );
    }
    try {
      renderer.setRenderTarget(image);
      renderer.render(scene, camera);
      renderer.setRenderTarget(occlusion);
      quad.material = shade;
      quad.render(renderer);
      const shadowMap = sun?.shadow.map?.depthTexture;
      if (sun && shadowMap) {
        const [shaftWidth, shaftHeight] = [width, height].map((side) =>
          Math.max(1, Math.ceil(side / 2)),
        ) as [number, number];
        const [allWidth, allHeight] = [shared.width, shared.height].map(
          (side) => Math.max(1, Math.ceil(side / 2)),
        ) as [number, number];
        shafts.setSize(allWidth, allHeight);
        shafts.viewport.set(0, 0, shaftWidth, shaftHeight);
        shafts.scissor.set(0, 0, shaftWidth, shaftHeight);
        shafts.scissorTest = true;
        uniforms.shaftSize.value.set(shaftWidth, shaftHeight);
        uniforms.shaftUsed.value.set(
          shaftWidth / allWidth,
          shaftHeight / allHeight,
        );
        const { shadow, color, intensity } = sun;
        uniforms.shadowMap.value = shadowMap;
        uniforms.shadowMatrix.value.copy(shadow.matrix);
        uniforms.shadowBias.value = shadow.bias;
        uniforms.sunDirection.value
          .subVectors(sun.position, sun.target.position)
          .normalize();
        uniforms.footprint.value.set(
          hall.min.x,
          hall.min.z,
          hall.max.x,
          hall.max.z,
        );
        uniforms.roof.value = hall.max.y;
        uniforms.floorY.value = ground ?? base;
        uniforms.reach.value = extent;
        // A brighter sun lights more of the air.
        uniforms.shaftColor.value.copy(color).multiplyScalar(intensity);
        uniforms.shaftAmount.value = 0.0455 * amount;
        scatter ??= pass(shaftPass);
        renderer.setRenderTarget(shafts);
        quad.material = scatter;
        quad.render(renderer);
      }
      if (drawn) {
        quad.material =
          sun && shadowMap
            ? (hazyLit ??= pass(composite, { AIR: "", SHAFTS: "" }))
            : (hazy ??= pass(composite, { AIR: "" }));
      } else {
        quad.material = finish;
      }
    } finally {
      renderer.setRenderTarget(null);
    }
    quad.render(renderer);
  };
  return {
    render,
    dispose: () => {
      image.dispose();
      occlusion.dispose();
      shafts.dispose();
      shade.dispose();
      finish.dispose();
      scatter?.dispose();
      hazy?.dispose();
      hazyLit?.dispose();
      quad.dispose();
    },
  };
};
