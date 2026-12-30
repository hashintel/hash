import {
  Box3,
  BoxGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PerspectiveCamera,
  Vector3,
} from "three";
import { expect, it, vi } from "vitest";

import { createMeshes } from "./meshes";

vi.mock("../color", () => ({
  colorOf: (css: string) => new Color(css),
  colorAlpha: () => 1,
}));

const box = (x: number, color: string, opacity = 1) => ({
  shape: "box" as const,
  color,
  opacity,
  matrix: new Matrix4().makeTranslation(x, 0, 0),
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
    instanced: new Map([[primitive, [new Matrix4()]]]),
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
