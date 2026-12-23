/** @vitest-environment jsdom */
import { Box3, BufferGeometry, Material, Matrix4, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import {
  exceedsModelBudget,
  modelFit,
  modelNotices,
  modelStore,
} from "./model-store";

import type { ModelDraw } from "./draw-list";
import type { LoadedModel, ModelStates } from "./model-store";

describe("modelStore", () => {
  it("holds back a file on another host until the person allows that host", () => {
    const url = "https://models.example.com/held-back.glb";
    let changes = 0;
    const listening = new AbortController();
    modelStore.subscribe(() => {
      changes += 1;
    }, listening.signal);

    modelStore.request(url);
    modelStore.request(url);
    listening.abort();
    modelStore.request("https://models.example.com/another.glb");

    expect(modelStore.getStates().get(url)).toEqual({
      status: "blocked",
      host: "models.example.com",
    });
    expect(changes).toBe(1);
  });
});

describe("modelNotices", () => {
  it("names each host to allow once, and each model that failed", () => {
    const models = new Map([
      ["Truck", "https://a.example.com/truck.glb"],
      ["Crate", "https://a.example.com/crate.glb"],
      ["Crane", "https://b.example.com/crane.glb"],
      ["Belt", "/models/belt.glb"],
      ["Drum", "/models/drum.glb"],
    ]);
    const states: ModelStates = new Map([
      [
        "https://a.example.com/truck.glb",
        { status: "blocked", host: "a.example.com" },
      ],
      [
        "https://a.example.com/crate.glb",
        { status: "blocked", host: "a.example.com" },
      ],
      [
        "https://b.example.com/crane.glb",
        { status: "failed", message: "The host answered 404." },
      ],
      ["/models/belt.glb", { status: "loading" }],
    ]);

    expect(modelNotices(models, states)).toEqual({
      blockedHosts: ["a.example.com"],
      failures: [{ name: "Crane", message: "The host answered 404." }],
    });
  });
});

describe("exceedsModelBudget", () => {
  const models = new Map([
    ["Truck", "/truck.glb"],
    ["Crate", "/crate.glb"],
  ]);
  const primitive = {
    geometry: new BufferGeometry(),
    material: new Material(),
    matrix: new Matrix4(),
  };
  const statesOf = (meshes: number, vertexCount: number): ModelStates =>
    new Map([
      [
        "/truck.glb",
        {
          status: "ready",
          model: {
            primitives: Array.from({ length: meshes }, () => primitive),
            vertexCount,
            box: new Box3(),
          },
        },
      ],
      ["/crate.glb", { status: "loading" }],
    ]);
  const copies = (name: string, count: number): ModelDraw[] =>
    Array.from({ length: count }, () => ({
      name,
      matrix: primitive.matrix,
      size: null,
    }));

  it("counts the meshes of every copy", () => {
    const states = statesOf(50, 100);
    expect(exceedsModelBudget(copies("Truck", 1_000), models, states)).toBe(
      false,
    );
    expect(exceedsModelBudget(copies("Truck", 1_001), models, states)).toBe(
      true,
    );
  });

  it("counts the vertices of every copy", () => {
    const states = statesOf(1, 1_000_000);
    expect(exceedsModelBudget(copies("Truck", 50), models, states)).toBe(false);
    expect(exceedsModelBudget(copies("Truck", 51), models, states)).toBe(true);
  });

  it("counts nothing for a model that is not drawn yet", () => {
    expect(
      exceedsModelBudget(copies("Crate", 100_000), models, statesOf(50, 100)),
    ).toBe(false);
  });
});

describe("modelFit", () => {
  /** A model 4 long, 2 high and 1 deep, whose origin is one of its corners. */
  const model: LoadedModel = {
    primitives: [],
    vertexCount: 0,
    box: new Box3(new Vector3(0, 0, 0), new Vector3(4, 2, 1)),
  };

  it("keeps the file's units and origin when no size is asked for", () => {
    expect(modelFit(model, null).equals(new Matrix4())).toBe(true);
  });

  it("makes the longest side the size, over the origin and on the ground", () => {
    const box = model.box.clone().applyMatrix4(modelFit(model, 2));

    expect(box.min.toArray()).toEqual([-1, 0, -0.25]);
    expect(box.max.toArray()).toEqual([1, 1, 0.25]);
  });
});
