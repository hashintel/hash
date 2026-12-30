/**
 * The scene as its own metal, glass and floor reflect it, in place of the
 * studio every scene reflects otherwise. It is taken from one point, once the
 * models are there, and shows only what stays in place. It is taken again when
 * the light, the models, the hidden layers, the room or the code change, and
 * not as the camera or the colours of a state do. A scene that is no room keeps the studio.
 */
import {
  CubeCamera,
  HalfFloatType,
  PMREMGenerator,
  ShaderChunk,
  Vector3,
  WebGLCubeRenderTarget,
} from "three";

import { alterShader } from "./alter-shader";

import type {
  Box3,
  Group,
  MeshStandardMaterial,
  Object3D,
  Scene,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";

const faceSize = 256;

// A reflection taken from one point fits only that point. Follow the ray to
// the side of the room it meets, and look there from where it was taken.
const inRoom = `
  uniform vec3 roomLow, roomHigh, roomEye;
  uniform bool roomSeen;
  vec3 inRoom(vec3 ray) {
    if (!roomSeen) return ray;
    vec3 from = clamp(vWorldPoint, roomLow, roomHigh);
    vec3 safe = mix(vec3(1e-5), ray, step(vec3(1e-5), abs(ray)));
    vec3 far = max((roomLow - from) / safe, (roomHigh - from) / safe);
    return normalize(from + ray * min(far.x, min(far.y, far.z)) - roomEye);
  }
`;

const reflectRay =
  "reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );";

export const createReflections = () => {
  const uniforms = {
    roomLow: { value: new Vector3() },
    roomHigh: { value: new Vector3() },
    roomEye: { value: new Vector3() },
    roomSeen: { value: false },
  };
  let taken: {
    by: WebGLRenderer;
    of: string;
    code: object;
    room: Box3;
    /** None when it could not be taken, which is not tried on every frame. */
    map: WebGLRenderTarget | null;
  } | null = null;
  const materials = new Set<MeshStandardMaterial>();

  const show = (map: WebGLRenderTarget | null) => {
    uniforms.roomSeen.value = map !== null;
    for (const material of materials) {
      material.envMap = map?.texture ?? null;
    }
  };

  const drop = () => {
    show(null);
    taken?.map?.dispose();
    taken = null;
  };

  /** Has `material` reflect the scene, `strength` times as bright as it is. */
  const add = (material: MeshStandardMaterial, strength: number): void => {
    materials.add(material);
    Object.assign(material, {
      envMap: taken?.map?.texture ?? null,
      envMapIntensity: strength,
    });
    alterShader(material, "reflections", (shader) => {
      Object.assign(shader.uniforms, uniforms);
      Object.assign(shader, {
        fragmentShader: shader.fragmentShader
          .replace(
            "#include <lights_fragment_end>",
            "iblIrradiance *= .55;\n#include <lights_fragment_end>",
          )
          .replace(
            "#include <envmap_physical_pars_fragment>",
            `${inRoom}${ShaderChunk.envmap_physical_pars_fragment.replace(
              reflectRay,
              `${reflectRay}\nreflectVec = inRoom( reflectVec );`,
            )}`,
          ),
      });
    });
  };

  /**
   * Takes the reflection of `scene`, unless the one there is `of` the same
   * light, layers and models of the same `code`, in about the same room. `prepare`
   * gives what to draw in place of `moving`, without `glass`, and where from.
   * Without a room there is none.
   */
  const take = (
    renderer: WebGLRenderer,
    scene: Scene,
    {
      of,
      code,
      room,
      moving,
      prepare,
    }: {
      of: string;
      code: object;
      room: Box3 | null;
      moving: Object3D;
      prepare: () => {
        eye: Vector3;
        group: Group;
        glass: readonly Object3D[];
        dispose: () => void;
      };
    },
  ): void => {
    if (!room) {
      drop();
      return;
    }
    const reach = room.min.distanceTo(room.max);
    if (
      taken?.by === renderer &&
      taken.of === of &&
      taken.code === code &&
      taken.room.min.distanceTo(room.min) < reach * 0.02 &&
      taken.room.max.distanceTo(room.max) < reach * 0.02
    ) {
      return;
    }
    drop();
    const taking = { by: renderer, of, code, room: room.clone() };
    taken = { ...taking, map: null };
    const target = new WebGLCubeRenderTarget(faceSize, { type: HalfFloatType });
    const camera = new CubeCamera(reach / 2000, reach * 2, target);
    const generator = new PMREMGenerator(renderer);
    const { background, backgroundIntensity } = scene;
    const { shadowMap } = renderer;
    let still: ReturnType<typeof prepare> | null = null;
    try {
      still = prepare();
      // The room is seen from inside, so that every ray meets the side it is
      // looked up on.
      const inset = room.getSize(new Vector3()).multiplyScalar(-0.05);
      room.clone().expandByVector(inset).clampPoint(still.eye, camera.position);
      scene.remove(moving);
      scene.add(still.group);
      for (const pane of still.glass) {
        pane.visible = false;
      }
      // Past the open side and the missing roof of a hall is the studio, whose
      // lamps and dark corners give steel its contrast.
      Object.assign(scene, {
        background: scene.environment,
        backgroundIntensity: scene.environmentIntensity,
      });
      // The six sides share one shadow map.
      shadowMap.autoUpdate = false;
      shadowMap.needsUpdate = true;
      camera.update(renderer, scene);
      taken = { ...taking, map: generator.fromCubemap(target.texture) };
    } finally {
      // Every picture shares the scene and the shadows, so they come first.
      Object.assign(scene, { background, backgroundIntensity });
      shadowMap.autoUpdate = true;
      scene.add(moving);
      if (still) {
        scene.remove(still.group);
        still.dispose();
      }
      generator.dispose();
      target.dispose();
    }
    uniforms.roomLow.value.copy(room.min);
    uniforms.roomHigh.value.copy(room.max);
    uniforms.roomEye.value.copy(camera.position);
    show(taken.map);
  };

  return {
    add,
    remove: (material: MeshStandardMaterial) => materials.delete(material),
    take,
    dispose: () => {
      drop();
      materials.clear();
    },
  };
};
