import {
  type Camera,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  Float32BufferAttribute,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  ShaderLib,
  Texture,
  Vector2,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { describe, expect, it, vi } from "vitest";

import { colorAlpha } from "../color";
import { buildDrawList } from "../draw-list";
import { homeOrbit } from "../orbit";
import { sceneCamera } from "../scene-camera";
import { maxGrainCorners } from "./brushed-steel";
import { findHall, noHall } from "./hall";
import { createMeshes, drawsOf, isPale } from "./meshes";

import type { ModelState, ModelStates } from "../model-store";
import type { SceneNode } from "../scene";

vi.mock("../color", () => ({
  colorOf: (css: string) => new Color(css),
  colorAlpha: vi.fn(() => 1),
}));

const box = (x: number, color: string, opacity = 1) => ({
  shape: "box" as const,
  color,
  opacity,
  matrix: new Matrix4().makeTranslation(x, 0, 0),
});

it("uses CSS alpha before identifying floors and only once when drawing", () => {
  const floor = {
    ...box(0, "grey"),
    matrix: new Matrix4().makeScale(10, 0.1, 10),
  };
  vi.mocked(colorAlpha).mockReturnValue(0.5);
  try {
    const draws = drawsOf(
      { solids: [floor], labels: [], models: [] },
      new Map(),
      new Map(),
    );
    const hall = findHall(draws.solids, draws.bounds, isPale);
    expect(hall.surfaces.size).toBe(0);
    const picture = createMeshes();
    picture.update(draws, undefined, hall);
    expect(picture.group.children).toMatchObject([
      { material: { transparent: true, opacity: 0.5, depthWrite: false } },
    ]);
    picture.dispose();
  } finally {
    vi.mocked(colorAlpha).mockReset();
  }
});

it("updates positions, colours and live counts without replacing the batch", () => {
  const picture = createMeshes();
  const frame = { bounds: new Box3(), instanced: new Map() };
  picture.update({ ...frame, solids: [box(-2, "red"), box(4, "green")] });
  const [mesh] = picture.group.children;
  if (!(mesh instanceof InstancedMesh)) {
    throw new Error("Expected a batch");
  }
  expect(mesh.count).toBe(2);
  picture.update({ ...frame, solids: [box(3, "blue")] });
  expect(picture.group.children[0]).toBe(mesh);
  expect(mesh.count).toBe(1);
  const position = new Matrix4();
  const color = new Color();
  mesh.getMatrixAt(0, position);
  mesh.getColorAt(0, color);
  expect(position.elements[12]).toBe(3);
  expect(color.getHexString()).toBe("0000ff");
  const release = vi.spyOn(mesh, "dispose");
  picture.update({ ...frame, solids: [box(3, "blue", 0.3)] });
  expect(release).toHaveBeenCalledOnce();
  expect(picture.group.children).toHaveLength(1);
  expect(picture.group.children[0]?.castShadow).toBe(false);
  const [fading] = picture.group.children;
  picture.update({ ...frame, solids: [box(3, "blue", 0.6)] });
  expect(picture.group.children[0]).toBe(fading);
  expect(fading).toMatchObject({ material: { opacity: 0.6 } });
  picture.update({
    ...frame,
    solids: [box(1, "blue", 0.601), box(2, "blue", 0.604), box(3, "blue", 1)],
  });
  expect(picture.group.children).toMatchObject([
    { count: 1, material: { opacity: 0.601 } },
    { count: 1, material: { opacity: 0.604 } },
    { count: 1, material: { opacity: 1 } },
  ]);
  picture.dispose();
  expect(picture.group.children).toHaveLength(0);
});

it("keeps overlapping translucent solids separately sortable from either camera side", () => {
  const picture = createMeshes();
  picture.update({
    bounds: new Box3(),
    instanced: new Map(),
    solids: [
      box(1, "red", 0.5),
      box(-1, "blue", 0.5),
      box(3, "red"),
      box(4, "blue"),
    ],
  });
  expect(picture.group.children).toMatchObject([
    { count: 1, material: { transparent: true, depthWrite: false } },
    { count: 1, material: { transparent: true, depthWrite: false } },
    { count: 2, material: { transparent: false, depthWrite: true } },
  ]);
  const camera = new PerspectiveCamera();
  const depthsFrom = (x: number) => {
    camera.position.set(x, 0, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    return picture.group.children.slice(0, 2).map((mesh) => {
      if (!(mesh instanceof InstancedMesh)) {
        throw new Error("Expected a batch");
      }
      mesh.computeBoundingSphere();
      return new Vector3()
        .copy(mesh.boundingSphere?.center ?? new Vector3())
        .project(camera).z;
    });
  };
  const [front = 0, rear = 0] = depthsFrom(10);
  expect(rear).toBeGreaterThan(front);
  const [behind = 0, ahead = 0] = depthsFrom(-10);
  expect(behind).toBeGreaterThan(ahead);
  picture.dispose();
});

it("gives a dark tinted grey a matte finish and a strong colour a painted one", () => {
  const picture = createMeshes();
  picture.update({
    bounds: new Box3(),
    instanced: new Map(),
    solids: [box(0, "#1e293b"), box(1, "#3b82f6")],
  });
  const roughness = picture.group.children.map((mesh) =>
    mesh instanceof InstancedMesh &&
    mesh.material instanceof MeshStandardMaterial
      ? mesh.material.roughness
      : null,
  );
  expect(roughness).toEqual([0.75, 0.36]);
  picture.dispose();
});

it("draws a model with a copy of its material, and lets go of the copy only", () => {
  const picture = createMeshes();
  const primitive = {
    geometry: new BoxGeometry(),
    material: new MeshStandardMaterial({ color: "#ff0000" }),
    matrix: new Matrix4(),
  };
  const modelLetGo = vi.fn();
  primitive.material.addEventListener("dispose", modelLetGo);
  picture.update({
    bounds: new Box3(),
    solids: [],
    instanced: new Map([[primitive, [{ matrix: new Matrix4() }]]]),
  });
  const [mesh] = picture.group.children;
  if (
    !(mesh instanceof InstancedMesh) ||
    !(mesh.material instanceof MeshStandardMaterial)
  ) {
    throw new Error("Expected a batch");
  }
  expect(mesh.material).not.toBe(primitive.material);
  expect(mesh.material.color.getHexString()).toBe("ff0000");
  const copyLetGo = vi.fn();
  mesh.material.addEventListener("dispose", copyLetGo);
  picture.dispose();
  expect(copyLetGo).toHaveBeenCalledOnce();
  expect(modelLetGo).not.toHaveBeenCalled();
});

it("fades a model in, glass from its own opacity, and casts a shadow once it is whole", () => {
  const picture = createMeshes();
  const steel = new MeshStandardMaterial();
  const glass = new MeshStandardMaterial({ transparent: true, opacity: 0.4 });
  const primitive = {
    geometry: new BoxGeometry(),
    material: [steel, glass],
    matrix: new Matrix4(),
  };
  const show = (shown?: number) => {
    picture.update({
      bounds: new Box3(),
      solids: [],
      instanced: new Map([[primitive, [{ matrix: new Matrix4(), shown }]]]),
    });
    return picture.group.children[0];
  };
  const fading = show(0.5);
  expect(fading).toMatchObject({
    castShadow: false,
    material: [
      { transparent: true, opacity: 0.5 },
      { transparent: true, opacity: 0.2 },
    ],
  });
  expect(show()).toBe(fading);
  expect(fading).toMatchObject({
    castShadow: true,
    material: [
      { transparent: false, opacity: 1 },
      { transparent: true, opacity: 0.4 },
    ],
  });
  // The model's own materials are shared with other pictures.
  expect(steel.transparent).toBe(false);
  picture.dispose();
});

it("draws a box for a model on its way only when its size is known, and for one that failed", () => {
  const model = (size: number | null): SceneNode => ({
    kind: "model",
    position: [5, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    name: "Crate",
    size,
    tooltip: undefined,
  });
  const drawnFor = (state: ModelState, size: number | null) =>
    drawsOf(
      buildDrawList([model(size)]),
      new Map([["Crate", "/crate.glb"]]),
      new Map([["/crate.glb", state]]),
    );
  const unknown = drawnFor({ status: "loading" }, null);
  expect(unknown.solids).toHaveLength(0);
  // The view still turns to where it will stand.
  expect(unknown.bounds.min.x).toBe(5);
  expect(drawnFor({ status: "loading" }, 3).solids).toHaveLength(1);
  expect(
    drawnFor({ status: "failed", message: "Gone." }, null).solids,
  ).toHaveLength(1);
});

describe("the tooltip along a ray", () => {
  const at = (x: number, z = 0) => ({
    position: [x, 0, z] as const,
    rotation: [0, 0, 0] as const,
    scale: [1, 1, 1] as const,
  });
  const cube = (
    x: number,
    z: number,
    rest: { tooltip?: string; opacity?: number },
  ): Extract<SceneNode, { kind: "box" }> => ({
    kind: "box",
    ...at(x, z),
    size: [1, 1, 1],
    color: "#336699",
    opacity: 1,
    ...rest,
    tooltip: rest.tooltip ? { text: rest.tooltip } : undefined,
  });
  const crate = (x: number, tooltip: string): SceneNode => ({
    kind: "model",
    ...at(x),
    name: "Crate",
    size: null,
    tooltip: { text: tooltip },
  });
  const models = new Map([["Crate", "/crate.glb"]]);
  /** An L of two boxes: the corner at the upper right is empty. */
  const ready: ModelStates = new Map([
    [
      "/crate.glb",
      {
        status: "ready",
        bytes: 0,
        model: {
          primitives: [
            new Matrix4().makeTranslation(-0.5, 0, 0),
            new Matrix4().makeTranslation(0.5, -1, 0),
            new Matrix4().makeTranslation(-0.5, -1, 0),
          ].map((matrix) => ({
            geometry: new BoxGeometry(),
            material: new MeshStandardMaterial(),
            matrix,
          })),
          vertexCount: 0,
          box: new Box3(new Vector3(-1, -1.5, -0.5), new Vector3(1, 0.5, 0.5)),
        },
      },
    ],
  ]);

  /** Reads the tooltip where the camera sees a point of the scene. */
  const scene = (
    nodes: readonly SceneNode[],
    projection: "perspective" | "orthographic" = "perspective",
    states: ModelStates = ready,
  ) => {
    const picture = createMeshes();
    const draws = drawsOf(buildDrawList(nodes), models, states);
    picture.update(draws);
    const { camera }: { camera: Camera } = sceneCamera({
      options: {
        navigation: "none",
        projection,
        camera: [0, 0, 20],
        target: [0, 0, 0],
      },
      bounds: draws.bounds,
      orbit: homeOrbit,
      aspect: 2,
    });
    return (x: number, y = 0) => {
      const { x: across, y: up } = new Vector3(x, y, 0.5).project(camera);
      const ray = new Raycaster();
      ray.setFromCamera(new Vector2(across, up), camera);
      return picture.tooltipAlong(ray)?.text ?? null;
    };
  };

  it.each(["perspective", "orthographic"] as const)(
    "tells apart copies of one shape and of one model in a %s view",
    (projection) => {
      const tooltip = scene(
        [
          cube(-6, 0, { tooltip: "left" }),
          cube(-4, 0, { tooltip: "right" }),
          crate(0, "first crate"),
          crate(4, "second crate"),
        ],
        projection,
      );
      expect([-6, -4, -5, -0.5, 3.5].map((x) => tooltip(x))).toEqual([
        "left",
        "right",
        null,
        "first crate",
        "second crate",
      ]);
      // The mesh counts, not the box around it.
      expect(tooltip(0.5)).toBeNull();
      expect(tooltip(0.5, -1)).toBe("first crate");
    },
  );

  it("is that of the box that stands in for a model on its way", () => {
    expect(scene([crate(0, "crate")], "perspective", new Map())(0, 0.5)).toBe(
      "crate",
    );
  });

  it("stops at what hides the rest, and not at what is see-through", () => {
    const behind = cube(0, 0, { tooltip: "machine" });
    expect(scene([behind, cube(0, 3, {})])(0)).toBeNull();
    expect(scene([behind, cube(0, 3, { tooltip: "" })])(0)).toBeNull();
    expect(scene([behind, cube(0, 3, { opacity: 0.4 })])(0)).toBe("machine");
    expect(
      scene([behind, cube(0, 3, { opacity: 0, tooltip: "zone" })])(0),
    ).toBe("zone");
  });

  it("is that of the nearest surface, not of the nearest box around one", () => {
    const ball: SceneNode = {
      kind: "sphere",
      ...at(0),
      radius: 2,
      color: "#336699",
      opacity: 1,
      tooltip: { text: "ball" },
    };
    // Near its rim the ball curves away behind the cube, while the box
    // around the ball still starts in front of it.
    const read = scene([ball, cube(1.8, 0.75, { tooltip: "cube" })]);
    expect(read(1.8)).toBe("cube");
    expect(read(0)).toBe("ball");
    expect(scene([ball, cube(1.8, 0.75, {})])(1.8)).toBeNull();
  });

  it("is that of the first drawn of two surfaces in one place", () => {
    const picture = createMeshes();
    const ray = new Raycaster(new Vector3(0.5, 0, 9), new Vector3(0, 0, -1));
    // A step: the ray meets its lower half, in the plane of the zone's front,
    // while the box around it starts at the upper half, nearer than the zone.
    const step = {
      geometry: new BufferGeometry().setFromPoints([
        new Vector3(-2, -1, 1),
        new Vector3(0, -1, 1),
        new Vector3(-1, 1, 1),
        new Vector3(0, -1, 0),
        new Vector3(2, -1, 0),
        new Vector3(0.5, 1, 0),
      ]),
      material: new MeshStandardMaterial(),
      matrix: new Matrix4(),
    };
    const zone = (x: number) => ({
      ...box(x, "blue", 0),
      matrix: new Matrix4().makeTranslation(x, 0, -0.5),
      tooltip: { text: "zone" },
    });
    const show = (...solids: ReturnType<typeof zone>[]) =>
      picture.update({
        bounds: new Box3(),
        solids,
        instanced: new Map([[step, [{ matrix: new Matrix4() }]]]),
      });
    show(zone(0.5));
    expect(picture.tooltipAlong(ray)?.text).toBe("zone");
    // The batch of zones is made again to hold more, and is now drawn after
    // the step.
    show(zone(0.5), zone(5), zone(8));
    expect(picture.tooltipAlong(ray)).toBeNull();
  });

  it("has an area around every part it is for, on screen", () => {
    const picture = createMeshes();
    const tooltip = { text: "machine" };
    const draws = drawsOf(
      buildDrawList([
        { ...cube(-3, 0, {}), tooltip },
        { ...cube(1, 0, {}), tooltip },
        cube(6, 0, { tooltip: "machine" }),
      ]),
      models,
      ready,
    );
    picture.update(draws);
    const areaFrom = (z: number) => {
      // Ten units from the middle to each side, and five up and down.
      const camera = new OrthographicCamera(-10, 10, 5, -5, 0, 100);
      camera.position.set(0, 0, z);
      camera.updateMatrixWorld();
      return picture.areaOf(tooltip, camera);
    };
    const area = areaFrom(20);
    expect(area?.min.x).toBeCloseTo(-0.35);
    expect(area?.max.x).toBeCloseTo(0.15);
    expect(area?.min.y).toBeCloseTo(-0.1);
    expect(area?.max.y).toBeCloseTo(0.1);
    // Part of it is behind the camera.
    expect(areaFrom(0)).toBeNull();
  });

  it("leaves the framing alone when it is on a solid that draws nothing", () => {
    const boundsOf = (...nodes: SceneNode[]) =>
      drawsOf(buildDrawList(nodes), models, ready).bounds;
    const machine = cube(0, 0, {});
    const without = boundsOf(machine);
    expect(
      boundsOf(machine, cube(9, 0, { opacity: 0, tooltip: "zone" })),
    ).toEqual(without);
    expect(boundsOf(cube(0, 0, { tooltip: "machine" }))).toEqual(without);
    // Without a tooltip, an unseen solid keeps its place in the view.
    expect(boundsOf(machine, cube(9, 0, { opacity: 0 })).max.x).toBe(9.5);
  });

  it("follows what the last frame drew", () => {
    const picture = createMeshes();
    const ray = new Raycaster(new Vector3(0, 0, 9), new Vector3(0, 0, -1));
    const show = (...nodes: SceneNode[]) =>
      picture.update(drawsOf(buildDrawList(nodes), models, ready));
    show(cube(0, 0, { tooltip: "before" }));
    expect(picture.tooltipAlong(ray)?.text).toBe("before");
    show(cube(3, 0, { tooltip: "gone by" }), cube(0, 0, { tooltip: "after" }));
    expect(picture.tooltipAlong(ray)?.text).toBe("after");
    show(cube(3, 0, { tooltip: "gone by" }));
    expect(picture.tooltipAlong(ray)).toBeNull();
  });
});

it("lets sunlight through the glass of a model and not through its frame", () => {
  const picture = createMeshes();
  const part = (material: MeshStandardMaterial) => ({
    geometry: new BoxGeometry(),
    material,
    matrix: new Matrix4(),
  });
  const draws = {
    bounds: new Box3(),
    solids: [],
    instanced: new Map(
      [
        part(new MeshStandardMaterial({ transparent: true })),
        // Glass a file describes by what it transmits is not `transparent`.
        part(new MeshPhysicalMaterial({ transmission: 0.9 })),
        part(new MeshPhysicalMaterial()),
      ].map((primitive) => [primitive, [{ matrix: new Matrix4() }]]),
    ),
  };
  const shadows = () => picture.group.children.map((mesh) => mesh.castShadow);

  picture.update(draws, { sunlight: true });
  expect(shadows()).toEqual([false, false, true]);
  // The same meshes serve both lights.
  picture.update(draws);
  expect(shadows()).toEqual([true, true, true]);
  picture.dispose();
});

describe("brushed steel", () => {
  const metal = { metalness: 1, roughness: 0.3 };
  const drawsOfParts = (
    parts: {
      geometry?: BufferGeometry;
      material: MeshStandardMaterial;
      matrix?: Matrix4;
    }[],
  ) => ({
    bounds: new Box3(),
    solids: [],
    instanced: new Map(
      parts.map(
        ({
          geometry = new BoxGeometry(),
          material,
          matrix = new Matrix4(),
        }) => [{ geometry, material, matrix }, [{ matrix: new Matrix4() }]],
      ),
    ),
  });
  const programsOf = (picture: ReturnType<typeof createMeshes>) =>
    picture.group.children.map((mesh) =>
      (
        (mesh as InstancedMesh).material as MeshStandardMaterial
      ).customProgramCacheKey(),
    );

  it("brushes the bare metal of a model and nothing else, until it is off", () => {
    const picture = createMeshes();
    const draws = drawsOfParts([
      { material: new MeshStandardMaterial(metal) },
      { material: new MeshStandardMaterial({ ...metal, metalness: 0.74 }) },
      { material: new MeshStandardMaterial({ ...metal, metalness: 0.63 }) },
      { material: new MeshStandardMaterial({ ...metal, transparent: true }) },
      {
        material: new MeshStandardMaterial({
          ...metal,
          roughnessMap: new Texture(),
        }),
      },
    ]);
    picture.update(draws);
    const plain = programsOf(picture);

    picture.update(draws, { realisticMaterials: true });
    expect(
      programsOf(picture).map((program) => program.includes("brushed-steel")),
    ).toEqual([true, true, false, false, false]);
    expect(
      picture.group.children.map(
        (mesh) =>
          ((mesh as InstancedMesh).material as MeshStandardMaterial).metalness,
      ),
    ).toEqual([1, 0.74, 0, 1, 1]);

    picture.update(draws);
    expect(programsOf(picture)).toEqual(plain);
    picture.dispose();
  });

  it("makes a part its file calls a steel chain of steel, until it is off", () => {
    const picture = createMeshes();
    const painted = { color: "#334455", metalness: 0.1, roughness: 0.42 };
    const chain = new MeshStandardMaterial(painted);
    chain.userData = { realisticMaterial: "steel-chain" };
    const other = new MeshStandardMaterial(painted);
    other.userData = { realisticMaterial: "cheese" };
    const belt = new MeshStandardMaterial({ ...painted, metalness: 1 });
    belt.userData = { realisticMaterial: "modular-belt" };
    const draws = drawsOfParts([
      { material: chain },
      { material: other },
      { material: belt },
    ]);
    const drawn = () =>
      picture.group.children.map((mesh) => {
        const material = (mesh as InstancedMesh)
          .material as MeshStandardMaterial;
        return [material.metalness, material.color.getHexString()];
      });
    picture.update(draws);
    expect(drawn()).toEqual([
      [0.1, "334455"],
      [0.1, "334455"],
      [1, "334455"],
    ]);

    picture.update(draws, { realisticMaterials: true });
    expect(drawn().map(([metalness]) => metalness)).toEqual([1, 0, 0]);
    expect(drawn()[0]?.[1]).not.toBe("334455");

    picture.update(draws);
    expect(drawn()[0]).toEqual([0.1, "334455"]);
    picture.dispose();
  });

  it("cuts a turned drink at its fill level instead of squashing it", () => {
    const picture = createMeshes();
    const outline = (rings: number, shoulder = 0.022) =>
      [
        [0, 0],
        [0.024, 0],
        [0.03, 0.008],
        ...Array.from({ length: rings }, (_, i) => [0.03, 0.02 + i * 0.001]),
        [shoulder, 0.171],
        [0.019, 0.169],
        [0, 0.169],
      ].map(([x = 0, y = 0]) => new Vector2(x, y));
    const liquid = () => {
      const material = new MeshStandardMaterial({ color: "#762813" });
      material.userData = { realisticMaterial: "liquid" };
      return material;
    };
    const turned = (points: Vector2[]) => new LatheGeometry(points, 14);
    const draws = drawsOfParts(
      [
        turned(outline(1)),
        turned(outline(1, 0.026)),
        // Open at the top: there is no lid to close the cut with.
        turned(outline(1).slice(0, -1)),
        // Too many rings to trace in a shader.
        turned(outline(40)),
        // A ring below the centre of its foot.
        turned([new Vector2(0.02, -0.004), ...outline(1)]),
        // Not turned about the upright axis.
        turned(outline(1)).scale(1.2, 1, 1),
        // Its foot is not at its origin.
        turned(outline(1)).translate(0, 0.01, 0),
      ].map((geometry) => ({ geometry, material: liquid() })),
    );
    picture.update(draws);
    expect(programsOf(picture).join()).not.toMatch(/fill-/);

    picture.update(draws, { realisticMaterials: true });
    const keys = programsOf(picture);
    expect(keys.map((key) => key.includes("|fill-"))).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
    // Each outline is its own program.
    expect(keys[0]).not.toBe(keys[1]);
    const vertexOf = (index: number) => {
      const { vertexShader, fragmentShader } = ShaderLib.physical;
      const shader = { uniforms: {}, vertexShader, fragmentShader };
      (
        (picture.group.children[index] as InstancedMesh)
          .material as MeshStandardMaterial
      ).onBeforeCompile(shader as never, undefined as never);
      return shader.vertexShader;
    };
    expect(vertexOf(0)).not.toBe(vertexOf(2));
    picture.dispose();
  });

  it("gives a part the look its file names, and keeps guards clear", () => {
    const picture = createMeshes();
    const pane = { color: "#cfe0e4", opacity: 0.16, transparent: true };
    const parts = [
      { name: "rolled-plate", look: { color: "#dddddd" } },
      { name: "windscreen", look: { color: "#223344" } },
      { name: "guard", look: pane },
      { name: "pet", look: { ...pane, metalness: 0.75 } },
      { name: "liquid", look: { color: "#762813" } },
      { name: undefined, look: pane },
    ].map(({ name, look }) => {
      const material = new MeshStandardMaterial(look);
      material.userData = { realisticMaterial: name };
      return { material };
    });
    // Without alpha, a pane of a guard would be drawn solid.
    const solid = new MeshPhysicalMaterial({ transmission: 1 });
    solid.userData = { realisticMaterial: "guard" };
    parts.push({ material: solid });
    const draws = drawsOfParts(parts);
    picture.update(draws);
    const plain = programsOf(picture);
    expect(plain.join()).not.toMatch(/detail-|guard|\|pet/);

    picture.update(draws, { realisticMaterials: true });
    expect(
      programsOf(picture).map(
        (program) => /detail-\w+|guard|pet/.exec(program)?.[0],
      ),
    ).toEqual([
      "detail-plate",
      "detail-windscreen",
      "guard",
      "pet",
      "detail-liquid",
      undefined,
      undefined,
    ]);
    const guard = (picture.group.children[2] as InstancedMesh)
      .material as MeshStandardMaterial;
    const { vertexShader, fragmentShader } = ShaderLib.physical;
    const shader = { uniforms: {}, vertexShader, fragmentShader };
    guard.onBeforeCompile(shader as never, undefined as never);
    // Without this line the pane would be drawn as before, and no error raised.
    expect(shader.fragmentShader).toContain("float glare = ");

    // The file's own material is shared, and stays as it was.
    expect(parts[2]?.material.roughness).toBe(1);

    picture.update(draws);
    expect(programsOf(picture)).toEqual(plain);
    picture.dispose();
  });

  it("draws a part its file keeps for realistic materials only while they are on", () => {
    const picture = createMeshes();
    const bolts = new MeshStandardMaterial({ color: "#334455" });
    bolts.userData = { realisticOnly: true };
    const cover = new MeshStandardMaterial({ color: "#ddeeff" });
    const draws = drawsOfParts([{ material: cover }, { material: bolts }]);
    const drawn = () =>
      picture.group.children.map((mesh) =>
        (
          (mesh as InstancedMesh).material as MeshStandardMaterial
        ).color.getHexString(),
      );
    picture.update(draws);
    expect(drawn()).toEqual(["ddeeff"]);
    picture.update(draws, { realisticMaterials: true });
    expect(drawn()).toEqual(["ddeeff", "334455"]);
    picture.update(draws);
    expect(drawn()).toEqual(["ddeeff"]);
    picture.dispose();
  });

  it("leaves glass as its file has it, and has see-through things reflect the hall", () => {
    const picture = createMeshes();
    const glass = { color: "#aaccdd", roughness: 0.8, transmission: 0.9 };
    const draws = {
      ...drawsOfParts([
        { material: new MeshPhysicalMaterial(glass) },
        { material: new MeshPhysicalMaterial({ ...glass, metalness: 0.8 }) },
      ]),
      solids: [box(0, "#aaccdd", 0.5), box(1, "#aaccdd")],
    };
    picture.update(draws, { realisticMaterials: true });
    const programs = programsOf(picture);
    expect(programs.every((name) => name.includes("reflections"))).toBe(true);
    expect(programs.map((name) => /detail-|brushed-steel/.test(name))).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(
      picture.group.children.map(
        (mesh) =>
          ((mesh as InstancedMesh).material as MeshStandardMaterial)
            .envMapIntensity,
      ),
    ).toEqual([1, 1, 0.4, 0.4]);
    picture.dispose();
  });

  it("tells what a model is made of from its colour and roughness", () => {
    const picture = createMeshes();
    const looks: [number, number, number, number, number][] = [
      [0.43, 0.255, 0.118, 0.8, 0],
      [0.46, 0.47, 0.47, 0.88, 0],
      [0.012, 0.014, 0.016, 0.82, 0],
      [0.03, 0.125, 0.125, 0.3, 0],
      // White paper on a roll, which its file says is mostly metal.
      [0.66, 0.67, 0.672, 0.42, 0.6],
    ];
    const materials = looks.map(
      ([r, g, b, roughness, metalness]) =>
        new MeshStandardMaterial({
          color: new Color(r, g, b),
          roughness,
          metalness,
        }),
    );
    picture.update(drawsOfParts(materials.map((material) => ({ material }))), {
      realisticMaterials: true,
    });
    expect(
      programsOf(picture).map(
        (program) => /detail-(?<make>\w+)/.exec(program)?.groups?.make,
      ),
    ).toEqual(["timber", "concrete", "rubber", "gloss", "coat"]);
    const { vertexShader, fragmentShader } = ShaderLib.physical;
    for (const mesh of picture.group.children) {
      const drawn = (mesh as InstancedMesh).material as MeshStandardMaterial;
      const shader = { uniforms: {}, vertexShader, fragmentShader };
      drawn.onBeforeCompile(shader as never, undefined as never);
      expect(drawn.metalness).toBe(0);
      expect(shader.vertexShader).toContain("vOwnPoint = ");
      expect(shader.fragmentShader).toContain("vec3 relief(");
      expect(shader.fragmentShader).toContain(
        "normal = relief(normal, vOwnPoint,",
      );
    }
    // The file's own material is shared, and stays as it was.
    expect(materials.at(-1)?.metalness).toBe(0.6);
    picture.dispose();
  });

  it("makes pipes of steel and paints the other plain shapes, until it is off", () => {
    const picture = createMeshes();
    const grey = box(0, "#c0c4c6");
    const draws = {
      bounds: new Box3(),
      solids: [
        grey,
        { ...grey, shape: "cylinder" as const },
        { ...grey, shape: "cylinder" as const, color: "orange" },
      ],
      instanced: new Map(),
    };
    const metalness = () =>
      picture.group.children.map(
        (mesh) =>
          ((mesh as InstancedMesh).material as MeshStandardMaterial).metalness,
      );
    picture.update(draws);
    const plain = metalness();
    picture.update(draws, { realisticMaterials: true });
    expect(metalness()).toEqual([0, 1, 0]);
    picture.update(draws);
    expect(metalness()).toEqual(plain);
    picture.dispose();
  });

  it("marks each piece of a mesh with its own size", () => {
    const picture = createMeshes();
    const geometry = mergeGeometries([
      new BoxGeometry(0.1, 2, 0.1),
      new BoxGeometry(3, 4, 0.1),
      new BoxGeometry(0.1, 0.1, 5),
    ]);
    picture.update(
      drawsOfParts([{ geometry, material: new MeshStandardMaterial(metal) }]),
      { realisticMaterials: true },
    );
    const sizes = geometry.getAttribute("grainPiece");
    // Each face of a box is a piece: 4 of the 24 corners of the box.
    expect(
      [0, 24 + 16, 48].map((corner) =>
        [0, 1, 2].map((axis) => sizes.getComponent(corner, axis)),
      ),
    ).toEqual([
      [0, 2, expect.closeTo(0.1)],
      [3, 4, 0],
      [0, expect.closeTo(0.1), 5],
    ]);
    picture.dispose();
  });

  it.each([24, -1, 0.5, NaN])(
    "draws a model whose file names a vertex it does not hold: %s",
    (missing) => {
      const picture = createMeshes();
      const geometry = new BoxGeometry(0.1, 2, 0.1);
      const held = geometry.getIndex()?.array ?? [];
      // Each corner of a triangle can be the one that is missing.
      geometry.setIndex(
        new Float32BufferAttribute(
          [...held, missing, 0, 1, 0, missing, 1, 0, 1, missing],
          1,
        ),
      );
      picture.update(
        drawsOfParts([{ geometry, material: new MeshStandardMaterial(metal) }]),
        { realisticMaterials: true },
      );
      expect(geometry.getAttribute("grainPiece").getY(0)).toBe(2);
      picture.dispose();
    },
  );

  it("counts the vertices of a long list that many meshes draw a few of", () => {
    const picture = createMeshes();
    const parts = [0.6, 0.6, 0.3].map((share) => {
      const geometry = new BufferGeometry();
      const vertices = Math.floor(maxGrainCorners * share);
      geometry.setAttribute(
        "position",
        new BufferAttribute(new Int8Array(vertices * 3), 3),
      );
      geometry.setIndex([0, 1, 2]);
      return { geometry, material: new MeshStandardMaterial(metal) };
    });
    picture.update(drawsOfParts(parts), { realisticMaterials: true });
    expect(
      parts.map(({ geometry }) => geometry.hasAttribute("grainPiece")),
    ).toEqual([true, false, true]);
    picture.dispose();
  });

  it.each([
    ["with", true],
    ["without", false],
  ])(
    "turns the grain of a disc around its own middle, and not that of a plate, %s an index",
    (_, isIndexed) => {
      const picture = createMeshes();
      const disc = new CircleGeometry(1, 48).rotateX(-Math.PI / 2);
      const indexed = mergeGeometries([
        disc.translate(4, 0, -3),
        new PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      ]);
      const geometry = isIndexed ? indexed : indexed.toNonIndexed();
      picture.update(
        drawsOfParts([{ geometry, material: new MeshStandardMaterial(metal) }]),
        { realisticMaterials: true },
      );
      const turns = geometry.getAttribute("grainTurn");
      const last = turns.count - 1;
      expect([turns.getX(0), turns.getY(0), turns.getZ(0)]).toEqual([
        expect.closeTo(4),
        expect.closeTo(-3),
        1,
      ]);
      expect(turns.getZ(last)).toBe(0);
      picture.dispose();
    },
  );

  it("stops marking pieces when a picture has gone through enough of them", () => {
    const picture = createMeshes();
    const parts = [0.6, 0.6, 0.3].map((share) => {
      const geometry = new BoxGeometry();
      const corners = Math.floor(maxGrainCorners * share);
      geometry.setIndex(new BufferAttribute(new Uint8Array(corners), 1));
      return { geometry, material: new MeshStandardMaterial(metal) };
    });
    picture.update(drawsOfParts(parts), { realisticMaterials: true });
    expect(
      parts.map(({ geometry }) => geometry.hasAttribute("grainPiece")),
    ).toEqual([true, false, true]);
    // What is left over is drawn all the same.
    expect(new Set(programsOf(picture)).size).toBe(1);
    picture.dispose();
  });

  it("counts a mesh without an index for more, as it takes longer", () => {
    const picture = createMeshes();
    const parts = [0.04, 0.02].map((share) => {
      const geometry = new BufferGeometry();
      const vertices = Math.floor(maxGrainCorners * share);
      geometry.setAttribute(
        "position",
        new BufferAttribute(new Int8Array(vertices * 3), 3),
      );
      return { geometry, material: new MeshStandardMaterial(metal) };
    });
    picture.update(drawsOfParts(parts), { realisticMaterials: true });
    expect(
      parts.map(({ geometry }) => geometry.hasAttribute("grainPiece")),
    ).toEqual([false, true]);
    picture.dispose();
  });

  it("runs the grain of a mesh by how each copy of it is placed", () => {
    const picture = createMeshes();
    const geometry = new BoxGeometry(0.1, 2, 0.1);
    const material = new MeshStandardMaterial(metal);
    const places = [new Matrix4(), new Matrix4().makeRotationZ(Math.PI / 2)];
    picture.update(
      drawsOfParts(places.map((matrix) => ({ geometry, material, matrix }))),
      { realisticMaterials: true },
    );
    const placed = picture.group.children.map((mesh) => {
      const shader = { uniforms: {}, vertexShader: "", fragmentShader: "" };
      const brushed = (mesh as InstancedMesh).material as MeshStandardMaterial;
      brushed.onBeforeCompile(shader as never, undefined as never);
      return shader.uniforms;
    });
    expect(placed).toMatchObject(
      places.map((value) => ({ grainPlace: { value } })),
    );
    picture.dispose();
  });

  it("finds its place in the shaders of the 3D library", () => {
    const picture = createMeshes();
    picture.update(
      drawsOfParts([{ material: new MeshStandardMaterial(metal) }]),
      { realisticMaterials: true },
    );
    const { material } = picture.group.children[0] as InstancedMesh;
    const { vertexShader, fragmentShader } = ShaderLib.physical;
    const shader = { uniforms: {}, vertexShader, fragmentShader };
    (material as MeshStandardMaterial).onBeforeCompile(
      shader as never,
      undefined as never,
    );
    // Without these lines the metal would be drawn plain, and no error raised.
    expect(shader.vertexShader).toContain("vGrainPoint = ");
    expect(shader.fragmentShader).toContain("diffuseColor.rgb *= 1. + ");
    expect(shader.fragmentShader).toContain(
      "reflectVec = inRoom( reflectVec )",
    );
    expect(shader.vertexShader).toContain("vWorldPoint = ");
    picture.dispose();
  });
});

describe("a hall", () => {
  const slab = (
    [x, y, z]: [number, number, number],
    size: [number, number, number],
    color: string,
  ) => ({
    shape: "box" as const,
    color,
    opacity: 1,
    matrix: new Matrix4().makeTranslation(x, y, z).scale(new Vector3(...size)),
  });
  const solids = [
    slab([0, -0.1, 0], [40, 0.2, 40], "#c5caca"),
    slab([0, 5, -20], [40, 10, 0.3], "#8f9597"),
    slab([0, 5, -19.8], [40, 4, 0.1], "#e4ecef"),
  ];
  const bounds = new Box3(
    new Vector3(-20, -0.2, -20.15),
    new Vector3(20, 10, 20),
  );
  const draws = { bounds, solids, instanced: new Map() };
  const hall = findHall(solids, bounds, isPale);
  const casting = (picture: ReturnType<typeof createMeshes>) =>
    picture.group.children
      .filter((mesh) => mesh.castShadow)
      .map((mesh) => (mesh as InstancedMesh).count)
      .toSorted((left, right) => left - right);

  it("lets the sun in through its windows, and is whole again in studio light", () => {
    const picture = createMeshes();
    picture.update(draws, { sunlight: true }, hall);
    // The floor, and the wall as the pieces above and below its window.
    expect(casting(picture)).toEqual([1, 2]);
    picture.update(draws, {}, noHall);
    // The floor and the wall share a finish.
    expect(casting(picture)).toEqual([1, 2]);
    expect(picture.group.children).toHaveLength(2);
    picture.dispose();
  });

  it("finds its place in the shaders of the 3D library for each surface", () => {
    const picture = createMeshes();
    picture.update(draws, { realisticMaterials: true }, hall);
    const { vertexShader, fragmentShader } = ShaderLib.physical;
    const changed = picture.group.children.map((mesh) => {
      const material = (mesh as InstancedMesh).material as MeshStandardMaterial;
      const shader = { uniforms: {}, vertexShader, fragmentShader };
      material.onBeforeCompile(shader as never, undefined as never);
      return ["float pour", "float rib", "inRoom( reflectVec )"].map((line) =>
        shader.fragmentShader.includes(line),
      );
    });
    expect(changed).toEqual([
      [true, false, true],
      [false, true, false],
      [false, false, false],
    ]);
    picture.dispose();
  });
});
