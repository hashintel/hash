/**
 * The meshes of one picture, kept from one frame to the next. Opaque solids
 * share a batch per shape and finish; translucent solids each get one
 * sortable object, so Three orders them for every camera and render pass.
 */
import {
  Box3,
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  SphereGeometry,
  Vector3,
} from "three";

import { colorAlpha, colorOf } from "../color";
import { modelFit } from "../model-store";

import type { DrawList, SolidDraw, SolidShape } from "../draw-list";
import type { ModelPrimitive, ModelStates } from "../model-store";
import type { SceneModels } from "../scene";
import type { BufferGeometry, Color } from "three";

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

/** A draw list whose models are looked up. */
type Draws = {
  /** The solids, with a box for each model that has not arrived. */
  solids: SolidDraw[];
  /** Every placement of each mesh of each model that has arrived. */
  instanced: Map<ModelPrimitive, Matrix4[]>;
  /** The box around it all, the labels too. */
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
  const instanced = new Map<ModelPrimitive, Matrix4[]>();

  for (const draw of list.models) {
    const url = models.get(draw.name);
    const state = url === undefined ? undefined : modelStates.get(url);
    if (state?.status === "ready") {
      const placed = draw.matrix
        .clone()
        .multiply(modelFit(state.model, draw.size));
      bounds.union(scratchBox.copy(state.model.box).applyMatrix4(placed));
      for (const primitive of state.model.primitives) {
        const matrices = instanced.get(primitive) ?? [];
        matrices.push(placed.clone().multiply(primitive.matrix));
        instanced.set(primitive, matrices);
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
      });
    }
  }
  for (const solid of solids) {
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
    // A fade changes opacity every frame. Keep each translucent solid in a
    // stable slot, never batch it with another: Three sorts objects, not
    // instances, including across different shapes, finishes and opacities.
    const slots = new Map<string, number>();
    const buckets = new Map<string, SolidDraw[]>();
    for (const drawn of solids) {
      const color = colorOf(drawn.color);
      const solid = {
        ...drawn,
        opacity: drawn.opacity * colorAlpha(color),
      };
      if (solid.opacity === 0) {
        continue;
      }
      const finish = `${solid.shape}:${finishOf(color)}`;
      const slot = slots.get(finish) ?? 0;
      const key =
        solid.opacity === 1 ? `${finish}:opaque` : `${finish}:${slot}`;
      if (solid.opacity < 1) {
        slots.set(finish, slot + 1);
      }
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
      }
      mesh.count = entries.length;
      for (const [index, entry] of entries.entries()) {
        if ("shape" in entry) {
          mesh.setMatrixAt(index, entry.matrix);
          mesh.setColorAt(index, colorOf(entry.color));
        } else {
          mesh.setMatrixAt(index, entry);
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
  return {
    group,
    update,
    dispose: () => {
      for (const [key, mesh] of batches) {
        release(key, mesh);
      }
    },
  };
};
