/**
 * The meshes of one picture, kept from one frame to the next: an instanced
 * mesh for every shape, finish and opacity, whose matrices and colours each
 * frame writes again.
 */
import {
  Box2,
  Box3,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";

import { colorOf } from "../color";
import { modelFit } from "../model-store";
import { cornersOf } from "../scene-camera";

import type { DrawList, SolidDraw, SolidShape } from "../draw-list";
import type { ModelPrimitive, ModelStates } from "../model-store";
import type { Hoverable, SceneModels, SceneTooltip } from "../scene";
import type { BufferGeometry, Camera, Color, Object3D, Raycaster } from "three";

const unitGeometries: Record<SolidShape, BufferGeometry> = {
  box: new BoxGeometry(1, 1, 1),
  sphere: new SphereGeometry(1, 32, 16),
  cylinder: new CylinderGeometry(1, 1, 1, 32),
  cone: new ConeGeometry(1, 1, 32),
};

/** The box around each unit mesh, for the bounds of what is drawn. */
const unitBoxes: Record<SolidShape, Box3> = {
  box: new Box3(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5)),
  sphere: new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1)),
  cylinder: new Box3(new Vector3(-1, -0.5, -1), new Vector3(1, 0.5, 1)),
  cone: new Box3(new Vector3(-1, -0.5, -1), new Vector3(1, 0.5, 1)),
};

/** What stands in for a model whose file has not arrived: a pale box its size. */
const placeholder = { color: "#94a3b8", opacity: 0.35 };

/** One copy of a mesh of a model. */
type ModelInstance = Hoverable & { matrix: Matrix4; color?: undefined };

/** A draw list whose models are looked up. */
type Draws = {
  /** The solids, with a box for each model that has not arrived. */
  solids: SolidDraw[];
  /** Every placement of each mesh of each model that has arrived. */
  instanced: Map<ModelPrimitive, ModelInstance[]>;
  /**
   * The box around it all, the labels too. A solid that draws nothing and is
   * there for its tooltip is not in it, so it moves neither view nor light.
   */
  bounds: Box3;
};

export const drawsOf = (
  list: DrawList,
  models: SceneModels,
  modelStates: ModelStates,
): Draws => {
  const bounds = new Box3();
  const scratchBox = new Box3();
  const solids: SolidDraw[] = [...list.solids];
  const instanced = new Map<ModelPrimitive, ModelInstance[]>();

  for (const draw of list.models) {
    const url = models.get(draw.name);
    const state = url === undefined ? undefined : modelStates.get(url);
    if (state?.status === "ready") {
      const placed = draw.matrix
        .clone()
        .multiply(modelFit(state.model, draw.size));
      bounds.union(scratchBox.copy(state.model.box).applyMatrix4(placed));
      for (const primitive of state.model.primitives) {
        const instances = instanced.get(primitive) ?? [];
        instances.push({
          matrix: placed.clone().multiply(primitive.matrix),
          tooltip: draw.tooltip,
        });
        instanced.set(primitive, instances);
      }
    } else {
      const side = draw.size ?? 1;
      solids.push({
        shape: "box",
        matrix: draw.matrix
          .clone()
          .multiply(new Matrix4().makeTranslation(0, side / 2, 0))
          .scale(new Vector3(side, side, side)),
        ...placeholder,
        tooltip: draw.tooltip,
      });
    }
  }
  for (const solid of solids) {
    if (solid.opacity === 0 && solid.tooltip) {
      continue;
    }
    bounds.union(
      scratchBox.copy(unitBoxes[solid.shape]).applyMatrix4(solid.matrix),
    );
  }
  for (const label of list.labels) {
    bounds.expandByPoint(label.position);
  }
  return { solids, instanced, bounds };
};

const finishes = {
  rubber: { roughness: 0.75, metalness: 0.046 },
  steel: { roughness: 0.37, metalness: 0.59 },
  panel: { roughness: 0.33, metalness: 0.19 },
  paint: { roughness: 0.36, metalness: 0.34 },
};

/**
 * The finish a colour is given, read from its linear channels. Darkness is
 * asked first: the channels of a dark tinted grey are far apart in
 * proportion, and it is no painted colour.
 */
const finishOf = ({ r, g, b }: Color): keyof typeof finishes => {
  const peak = Math.max(r, g, b);
  if (peak < 0.09) {
    return "rubber";
  }
  if (Math.min(r, g, b) < peak * 0.45) {
    return "paint";
  }
  return peak < 0.8 ? "steel" : "panel";
};

