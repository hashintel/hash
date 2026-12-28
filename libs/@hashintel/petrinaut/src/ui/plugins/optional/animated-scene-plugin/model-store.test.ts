/** @vitest-environment jsdom */
import { Box3, BufferGeometry, Material, Matrix4, Vector3 } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { dataUrlOf, glbOf, triangle } from "./model-file.test-helpers";
import {
  exceedsModelBudget,
  modelFit,
  modelNotices,
  modelStore,
} from "./model-store";

import type { ModelDraw } from "./draw-list";
import type { LoadedModel, ModelStates } from "./model-store";

describe("modelStore", () => {
  const pictures: AbortController[] = [];
  const open = () => {
    const picture = new AbortController();
    pictures.push(picture);
    return picture;
  };
  afterEach(() => {
    for (const picture of pictures.splice(0)) {
      picture.abort();
    }
  });

  /** The state of `url` once it has loaded or failed. */
  const settled = (url: string) =>
    vi.waitFor(() => {
      const state = modelStore.getStates().get(url);
      if (!state || state.status === "loading") {
        throw new Error("Still loading.");
      }
      return state;
    });

  /** The file of a triangle, which also declares `megabytes` of values that no mesh reads. */
  const declaring = (megabytes: number) => {
    const { json, body } = triangle;
    const values = {
      componentType: 5121,
      type: "SCALAR",
      count: (megabytes * 1024 * 1024) / 2,
    };
    return dataUrlOf(
      glbOf({ ...json, accessors: [...json.accessors, values] }, body),
    );
  };

  it("loads a file once for the pictures that ask for it, and disposes of it with the last", async () => {
    const url = declaring(0);
    const [first, second] = [open(), open()];
    modelStore.request(url, first.signal);
    modelStore.request(url, second.signal);
    const state = await settled(url);
    if (state.status !== "ready") {
      throw new Error(JSON.stringify(state));
    }
    expect(state.model.vertexCount).toBe(3);
    const disposed = vi.fn();
    state.model.primitives[0]?.geometry.addEventListener("dispose", disposed);

    first.abort();
    expect(modelStore.getStates().get(url)).toBe(state);
    expect(disposed).not.toHaveBeenCalled();

    second.abort();
    expect(modelStore.getStates().has(url)).toBe(false);
    expect(disposed).toHaveBeenCalledOnce();
  });

  it("loads no more than the open pictures have memory for, and has it back when one ends", async () => {
    const [large, other] = [declaring(400), declaring(200)];
    const [first, second] = [open(), open()];
    modelStore.request(large, first.signal);
    expect(await settled(large)).toMatchObject({ status: "ready" });

    modelStore.request(other, second.signal);
    expect(await settled(other)).toEqual({
      status: "failed",
      message:
        "The models of the open pictures need more than 512 MB of memory, the most they can take.",
    });

    first.abort();
    second.abort();
    modelStore.request(other, open().signal);
    expect(await settled(other)).toMatchObject({ status: "ready" });
  });

  it("has the memory back of a file no picture waits for any more", async () => {
    const [left, other] = [declaring(400), declaring(300)];
    const leaving = open();
    modelStore.request(left, leaving.signal);
    leaving.abort();
    expect(modelStore.getStates().has(left)).toBe(false);

    // Long enough for the first to have stopped, wherever it was.
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    modelStore.request(other, open().signal);
    expect(await settled(other)).toMatchObject({ status: "ready" });
  });

  it("holds back a file on another host until the person allows that host", () => {
    const url = "https://models.example.com/held-back.glb";
    let changes = 0;
    const listening = new AbortController();
    modelStore.subscribe(() => {
      changes += 1;
    }, listening.signal);

    const { signal } = open();
    modelStore.request(url, signal);
    modelStore.request(url, signal);
    listening.abort();
    modelStore.request("https://models.example.com/another.glb", signal);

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
