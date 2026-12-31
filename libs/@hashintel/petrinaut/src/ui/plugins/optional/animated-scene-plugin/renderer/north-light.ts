/**
 * The light every animated scene is drawn under: a key light that casts
 * shadows, a bounce light, a sky light, and the room the surfaces reflect.
 * The person viewing it chooses between soft studio light and sunlight, which
 * set the same lights differently.
 */
import {
  Color,
  DataTexture,
  DirectionalLight,
  EquirectangularReflectionMapping,
  FloatType,
  HemisphereLight,
  MathUtils,
  PMREMGenerator,
  RGBAFormat,
  Scene,
  Sphere,
  Vector3,
} from "three";

import { isOriginalLight, lightLimits, originalLight } from "../scene-light";

import type { LightBase, SceneLight } from "../scene-light";
import type { Box3, WebGLRenderer } from "three";

/** Lamp light at about 2700 K, and north sky at about 10000 K. */
const warm = new Color(0xffa25a);
const cool = new Color(0xbcd3ff);

// A studio panorama with banks of tall windows. Precompute the horizontal
// and vertical profiles separately rather than exponentiating per texel.
const environment = (renderer: WebGLRenderer) => {
  const width = 512;
  const height = 256;
  const pixels = new Float32Array(width * height * 4);
  const windowLight = (
    x: number,
    y: number,
    w: number,
    h: number,
    power: number,
  ) => ({
    columns: Float32Array.from(
      { length: width },
      (_, column) => power * Math.exp(-(((column / width - x) / w) ** 12)),
    ),
    rows: Float32Array.from({ length: height }, (_, row) =>
      Math.exp(-(((row / height - y) / h) ** 10)),
    ),
  });
  const windows = [
    windowLight(0.198, 0.608, 0.071, 0.142, 3.18),
    windowLight(0.807, 0.71, 0.106, 0.094, 4.6),
    windowLight(0.31, 0.615, 0.029, 0.2, 1.27),
    windowLight(0.607, 0.574, 0.02, 0.24, 1.6),
    windowLight(0.898, 0.621, 0.062, 0.115, 3.298),
    windowLight(0.501, 0.804, 0.12, 0.088, 2.086),
    ...Array.from({ length: 8 }, (_, index) =>
      windowLight(0.354 + 0.021 * index, 0.612, 0.0092, 0.116, 3.31),
    ),
    ...Array.from({ length: 5 }, (_, index) =>
      windowLight(0.628 + 0.037 * index, 0.546, 0.0063, 0.152, 4.7),
    ),
  ];
  for (let row = 0; row < height; row++) {
    const y = row / height;
    for (let column = 0; column < width; column++) {
      const x = column / width;
      let light =
        y < 0.41
          ? 0.35 - 0.12 * y
          : y < 0.533
            ? 0.072
            : 0.197 + 0.246 * (y - 0.535);
      light += 0.07 * Math.sin(21 * x) + 0.042 * Math.cos(65 * x);
      if (y < 0.49) {
        light *= 0.89 + 0.098 * Math.sin(6 * x + 10 * y);
      }
      for (const { columns, rows } of windows) {
        light += (columns[column] ?? 0) * (rows[row] ?? 0);
      }
      if (Math.abs(y - 0.583) < 0.006 && x < 0.53) {
        light *= 0.32;
      }
      if (y < 0.51 && y > 0.443) {
        light *= 0.42;
      }
      light = Math.max(0.029, light);
      const offset = (row * width + column) * 4;
      pixels[offset] = light * (0.973 + 0.042 * Math.sin(x * 8));
      pixels[offset + 1] = light;
      pixels[offset + 2] = light * (1.019 - 0.072 * Math.sin(x * 8));
      pixels[offset + 3] = 1;
    }
  }
  const texture = new DataTexture(pixels, width, height, RGBAFormat, FloatType);
  texture.mapping = EquirectangularReflectionMapping;
  texture.needsUpdate = true;
  const generator = new PMREMGenerator(renderer);
  const map = generator.fromEquirectangular(texture);
  texture.dispose();
  generator.dispose();
  return map;
};

const looks = {
  studio: {
    key: { color: 0xf9fbff, intensity: 1.83 },
    direction: new Vector3(-12, 24, -13).normalize(),
    shadow: { radius: 8.7, intensity: 0.721 },
    sky: { color: 0xf1f6ff, ground: 0xc4b9a9, intensity: 0.612 },
    bounce: 0.536,
    reflections: 1.04,
  },
  /** From behind the scene as it is first seen, so shadows fall towards the viewer. */
  sunlight: {
    key: { color: 0xffebd0, intensity: 2.6 },
    direction: new Vector3(-8, 14, -13).normalize(),
    shadow: { radius: 2, intensity: 0.9 },
    sky: { color: 0xdfeaff, ground: 0xc9b79c, intensity: 0.4 },
    bounce: 0.2,
    reflections: 0.75,
  },
  /** Through the windows of a hall, whose own direction it takes. */
  windowSun: {
    key: { color: 0xffe2b6, intensity: 4.4 },
    shadow: { radius: 1.2, intensity: 0.95 },
    sky: { color: 0xeaf3ff, ground: 0xc6bcab, intensity: 0.6 },
    bounce: 0.5,
    reflections: 0.95,
  },
};

