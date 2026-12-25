import { afterEach, describe, expect, it, vi } from "vitest";

import { checkGlb, fetchGlb, maxModelBytes, maxModelMeshes } from "./read-glb";

/** A binary glTF that holds `json` and nothing else. */
const glbOf = (json: unknown): ArrayBuffer => {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const padded = Math.ceil(text.length / 4) * 4;
  const data = new ArrayBuffer(20 + padded);
  const view = new DataView(data);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, data.byteLength, true);
  view.setUint32(12, padded, true);
  view.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(data, 20).fill(0x20).set(text);
  return data;
};

describe("checkGlb", () => {
  it("charges the file, buffer views, zero-filled and sparse accessors before parsing", () => {
    const file = glbOf({
      bufferViews: [{ byteLength: 32 }],
      accessors: [
        { type: "VEC3", componentType: 5126, count: 3 },
        { type: "MAT4", componentType: 5126, count: 1 },
        {
          type: "VEC2",
          componentType: 5123,
          count: 5,
          bufferView: 0,
          sparse: { count: 1 },
        },
      ],
    });
    expect(checkGlb(file)).toBe(file.byteLength + 32 + 36 + 64 + 20);
  });

  it.each([-1, 1.5, "2", null])(
    "rejects invalid backed accessor counts: %j",
    (count) => {
      expect(() =>
        checkGlb(
          glbOf({
            accessors: [
              { type: "SCALAR", componentType: 5121, bufferView: 0, count },
            ],
          }),
        ),
      ).toThrow();
    },
  );

  it("allows binary data after the scene but refuses a second scene description", () => {
    const scene = glbOf({ asset: { version: "2.0" } });
    const file = new ArrayBuffer(scene.byteLength + 12);
    new Uint8Array(file).set(new Uint8Array(scene));
    const view = new DataView(file);
    view.setUint32(8, file.byteLength, true);
    view.setUint32(scene.byteLength, 4, true);
    view.setUint32(scene.byteLength + 4, 0x004e4942, true);
    new Uint8Array(file, scene.byteLength + 8).set(
      new TextEncoder().encode("{}  "),
    );
    expect(() => checkGlb(file)).not.toThrow();
    view.setUint32(scene.byteLength + 4, 0x4e4f534a, true);
    expect(() => checkGlb(file)).toThrow("JSON");
  });

  it.each([
    { extensionsUsed: ["EXT_mesh_gpu_instancing"] },
    { extensionsRequired: ["EXT_mesh_gpu_instancing"] },
    { nodes: [{ extensions: { EXT_mesh_gpu_instancing: {} } }] },
  ])("refuses GPU instances the mesh budget cannot count: %j", (json) => {
    expect(() => checkGlb(glbOf(json))).toThrow("GPU instancing");
  });

  it("accepts a file that holds its buffers and its textures itself", () => {
    expect(() =>
      checkGlb(
        glbOf({
          asset: { version: "2.0" },
          buffers: [
            { byteLength: 4 },
            { uri: "data:application/octet-stream;base64,AAAA" },
          ],
          images: [{ bufferView: 0, mimeType: "image/png" }],
        }),
      ),
    ).not.toThrow();
  });

  it("refuses a file that is not a binary glTF", () => {
    expect(() =>
      checkGlb(new TextEncoder().encode('{"asset":{"version":"2.0"}}').buffer),
    ).toThrow("not a binary glTF");
  });

  it.each([
    ["buffer", { buffers: [{ uri: "https://example.com/mesh.bin" }] }],
    ["texture", { images: [{ uri: "textures/wood.png" }] }],
  ])("refuses a file whose %s is another file", (_, json) => {
    expect(() => checkGlb(glbOf(json))).toThrow("refers to other files");
  });

  it("names the compression it cannot read", () => {
    expect(() =>
      checkGlb(glbOf({ extensionsRequired: ["KHR_draco_mesh_compression"] })),
    ).toThrow("compressed with Draco");
  });

  it("refuses a file larger than a scene loads", () => {
    expect(() => checkGlb(new ArrayBuffer(maxModelBytes + 1))).toThrow(
      "larger than 16 MB",
    );
  });

  it("refuses a small file that places a mesh too many times", () => {
    const placing = (times: number) =>
      glbOf({
        meshes: [{ primitives: [{}, {}] }],
        nodes: Array.from({ length: times }, () => ({ mesh: 0 })),
      });
    expect(() => checkGlb(placing(maxModelMeshes / 2))).not.toThrow();
    expect(() => checkGlb(placing(maxModelMeshes / 2 + 1))).toThrow(
      "more than 5,000 meshes",
    );
  });

  it.each([
    ["without holding them", {}],
    ["and holds a few of them", { bufferView: 0, sparse: {} }],
  ])("refuses a file that declares very many values %s", (_, accessor) => {
    expect(() =>
      checkGlb(glbOf({ accessors: [{ ...accessor, count: 1e9 }] })),
    ).toThrow("declares more values than it holds");
  });
});

describe("fetchGlb", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not follow a redirect to a site the viewer has not allowed", async () => {
    const request = vi
      .fn()
      .mockResolvedValue(Response.redirect("https://other.example/model.glb"));
    vi.stubGlobal("fetch", request);
    await expect(fetchGlb("model.glb")).rejects.toThrow();
    expect(request).toHaveBeenCalledWith(
      "model.glb",
      expect.objectContaining({
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      }),
    );
  });

  /** Answers a fetch with `part` over and over, and counts what is taken of it. */
  const answerWith = (part: Uint8Array, times: number) => {
    const taken = { parts: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          if (taken.parts === times) {
            controller.close();
            return;
          }
          taken.parts += 1;
          controller.enqueue(part);
        },
        cancel: () => {
          taken.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body)));
    return taken;
  };

  it("gives the whole of a file that comes in parts", async () => {
    const file = new Uint8Array(glbOf({ asset: { version: "2.0" } }));
    answerWith(file, 1);

    const { data, bytes } = await fetchGlb("model.glb");
    expect(new Uint8Array(data)).toEqual(file);
    expect(bytes).toBe(file.byteLength);
  });

  it("stops reading a file that says no length once it is too large", async () => {
    const megabyte = new Uint8Array(1024 * 1024);
    const taken = answerWith(megabyte, 1_000);

    await expect(fetchGlb("model.glb")).rejects.toThrow("larger than 16 MB");
    expect(taken).toEqual({ parts: 17, cancelled: true });
  });
});
