/** @vitest-environment jsdom */
import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Texture,
  Vector3,
} from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  exceedsModelBudget,
  modelFit,
  modelNotices,
  modelStore,
} from "./model-store";

import type { ModelDraw } from "./draw-list";
import type { LoadedModel, ModelStates } from "./model-store";
import type { LoadingManager } from "three";

const { fetchFile, parseFile } = vi.hoisted(() => ({
  fetchFile: vi.fn<typeof import("./read-glb").fetchGlb>(),
  parseFile: vi.fn(),
}));
vi.mock("./read-glb", () => ({ fetchGlb: fetchFile, maxDecodedBytes: 100 }));
vi.mock("three/addons/loaders/GLTFLoader.js", () => ({
  GLTFLoader: class {
    constructor(private readonly manager: LoadingManager) {}
    parseAsync = () => parseFile(this.manager);
  },
}));

describe("modelStore", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 1 });
  });
  afterEach(() => {
    // Every picture is closed by now: free the models they left behind.
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("releases a failed embedded texture even when the model still loads", async () => {
    const picture = new AbortController();
    const revoke = vi.fn<typeof URL.revokeObjectURL>();
    vi.stubGlobal(
      "URL",
      class extends URL {
        static override revokeObjectURL = revoke;
      },
    );
    parseFile.mockImplementationOnce((manager: LoadingManager) => {
      manager.itemError("blob:https://example.com/texture");
      manager.itemError("data:image/png;base64,AAAA");
      return Promise.resolve({ scene: new Mesh() });
    });
    try {
      modelStore.subscribe(vi.fn(), picture.signal)(["/textured.glb"]);
      await vi.waitFor(() =>
        expect(modelStore.getStates().get("/textured.glb")?.status).toBe(
          "ready",
        ),
      );
      expect(revoke).toHaveBeenCalledExactlyOnceWith(
        "blob:https://example.com/texture",
      );
    } finally {
      picture.abort();
      vi.unstubAllGlobals();
    }
  });

  it("sizes a model by what always shows, and not by parts kept for realistic materials", async () => {
    const picture = new AbortController();
    const cover = new Mesh(new BoxGeometry(2, 1, 1));
    // The bounds a file states are taken as they are: reading every vertex again
    // for each part would hold the page up.
    cover.geometry.boundingBox = new Box3(new Vector3(), new Vector3(3, 1, 1));
    const bolts = new Mesh(
      new BoxGeometry(4, 4, 4),
      new MeshStandardMaterial({ userData: { realisticOnly: true } }),
    );
    // A part can hang under the one it is on.
    parseFile.mockResolvedValue({ scene: cover.add(bolts) });
    try {
      modelStore.subscribe(vi.fn(), picture.signal)(["/bolted.glb"]);
      await vi.waitFor(() =>
        expect(modelStore.getStates().get("/bolted.glb")?.status).toBe("ready"),
      );
      const state = modelStore.getStates().get("/bolted.glb");
      const model = state?.status === "ready" ? state.model : null;
      expect(model?.primitives).toHaveLength(2);
      expect(model?.box.getSize(new Vector3()).toArray()).toEqual([3, 1, 1]);
    } finally {
      picture.abort();
    }
  });

  it("reserves space through parsing and sharing, and frees it for a file on screen", async () => {
    const first = new AbortController();
    const second = new AbortController();
    const pending = Promise.withResolvers<{ scene: Mesh }>();
    fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 51 });
    parseFile
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ scene: new Mesh() });
    const edit = modelStore.subscribe(vi.fn(), second.signal);
    const status = (url: string) => modelStore.getStates().get(url)?.status;
    try {
      modelStore.subscribe(vi.fn(), first.signal)(["/one"]);
      edit(["/one", "/two"]);
      await vi.waitFor(() => expect(status("/two")).toBe("failed"));
      expect(parseFile).toHaveBeenCalledOnce();
      pending.resolve({ scene: new Mesh() });
      await vi.waitFor(() => expect(status("/one")).toBe("ready"));
      first.abort();
      edit(["/one", "/three"]);
      await vi.waitFor(() => expect(status("/three")).toBe("failed"));
      expect(parseFile).toHaveBeenCalledOnce();
      edit(["/three"]);
      await vi.waitFor(() => expect(status("/three")).toBe("ready"));
      expect(status("/two")).toBeUndefined();
    } finally {
      pending.resolve({ scene: new Mesh() });
      first.abort();
      second.abort();
    }
  });

  it("bounds concurrent loads and skips abandoned queued files", async () => {
    const picture = new AbortController();
    const edit = modelStore.subscribe(vi.fn(), picture.signal);
    const pending = Promise.withResolvers<{ scene: Mesh }>();
    fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 50 });
    parseFile.mockReturnValue(pending.promise);
    try {
      edit(["/a", "/b", "/c", "/d"]);
      await vi.waitFor(() =>
        expect(parseFile.mock.calls.length).toBeGreaterThan(0),
      );
      expect(fetchFile).toHaveBeenCalledTimes(2);
      edit(["/b", "/d"]);
      pending.reject(new Error("Invalid model"));
      await vi.waitFor(() =>
        expect(modelStore.getStates().get("/d")?.status).toBe("failed"),
      );
      expect(fetchFile).toHaveBeenCalledTimes(3);
      expect(parseFile).toHaveBeenCalledTimes(3);
    } finally {
      pending.resolve({ scene: new Mesh() });
      picture.abort();
    }
  });

  it("holds back a file on another host until the person allows that host", () => {
    const url = "https://models.example.com/held-back.glb";
    let changes = 0;
    const listening = new AbortController();
    const request = modelStore.subscribe(() => {
      changes += 1;
    }, listening.signal);

    request([url]);
    request([url]);

    expect(modelStore.getStates().get(url)).toEqual({
      status: "blocked",
      host: "models.example.com",
    });
    expect(changes).toBe(1);
    listening.abort();
    modelStore.allowHost("models.example.com");
    expect(fetchFile).not.toHaveBeenCalled();
    expect(modelStore.getStates().has(url)).toBe(false);
  });

  it("keeps a shared file until a minute after the last picture closes", async () => {
    const first = new AbortController();
    const second = new AbortController();
    const texture = new Texture();
    const mesh = new Mesh(
      new BufferGeometry(),
      new MeshStandardMaterial({ map: texture }),
    );
    const disposed = [mesh.geometry, mesh.material, texture].map((resource) =>
      vi.spyOn(resource, "dispose"),
    );
    parseFile.mockResolvedValue({ scene: mesh });
    const url = "/shared.glb";
    const redraw = vi.fn();
    modelStore.subscribe(redraw, first.signal)([url]);
    const edit = modelStore.subscribe(redraw, second.signal);
    edit([url, url]);
    await vi.waitFor(() =>
      expect(modelStore.getStates().get(url)?.status).toBe("ready"),
    );
    first.abort();
    expect(fetchFile).toHaveBeenCalledTimes(1);
    for (const dispose of disposed) {
      expect(dispose).not.toHaveBeenCalled();
    }
    edit([]);
    second.abort();
    // A picture that ended before it began does not hold the file.
    modelStore.subscribe(redraw, AbortSignal.abort());
    vi.advanceTimersByTime(59_000);
    for (const dispose of disposed) {
      expect(dispose).not.toHaveBeenCalled();
    }
    vi.advanceTimersByTime(1_000);
    for (const dispose of disposed) {
      expect(dispose).toHaveBeenCalledTimes(1);
    }
    expect(modelStore.getStates().has(url)).toBe(false);
  });

  it("shows a model the last picture left behind without loading it again", async () => {
    const closed = new AbortController();
    const reopened = new AbortController();
    parseFile.mockResolvedValue({ scene: new Mesh() });
    const url = "/left-behind.glb";
    modelStore.subscribe(vi.fn(), closed.signal)([url]);
    await vi.waitFor(() =>
      expect(modelStore.getStates().get(url)?.status).toBe("ready"),
    );
    closed.abort();
    vi.advanceTimersByTime(59_000);
    try {
      modelStore.subscribe(vi.fn(), reopened.signal)([url]);
      expect(modelStore.getStates().get(url)?.status).toBe("ready");
      // The new picture keeps it past the minute the last one started.
      vi.advanceTimersByTime(60_000);
      expect(modelStore.getStates().get(url)?.status).toBe("ready");
      expect(fetchFile).toHaveBeenCalledOnce();
    } finally {
      reopened.abort();
    }
  });

  it("drops the model out of view longest, also one an open picture keeps", async () => {
    const closed = new AbortController();
    const open = new AbortController();
    const status = (url: string) => modelStore.getStates().get(url)?.status;
    fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 30 });
    parseFile.mockImplementation(() => Promise.resolve({ scene: new Mesh() }));
    const show = modelStore.subscribe(vi.fn(), open.signal);
    try {
      show(["/hidden-late"]);
      await vi.waitFor(() => expect(status("/hidden-late")).toBe("ready"));
      modelStore.subscribe(vi.fn(), closed.signal)(["/left-early"]);
      await vi.waitFor(() => expect(status("/left-early")).toBe("ready"));
      closed.abort();
      // Loaded first, it goes out of view last.
      show([], true);
      fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 50 });
      show(["/new"], true);
      await vi.waitFor(() => expect(status("/new")).toBe("ready"));
      expect(status("/left-early")).toBeUndefined();
      expect(status("/hidden-late")).toBe("ready");
    } finally {
      open.abort();
    }
  });

  it("finishes a load out of view in place of models no picture uses", async () => {
    const closed = new AbortController();
    const open = new AbortController();
    const status = (url: string) => modelStore.getStates().get(url)?.status;
    parseFile.mockImplementation(() => Promise.resolve({ scene: new Mesh() }));
    fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 60 });
    modelStore.subscribe(vi.fn(), closed.signal)(["/left-behind"]);
    await vi.waitFor(() => expect(status("/left-behind")).toBe("ready"));
    closed.abort();
    const fetched = Promise.withResolvers<{
      data: ArrayBuffer;
      bytes: number;
    }>();
    fetchFile.mockReturnValue(fetched.promise);
    const show = modelStore.subscribe(vi.fn(), open.signal);
    try {
      show(["/brief"]);
      show([], true);
      fetched.resolve({ data: new ArrayBuffer(1), bytes: 60 });
      await vi.waitFor(() => expect(status("/brief")).toBe("ready"));
      expect(status("/left-behind")).toBeUndefined();
    } finally {
      open.abort();
    }
  });

  it.each([
    ["lets go of", false],
    ["keeps", true],
  ])(
    "makes room by dropping the model that went unused first, of those a picture %s",
    async (_, keep) => {
      const picture = new AbortController();
      const show = modelStore.subscribe(vi.fn(), picture.signal);
      const status = (url: string) => modelStore.getStates().get(url)?.status;
      fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 30 });
      parseFile.mockImplementation(() =>
        Promise.resolve({ scene: new Mesh() }),
      );
      try {
        show(["/early"]);
        await vi.waitFor(() => expect(status("/early")).toBe("ready"));
        show(["/early", "/late"]);
        await vi.waitFor(() => expect(status("/late")).toBe("ready"));
        show(["/early"], keep);
        show([], keep);
        fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 50 });
        show(["/new"], keep);
        await vi.waitFor(() => expect(status("/new")).toBe("ready"));
        expect(status("/late")).toBeUndefined();
        expect(status("/early")).toBe("ready");
      } finally {
        picture.abort();
      }
    },
  );

  it("finishes a load that is kept while hidden, and shows it again without another", async () => {
    const picture = new AbortController();
    const show = modelStore.subscribe(vi.fn(), picture.signal);
    const status = (url: string) => modelStore.getStates().get(url)?.status;
    parseFile.mockResolvedValue({ scene: new Mesh() });
    try {
      show(["/brief"]);
      show([], true);
      expect(fetchFile.mock.calls[0]?.[1]?.aborted).toBe(false);
      await vi.waitFor(() => expect(status("/brief")).toBe("ready"));
      show(["/brief"], true);
      show([], true);
      expect(fetchFile).toHaveBeenCalledOnce();
      show([]);
      expect(status("/brief")).toBe("ready");
      expect(fetchFile).toHaveBeenCalledOnce();
    } finally {
      picture.abort();
    }
  });

  it("gives the space of hidden models to one on screen, and never of shown ones", async () => {
    const first = new AbortController();
    const second = new AbortController();
    const show = modelStore.subscribe(vi.fn(), first.signal);
    const showElsewhere = modelStore.subscribe(vi.fn(), second.signal);
    const status = (url: string) => modelStore.getStates().get(url)?.status;
    fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 40 });
    parseFile.mockImplementation(() => Promise.resolve({ scene: new Mesh() }));
    try {
      show(["/hidden", "/shared"]);
      showElsewhere(["/shared"]);
      await vi.waitFor(() => expect(status("/hidden")).toBe("ready"));
      await vi.waitFor(() => expect(status("/shared")).toBe("ready"));
      show(["/wanted"], true);
      await vi.waitFor(() => expect(status("/wanted")).toBe("ready"));
      expect(status("/hidden")).toBeUndefined();
      expect(status("/shared")).toBe("ready");

      // Everything loaded is on screen now, so this one waits...
      show(["/wanted", "/waiting"], true);
      await vi.waitFor(() => expect(status("/waiting")).toBe("failed"));
      expect(status("/wanted")).toBe("ready");
      // ...until another goes out of view.
      show(["/waiting"], true);
      await vi.waitFor(() => expect(status("/waiting")).toBe("ready"));
      expect(status("/wanted")).toBeUndefined();
    } finally {
      first.abort();
      second.abort();
    }
  });

  it("lets go of a model from another site with its last picture, and keeps one from this site", async () => {
    const elsewhere = "https://let-go.example/model.glb";
    modelStore.allowHost("let-go.example");
    parseFile.mockImplementation(() => Promise.resolve({ scene: new Mesh() }));
    const status = (url: string) => modelStore.getStates().get(url)?.status;
    const picture = new AbortController();
    modelStore.subscribe(vi.fn(), picture.signal)(["/stays.glb", elsewhere]);
    await vi.waitFor(() => expect(status("/stays.glb")).toBe("ready"));
    await vi.waitFor(() => expect(status(elsewhere)).toBe("ready"));
    picture.abort();
    expect(status("/stays.glb")).toBe("ready");
    expect(status(elsewhere)).toBeUndefined();
  });

  it("does not let models on this site change when another site is asked", async () => {
    const picture = new AbortController();
    const show = modelStore.subscribe(vi.fn(), picture.signal);
    const status = (url: string) => modelStore.getStates().get(url)?.status;
    const requests = (url: string) =>
      fetchFile.mock.calls.filter(([requested]) => requested === url).length;
    const large = "https://elsewhere.example/large.glb";
    const slow = Promise.withResolvers<{ data: ArrayBuffer; bytes: number }>();
    modelStore.allowHost("elsewhere.example");
    parseFile.mockImplementation(() => Promise.resolve({ scene: new Mesh() }));
    fetchFile.mockImplementation((url) =>
      url === large
        ? Promise.resolve({ data: new ArrayBuffer(1), bytes: 60 })
        : slow.promise,
    );
    try {
      // Two slow files on this site do not hold the other site's file back.
      show(["/slow-a", "/slow-b", large], true);
      expect(requests(large)).toBe(1);
      await vi.waitFor(() => expect(status(large)).toBe("ready"));
      show([], false);
      slow.resolve({ data: new ArrayBuffer(1), bytes: 50 });

      // It does not fit beside this one, and is not asked for again when it would.
      show(["/filling"], true);
      await vi.waitFor(() => expect(status("/filling")).toBe("ready"));
      show(["/filling", large], true);
      await vi.waitFor(() => expect(status(large)).toBe("failed"));
      const asked = requests(large);
      show([large], true);
      show([large], true);
      await Promise.resolve();
      expect(requests(large)).toBe(asked);
      expect(status(large)).toBe("failed");
    } finally {
      picture.abort();
    }
  });

  it.each([0, 95])(
    "starts the third external request before parsing settles with %i local bytes in use",
    async (localBytes) => {
      const picture = new AbortController();
      const show = modelStore.subscribe(vi.fn(), picture.signal);
      const parsing = Promise.withResolvers<{ scene: Mesh }>();
      const first = Promise.withResolvers<{
        data: ArrayBuffer;
        bytes: number;
      }>();
      const second = Promise.withResolvers<{
        data: ArrayBuffer;
        bytes: number;
      }>();
      const third = Promise.withResolvers<{
        data: ArrayBuffer;
        bytes: number;
      }>();
      const urls = ["a", "b", "c"].map(
        (name) => `https://timing.example/${name}`,
      );
      const [firstUrl, secondUrl] = urls;
      fetchFile.mockImplementation((url) => {
        if (url.endsWith("/local")) {
          return Promise.resolve({
            data: new ArrayBuffer(1),
            bytes: localBytes,
          });
        }
        return url === firstUrl
          ? first.promise
          : url === secondUrl
            ? second.promise
            : third.promise;
      });
      parseFile
        .mockResolvedValueOnce({ scene: new Mesh() })
        .mockReturnValue(parsing.promise);
      modelStore.allowHost("timing.example");
      try {
        show(["/local"]);
        await vi.waitFor(() =>
          expect(modelStore.getStates().get("/local")?.status).toBe("ready"),
        );
        show(["/local", ...urls]);
        expect(fetchFile).toHaveBeenCalledTimes(3); // Local and two external requests.
        first.resolve({ data: new ArrayBuffer(1), bytes: 13 });
        await vi.waitFor(() => expect(fetchFile).toHaveBeenCalledTimes(4));
        expect(fetchFile.mock.calls.map(([url]) => url).slice(1)).toEqual(urls);
        // No parse has settled, and the other response has not arrived.
        expect(parseFile).toHaveBeenCalledTimes(localBytes === 0 ? 2 : 1);
        second.resolve({ data: new ArrayBuffer(1), bytes: 13 });
        third.resolve({ data: new ArrayBuffer(1), bytes: 13 });
        await vi.waitFor(() =>
          expect(parseFile).toHaveBeenCalledTimes(localBytes === 0 ? 4 : 1),
        );
      } finally {
        picture.abort();
        first.resolve({ data: new ArrayBuffer(1), bytes: 13 });
        second.resolve({ data: new ArrayBuffer(1), bytes: 13 });
        third.resolve({ data: new ArrayBuffer(1), bytes: 13 });
        parsing.resolve({ scene: new Mesh() });
        expect(urls.some((url) => modelStore.getStates().has(url))).toBe(false);
      }
    },
  );

  it("bounds external decoding without buffering or refetching the remaining files", async () => {
    const picture = new AbortController();
    const parsing = Promise.withResolvers<{ scene: Mesh }>();
    const urls = Array.from(
      { length: 10 },
      (_, index) => `https://bounded.example/${index}`,
    );
    fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 40 });
    parseFile.mockReturnValue(parsing.promise);
    modelStore.allowHost("bounded.example");
    try {
      modelStore.subscribe(vi.fn(), picture.signal)(urls);
      await vi.waitFor(() =>
        expect(modelStore.getStates().get(urls.at(-1) ?? "")?.status).toBe(
          "failed",
        ),
      );
      expect(fetchFile).toHaveBeenCalledTimes(10);
      expect(parseFile).toHaveBeenCalledTimes(2); // 80 of the 100-byte test budget.
      parsing.resolve({ scene: new Mesh() });
      await vi.waitFor(() =>
        expect(modelStore.getStates().get(urls[0] ?? "")?.status).toBe("ready"),
      );
      expect(fetchFile).toHaveBeenCalledTimes(10);
      expect(parseFile).toHaveBeenCalledTimes(2);
    } finally {
      picture.abort();
      parsing.resolve({ scene: new Mesh() });
    }
  });

  it("releases external slots on failure and skips abandoned queued requests", async () => {
    const picture = new AbortController();
    const show = modelStore.subscribe(vi.fn(), picture.signal);
    const response = Promise.withResolvers<{
      data: ArrayBuffer;
      bytes: number;
    }>();
    fetchFile.mockReturnValue(response.promise);
    modelStore.allowHost("failed.example");
    const urls = ["a", "b", "c", "d"].map(
      (name) => `https://failed.example/${name}`,
    );
    try {
      show(urls);
      expect(fetchFile).toHaveBeenCalledTimes(2);
      show(urls.filter((url) => !url.endsWith("/c")));
      response.reject(
        new Error("The model request timed out after 30 seconds."),
      );
      await vi.waitFor(() => expect(fetchFile).toHaveBeenCalledTimes(3));
      expect(fetchFile.mock.calls.map(([url]) => url)).toEqual(
        urls.filter((url) => !url.endsWith("/c")),
      );
      await vi.waitFor(() =>
        expect(modelStore.getStates().get(urls.at(-1) ?? "")).toEqual({
          status: "failed",
          message: "The model request timed out after 30 seconds.",
        }),
      );
    } finally {
      picture.abort();
    }
  });

  it("wakes a waiting local model after an abandoned external parse frees its memory", async () => {
    const external = new AbortController();
    const local = new AbortController();
    const parsing = Promise.withResolvers<{ scene: Mesh }>();
    const url = "https://cancelled.example/model";
    modelStore.allowHost("cancelled.example");
    fetchFile.mockImplementation((requested) =>
      Promise.resolve({
        data: new ArrayBuffer(1),
        bytes: requested === url ? 100 : 1,
      }),
    );
    parseFile
      .mockReturnValueOnce(parsing.promise)
      .mockResolvedValue({ scene: new Mesh() });
    try {
      modelStore.subscribe(vi.fn(), external.signal)([url]);
      await vi.waitFor(() => expect(parseFile).toHaveBeenCalledOnce());
      modelStore.subscribe(vi.fn(), local.signal)(["/waiting-for-external"]);
      await vi.waitFor(() =>
        expect(
          modelStore.getStates().get("/waiting-for-external")?.status,
        ).toBe("failed"),
      );
      external.abort();
      expect(fetchFile.mock.calls[0]?.[1]?.aborted).toBe(true);
      const abandoned = new Mesh();
      const dispose = vi.spyOn(abandoned.geometry, "dispose");
      parsing.resolve({ scene: abandoned });
      await vi.waitFor(() =>
        expect(
          modelStore.getStates().get("/waiting-for-external")?.status,
        ).toBe("ready"),
      );
      expect(dispose).toHaveBeenCalledOnce();
      expect(modelStore.getStates().has(url)).toBe(false);
    } finally {
      external.abort();
      local.abort();
      parsing.resolve({ scene: new Mesh() });
    }
  });

  it("aborts abandoned requests and discards a parse that finishes after reopening", async () => {
    const url = "/reopened.glb";
    const picture = new AbortController();
    const edit = modelStore.subscribe(vi.fn(), picture.signal);
    const late = Promise.withResolvers<{ scene: Mesh }>();
    const fresh = new Mesh();
    fetchFile.mockResolvedValue({ data: new ArrayBuffer(1), bytes: 100 });
    parseFile
      .mockReturnValueOnce(late.promise)
      .mockResolvedValue({ scene: fresh });
    const mesh = new Mesh();
    const dispose = vi.spyOn(mesh.geometry, "dispose");
    edit([url]);
    await vi.waitFor(() => expect(parseFile).toHaveBeenCalledOnce());
    edit([]);
    expect(fetchFile.mock.calls[0]?.[1]?.aborted).toBe(true);
    edit([url]);
    await vi.waitFor(() =>
      expect(modelStore.getStates().get(url)?.status).toBe("failed"),
    );
    expect(parseFile).toHaveBeenCalledOnce();
    late.resolve({ scene: mesh });
    await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce());
    await vi.waitFor(() =>
      expect(modelStore.getStates().get(url)?.status).toBe("ready"),
    );
    const reopened = modelStore.getStates().get(url);
    expect(
      reopened?.status === "ready" && reopened.model.primitives[0]?.geometry,
    ).toBe(fresh.geometry);
    picture.abort();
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
          bytes: 1,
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