export const northLight = (renderer: WebGLRenderer) => {
  const scene = new Scene();
  const map = environment(renderer);
  scene.environment = map.texture;
  const key = new DirectionalLight();
  const bounce = new DirectionalLight(0xebf4ff);
  const sky = new HemisphereLight();
  bounce.position.set(11, 9, 10);
  scene.add(key, key.target, bounce, sky);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.000129;
  // Window bars are thin and their shadows long, so they need finer texels.
  // Each has a map of its own, as scenes with and without windows draw in turn.
  const plainShadow = key.shadow;
  const windowShadow = key.shadow.clone();
  windowShadow.mapSize.set(4096, 4096);
  /**
   * Turns the rig, as `fit` set it from the look, by `light`, and gives the
   * direction of its key light, within the limits of `base`.
   */
  const adjust = (
    { strength, fill, warmth, turn, height }: SceneLight,
    base: LightBase,
    direction: Vector3,
  ): Vector3 => {
    key.intensity *= strength;
    sky.intensity *= fill;
    bounce.intensity *= fill;
    // The room shows in what reflects it. More of it makes a polished floor
    // mirror the sunlit patches as a hot spot, so fill only takes it down.
    scene.environmentIntensity *= Math.min(1, Math.sqrt(fill));
    if (warmth !== 0) {
      const [lamp, heaven] = warmth > 0 ? [warm, cool] : [cool, warm];
      key.color.lerp(lamp, Math.abs(warmth) * 0.55);
      sky.color.lerp(heaven, Math.abs(warmth) * 0.2);
    }
    const limits = lightLimits[base.limits];
    const rise = MathUtils.degToRad(
      MathUtils.clamp(base.height + height, limits.lowest, limits.highest),
    );
    const bearing =
      Math.atan2(direction.z, direction.x) +
      MathUtils.degToRad(MathUtils.clamp(turn, -limits.turn, limits.turn));
    return new Vector3(
      Math.cos(rise) * Math.cos(bearing),
      Math.sin(rise),
      Math.cos(rise) * Math.sin(bearing),
    );
  };
  const fit = (
    bounds: Box3,
    sunlight: boolean,
    windowSun: Vector3 | null = null,
    /** Less light from all around than from one side, so that things have a lit and a shaded side. */
    isDeep = false,
    light: SceneLight = originalLight,
  ) => {
    const sun = sunlight ? windowSun : null;
    const plainLook = sunlight ? looks.sunlight : looks.studio;
    const look = sun ? looks.windowSun : plainLook;
    const baseDirection = sun ?? plainLook.direction;
    const base: LightBase = {
      limits: sun ? "windows" : "open",
      height: MathUtils.radToDeg(Math.asin(baseDirection.y)),
    };
    // Pictures of several editors can share the rig, so every frame sets it.
    key.color.set(look.key.color);
    key.intensity = look.key.intensity * (isDeep ? (sun ? 0.75 : 1.6) : 1);
    key.shadow = sun ? windowShadow : plainShadow;
    Object.assign(key.shadow, look.shadow);
    sky.color.set(look.sky.color);
    sky.groundColor.set(look.sky.ground);
    sky.intensity = look.sky.intensity * (isDeep ? 0.5 : 1);
    bounce.intensity = look.bounce * (isDeep ? 0.35 : 1);
    scene.environmentIntensity = look.reflections;
    // The look as it is takes none of this, so that it draws as it always did.
    const direction = isOriginalLight(light)
      ? baseDirection
      : adjust(light, base, baseDirection);
    const { center, radius } = bounds.getBoundingSphere(new Sphere());
    const extent = Math.max(0.001, radius * 1.05);
    key.target.position.copy(center);
    key.position.copy(center).addScaledVector(direction, extent * 2);
    key.shadow.normalBias = extent * 0.0009;
    const camera = key.shadow.camera;
    Object.assign(camera, {
      left: -extent,
      right: extent,
      top: extent,
      bottom: -extent,
      near: extent * 0.5,
      far: extent * 3.5,
    });
    camera.updateProjectionMatrix();
    return {
      extent,
      center,
      base: bounds.isEmpty() ? 0 : bounds.min.y,
      light: base,
    };
  };
  return {
    scene,
    key,
    fit,
    dispose: () => {
      map.dispose();
      plainShadow.dispose();
      windowShadow.dispose();
    },
  };
};
