/**
 * The meshes of one picture, kept from one frame to the next. Opaque solids
 * share a batch per shape and finish; translucent solids each get one
 * sortable object, so Three orders them for every camera and render pass.
 */
import {
  Box2,
  Box3,
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Ray,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";

import { colorAlpha, colorOf } from "../color";
import { isRealisticOnly, modelFit } from "../model-store";
import { cornersOf } from "../scene-camera";
import { createBrush, maxGrainCorners } from "./brushed-steel";
import { noHall } from "./hall";
import { createReflections } from "./reflections";
import { coat, glaze, shapeMaterial, surfaceMaterial } from "./surfaces";

import type { DrawList, SolidDraw, SolidShape } from "../draw-list";
import type { ModelPrimitive, ModelStates } from "../model-store";
import type { Hoverable, SceneModels, SceneTooltip } from "../scene";
import type { SceneLook } from "../scene-look";
import type { Hall, Surface } from "./hall";
import type { Camera, Color, Intersection, Material, Raycaster } from "three";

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

/**
 * What stands in for a model whose file has not arrived: a pale box its size.
 * One on its way with no size given has nothing: a box of a made-up size
 * would only mislead.
 */
const placeholder = { color: "#94a3b8", opacity: 0.35 };

/** One copy of a mesh of a model. */
type ModelInstance = Hoverable & {
  matrix: Matrix4;
  /** How much of the model shows, from 0 to 1, while it fades in. */
  shown?: number;
  color?: undefined;
};

type Entry = Hoverable & { matrix: Matrix4 };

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
  arriving?: ReadonlyMap<string, number>,
): Draws => {
  const bounds = new Box3();
  const scratchBox = new Box3();
  // Hall detection and rendering must agree on which surfaces are opaque.
  const solids = list.solids.map((solid) => {
    const alpha = colorAlpha(colorOf(solid.color));
    return alpha === 1 ? solid : { ...solid, opacity: solid.opacity * alpha };
  });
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
          shown: arriving?.get(url ?? ""),
        });
        instanced.set(primitive, instances);
      }
    } else if (state?.status === "loading" && draw.size === null) {
      // The view still leaves room for it.
      bounds.expandByPoint(new Vector3().setFromMatrixPosition(draw.matrix));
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
    if (solid.tooltip && solid.opacity === 0) {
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

/** Whether a shape is round and a pale, plain grey, as pipes and rollers are. */
const isPipe = ({ shape, color }: SolidDraw): boolean => {
  const { r, g, b } = colorOf(color);
  const peak = Math.max(r, g, b);
  return (
    (shape === "cylinder" || shape === "sphere") &&
    peak > 0.35 &&
    peak < 0.8 &&
    Math.min(r, g, b) > peak * 0.85
  );
};

/** Whether a colour is light enough for the pane of a window. */
export const isPale = (color: string): boolean =>
  finishOf(colorOf(color)) === "panel";

/**
 * Shows `shown` of a model's batch, from 0 to 1. `own` are the materials of
 * the model, which the batch has copies of.
 */
const fadeBatch = (
  batch: InstancedMesh,
  own: ModelPrimitive["material"],
  shown: number,
): void => {
  const sources = [own].flat();
  for (const [index, material] of [batch.material].flat().entries()) {
    const source = sources[index];
    if (!source) {
      continue;
    }
    const transparent = source.transparent || shown < 1;
    material.opacity = source.opacity * shown;
    if (material.transparent !== transparent) {
      material.transparent = transparent;
      // The shader of an opaque material ignores its opacity.
      material.needsUpdate = true;
    }
  }
};

const boxOf = (geometry: BufferGeometry): Box3 => {
  if (!geometry.boundingBox) {
    geometry.computeBoundingBox();
  }
  return geometry.boundingBox ?? new Box3();
};

/** How many corners of triangles share a box: 64 triangles. */
const runLength = 64 * 3;

type Runs = { geometry: BufferGeometry; boxes: Box3[] };
const runs = new WeakMap<BufferGeometry, Runs>();

/**
 * The triangles of a geometry in runs, each with the box around it, so that a
 * ray through a large model tests only the few it comes near. Triangles next
 * to each other in a file are mostly next to each other in the model. A run is
 * picked with the draw range of a second geometry that shares the corners, so
 * the one on screen is left alone.
 */
const runsOf = (source: BufferGeometry): Runs => {
  const known = runs.get(source);
  if (known) {
    return known;
  }
  const { index } = source;
  const position = source.getAttribute("position");
  const geometry = new BufferGeometry()
    .setIndex(index)
    .setAttribute("position", position);
  geometry.groups = source.groups;
  const boxes: Box3[] = [];
  const corner = new Vector3();
  const count = index?.count ?? position.count;
  for (let start = 0; start < count; start += runLength) {
    const box = new Box3();
    for (let i = start; i < Math.min(start + runLength, count); i++) {
      box.expandByPoint(
        corner.fromBufferAttribute(position, index?.getX(i) ?? i),
      );
    }
    boxes.push(box);
  }
  const made = { geometry, boxes };
  runs.set(source, made);
  return made;
};

/** Whether light passes through a material, by its alpha or as real glass. */
const isGlass = (material: Material): boolean =>
  material.transparent ||
  (material instanceof MeshPhysicalMaterial && material.transmission > 0);

/** Drawn to the shadow map alone. */
const shadeMaterial = new MeshBasicMaterial({
  colorWrite: false,
  depthWrite: false,
});

/** Finding the grain of its bare metal goes through `grainCorners` at most. */
export const createMeshes = (grainCorners = maxGrainCorners) => {
  const group = new Group();
  const batches = new Map<string | ModelPrimitive, InstancedMesh>();
  /** Brushes bare metal, while the look asks for realistic materials. */
  let brush: ReturnType<typeof createBrush> | null = null;
  const reflections = createReflections();
  /** What stands in the sun for walls with windows. It is not seen itself. */
  let shade: InstancedMesh | null = null;
  const shadeWith = (boxes: readonly Matrix4[]) => {
    if (shade && shade.count !== boxes.length) {
      group.remove(shade);
      shade.dispose();
      shade = null;
    }
    if (!boxes.length) {
      return;
    }
    if (!shade) {
      shade = new InstancedMesh(
        unitGeometries.box,
        shadeMaterial,
        boxes.length,
      );
      shade.castShadow = true;
      shade.frustumCulled = false;
      group.add(shade);
    }
    for (const [index, matrix] of boxes.entries()) {
      shade.setMatrixAt(index, matrix);
    }
    shade.instanceMatrix.needsUpdate = true;
  };
  /** What each batch draws, in the order of its instances. */
  let entriesOf = new Map<InstancedMesh, readonly Entry[]>();
  const release = (key: string | ModelPrimitive, mesh: InstancedMesh) => {
    group.remove(mesh);
    mesh.dispose();
    // A batch owns its materials. Its geometry is the model store's, or a
    // unit mesh every picture shares.
    for (const material of [mesh.material].flat()) {
      if (material instanceof MeshStandardMaterial) {
        reflections.remove(material);
      }
      material.dispose();
    }
    batches.delete(key);
  };

  /**
   * Under `sunlight`, the see-through parts of a model, such as the glass of
   * a window, cast no shadow. The faint shadows of studio light keep them.
   */
  const update = (
    { solids, instanced }: Draws,
    { sunlight = false, realisticMaterials = false }: Partial<SceneLook> = {},
    hall: Hall = noHall,
  ) => {
    if (realisticMaterials !== (brush !== null)) {
      // A material is brushed as its batch is made, so make them again.
      brush = realisticMaterials ? createBrush(grainCorners) : null;
      for (const [key, mesh] of batches) {
        release(key, mesh);
      }
      if (!realisticMaterials) {
        reflections.dispose();
      }
    }
    const letsSunIn = sunlight && hall.sun !== null;
    shadeWith(letsSunIn ? hall.openWalls : []);
    for (const mesh of batches.values()) {
      mesh.count = 0;
    }
    entriesOf = new Map();
    // A fade changes opacity every frame. Keep each translucent solid in a
    // stable slot, never batch it with another: Three sorts objects, not
    // instances, including across different shapes, finishes and opacities.
    const slots = new Map<string, number>();
    const buckets = new Map<string, SolidDraw[]>();
    const surfaceOf = new Map<string | ModelPrimitive, Surface | undefined>();
    for (const solid of solids) {
      if (solid.opacity === 0 && !solid.tooltip) {
        continue;
      }
      const finish = `${solid.shape}:${finishOf(colorOf(solid.color))}`;
      // Invisible tooltip zones need picking but no depth sorting.
      let slot = solid.opacity === 1 ? "opaque" : "hidden";
      if (solid.opacity > 0 && solid.opacity < 1) {
        const index = slots.get(finish) ?? 0;
        slot = String(index);
        slots.set(finish, index + 1);
      }
      const surface = hall.surfaces.get(solid);
      const key = `${finish}:${slot}:${surface ?? (brush && isPipe(solid) ? "pipe" : "")}`;
      surfaceOf.set(key, surface);
      const bucket = buckets.get(key) ?? [];
      bucket.push(solid);
      buckets.set(key, bucket);
    }

    for (const [key, entries] of [...buckets, ...instanced]) {
      const [first] = entries;
      if (
        !first ||
        (!brush && typeof key !== "string" && isRealisticOnly(key.material))
      ) {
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
          for (const material of [mesh.material].flat()) {
            if (!brush || !(material instanceof MeshStandardMaterial)) {
              continue;
            }
            if (isGlass(material)) {
              reflections.add(material, glaze(material) ? 1 : 0.4);
            } else {
              if (!coat(material, key.geometry)) {
                brush(material, key.geometry, key.matrix);
              }
              reflections.add(material, 1);
            }
          }
        } else if ("shape" in first) {
          const { opacity, shape, color } = first;
          const surface = surfaceOf.get(key);
          const finish = finishes[finishOf(colorOf(color))];
          const isRound = key.endsWith(":pipe");
          const isOpaque = opacity === 1;
          const material =
            brush && surface
              ? surfaceMaterial(surface)
              : brush && isOpaque
                ? shapeMaterial(finish, isRound)
                : new MeshStandardMaterial({
                    ...finish,
                    opacity,
                    transparent: opacity < 1,
                    depthWrite: opacity === 1,
                  });
          if (brush && (!surface || surface === "floor")) {
            reflections.add(material, 1);
          }
          mesh = new InstancedMesh(unitGeometries[shape], material, capacity);
        } else {
          continue;
        }
        mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        group.add(mesh);
        batches.set(key, mesh);
      }
      if (typeof key !== "string") {
        const shown = ("shown" in first ? first.shown : undefined) ?? 1;
        fadeBatch(mesh, key.material, shown);
        // A shadow has no half: it comes with the whole model.
        mesh.castShadow =
          shown === 1 &&
          (!sunlight || [key.material].flat().some((met) => !isGlass(met)));
      }
      if ("shape" in first && !Array.isArray(mesh.material)) {
        mesh.material.opacity = first.opacity;
        const surface = surfaceOf.get(key);
        mesh.castShadow =
          first.opacity === 1 &&
          !(letsSunIn && (surface === "wall" || surface === "window"));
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
    // This runs on every frame drawn under the pointer. Go through the boxes
    // the ray enters from the nearest on, and stop at the first that starts
    // behind what was met. Of surfaces in one place, the first drawn counts.
    const entered: {
      mesh: InstancedMesh;
      entry: Entry;
      index: number;
      order: number;
      distance: number;
    }[] = [];
    const { origin } = ray.ray;
    const matrix = new Matrix4();
    const inverse = new Matrix4();
    const localRay = new Ray();
    const point = new Vector3();
    for (const mesh of batches.values()) {
      const box = boxOf(mesh.geometry);
      for (const [index, entry] of (entriesOf.get(mesh) ?? []).entries()) {
        mesh.getMatrixAt(index, matrix);
        // Scaled to nothing, it has no inside for the ray to enter.
        if (matrix.determinant() === 0) {
          continue;
        }
        localRay.copy(ray.ray).applyMatrix4(inverse.copy(matrix).invert());
        const order = entered.length;
        if (box.containsPoint(localRay.origin)) {
          entered.push({ mesh, entry, index, order, distance: 0 });
        } else if (localRay.intersectBox(box, point)) {
          const distance = point.applyMatrix4(matrix).distanceTo(origin);
          entered.push({ mesh, entry, index, order, distance });
        }
      }
    }
    entered.sort((one, other) => one.distance - other.distance);

    const probe = new Mesh<BufferGeometry, Material | Material[]>();
    const hits: Intersection[] = [];
    let nearest = Infinity;
    let nearestOrder = Infinity;
    let found: SceneTooltip | null = null;
    for (const { mesh, entry, index, order, distance } of entered) {
      // A box and a surface in one place can differ by a rounding error.
      if (distance > nearest * (1 + 1e-6)) {
        break;
      }
      const { geometry, boxes } = runsOf(mesh.geometry);
      probe.geometry = geometry;
      probe.material = mesh.material;
      mesh.getMatrixAt(index, matrix);
      probe.matrixWorld = matrix;
      localRay.copy(ray.ray).applyMatrix4(inverse.copy(matrix).invert());
      hits.length = 0;
      for (const [run, box] of boxes.entries()) {
        if (localRay.intersectsBox(box)) {
          geometry.setDrawRange(run * runLength, runLength);
          probe.raycast(ray, hits);
        }
      }
      for (const hit of hits) {
        const met = Array.isArray(mesh.material)
          ? mesh.material[hit.face?.materialIndex ?? 0]
          : mesh.material;
        const first =
          hit.distance < nearest ||
          (hit.distance === nearest && order < nearestOrder);
        if (first && (entry.tooltip || !met?.transparent)) {
          nearest = hit.distance;
          nearestOrder = order;
          found = entry.tooltip ?? null;
        }
      }
    }
    return found;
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
      const box = boxOf(mesh.geometry);
      for (const entry of entriesOf.get(mesh) ?? []) {
        if (entry.tooltip !== tooltip) {
          continue;
        }
        for (const corner of cornersOf(box)) {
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
  /** What a picture of the scene for its reflections leaves out. */
  const glass = () =>
    [...batches.values()].filter(
      (mesh) => mesh.visible && [mesh.material].flat().some(isGlass),
    );
  return {
    group,
    update,
    reflections,
    glass,
    tooltipAlong,
    areaOf,
    dispose: () => {
      for (const [key, mesh] of batches) {
        release(key, mesh);
      }
      shadeWith([]);
      reflections.dispose();
    },
  };
};