export const createMeshes = () => {
  const group = new Group();
  const batches = new Map<string | ModelPrimitive, InstancedMesh>();
  /** What each batch draws, in the order of its instances. */
  let entriesOf = new Map<
    Object3D,
    readonly (Hoverable & { matrix: Matrix4 })[]
  >();
  const release = (key: string | ModelPrimitive, mesh: InstancedMesh) => {
    group.remove(mesh);
    mesh.dispose();
    // A batch owns its materials. Its geometry is the model store's, or a
    // unit mesh every picture shares.
    for (const material of [mesh.material].flat()) {
      material.dispose();
    }
    batches.delete(key);
  };

  const update = ({ solids, instanced }: Draws) => {
    for (const mesh of batches.values()) {
      mesh.count = 0;
    }
    entriesOf = new Map();
    // A fade changes opacity every frame. Use its slot, not the current
    // alpha, as the persistent batch key. Opaque batches always use slot 0.
    // Opacity goes in hundredths, as the editor's scenes draw it, so
    // staggered fades share at most a hundred batches.
    const slots = new Map([[1, 0]]);
    const buckets = new Map<string, SolidDraw[]>();
    for (const drawn of solids) {
      const solid = {
        ...drawn,
        opacity: Math.round(drawn.opacity * 100) / 100,
      };
      const slot = slots.get(solid.opacity) ?? slots.size;
      slots.set(solid.opacity, slot);
      const key = `${solid.shape}:${finishOf(colorOf(solid.color))}:${slot}`;
      const bucket = buckets.get(key) ?? [];
      bucket.push(solid);
      buckets.set(key, bucket);
    }

    for (const [key, entries] of [...buckets, ...instanced]) {
      const [first] = entries;
      if (!first) {
        continue;
      }
      let mesh = batches.get(key);
      if (!mesh || mesh.instanceMatrix.count < entries.length) {
        if (mesh) {
          release(key, mesh);
        }
        const capacity = 2 ** Math.ceil(Math.log2(entries.length));
        if (typeof key !== "string") {
          // Other pictures can still be using the model when this batch ends.
          // Give the batch its own material to dispose of.
          mesh = new InstancedMesh(
            key.geometry,
            Array.isArray(key.material)
              ? key.material.map((material) => material.clone())
              : key.material.clone(),
            capacity,
          );
          mesh.castShadow = true;
        } else if ("shape" in first) {
          const { opacity, shape, color } = first;
          mesh = new InstancedMesh(
            unitGeometries[shape],
            new MeshStandardMaterial({
              ...finishes[finishOf(colorOf(color))],
              opacity,
              transparent: opacity < 1,
              depthWrite: opacity === 1,
            }),
            capacity,
          );
          mesh.castShadow = opacity === 1;
        } else {
          continue;
        }
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        group.add(mesh);
        batches.set(key, mesh);
      }
      if ("shape" in first && !Array.isArray(mesh.material)) {
        mesh.material.opacity = first.opacity;
        // Nothing to draw, but the pointer still finds it.
        mesh.visible = first.opacity > 0;
      }
      mesh.count = entries.length;
      entriesOf.set(mesh, entries);
      for (const [index, entry] of entries.entries()) {
        mesh.setMatrixAt(index, entry.matrix);
        if (entry.color !== undefined) {
          mesh.setColorAt(index, colorOf(entry.color));
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
      // Translucent meshes are drawn in the order of how far their spheres
      // are, and the sphere is kept until it is asked for again.
      mesh.boundingSphere = null;
    }
    for (const [key, mesh] of batches) {
      if (!mesh.count) {
        release(key, mesh);
      }
    }
  };

  /**
   * The tooltip of the first thing `ray` meets. What lets light through and
   * has no tooltip, such as a window, does not hide what is behind it.
   */
  const tooltipAlong = (ray: Raycaster): SceneTooltip | null => {
    if (
      ![...entriesOf.values()].some((entries) =>
        entries.some(({ tooltip }) => tooltip),
      )
    ) {
      return null;
    }
    for (const { object, instanceId, face } of ray.intersectObject(group)) {
      const tooltip = entriesOf.get(object)?.[instanceId ?? -1]?.tooltip;
      if (tooltip) {
        return tooltip;
      }
      const { material } = object as InstancedMesh;
      const met = Array.isArray(material)
        ? material[face?.materialIndex ?? 0]
        : material;
      if (!met?.transparent) {
        return null;
      }
    }
    return null;
  };

  /**
   * The rectangle, in the camera's -1 to 1, around everything `tooltip` is
   * for: all parts of a machine, not only the one the pointer is on. `null`
   * when some of it is behind the camera.
   */
  const areaOf = (tooltip: SceneTooltip, camera: Camera): Box2 | null => {
    const area = new Box2();
    const seen = new Vector3();
    for (const mesh of batches.values()) {
      const { geometry } = mesh;
      for (const entry of entriesOf.get(mesh) ?? []) {
        if (entry.tooltip !== tooltip) {
          continue;
        }
        if (!geometry.boundingBox) {
          geometry.computeBoundingBox();
        }
        for (const corner of cornersOf(geometry.boundingBox ?? new Box3())) {
          corner.applyMatrix4(entry.matrix);
          if (seen.copy(corner).applyMatrix4(camera.matrixWorldInverse).z > 0) {
            return null;
          }
          corner.project(camera);
          area.expandByPoint(new Vector2(corner.x, corner.y));
        }
      }
    }
    return area;
  };
  return {
    group,
    update,
    tooltipAlong,
    areaOf,
    dispose: () => {
      for (const [key, mesh] of batches) {
        release(key, mesh);
      }
    },
  };
};
