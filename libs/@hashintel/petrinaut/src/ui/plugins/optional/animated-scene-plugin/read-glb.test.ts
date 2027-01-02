import { afterEach, describe, expect, it, vi } from "vitest";

import { checkGlb, fetchGlb, maxModelBytes, maxModelMeshes } from "./read-glb";

/** A binary glTF that holds `json`, then each of `binaries` in a chunk of its own. */
const glbOf = (json: unknown, ...binaries: Uint8Array[]): ArrayBuffer => {
  const chunks = [
    { type: 0x4e4f534a, bytes: new TextEncoder().encode(JSON.stringify(json)) },
    ...binaries.map((bytes) => ({ type: 0x004e4942, bytes })),
  ].map((chunk) => ({
    ...chunk,
    padded: Math.ceil(chunk.bytes.length / 4) * 4,
  }));
  const data = new ArrayBuffer(
    chunks.reduce((length, { padded }) => length + 8 + padded, 12),
  );
  const view = new DataView(data);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, data.byteLength, true);
  let offset = 12;
  for (const { type, bytes, padded } of chunks) {
    view.setUint32(offset, padded, true);
    view.setUint32(offset + 4, type, true);
    new Uint8Array(data, offset + 8, padded).fill(0x20).set(bytes);
    offset += 8 + padded;
  }
  return data;
};

/** The start of a PNG: all that says how large it is. */
const pngOf = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(29);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 6], 24);
  return bytes;
};

/** The start of a JPEG whose camera data holds a thumbnail of 16 by 16. */
const jpegOf = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(35);
  const view = new DataView(bytes.buffer);
  const writeFrame = (offset: number, columns: number, rows: number) => {
    bytes.set([0xff, 0xc2, 0, 11, 8], offset);
    view.setUint16(offset + 5, rows);
    view.setUint16(offset + 7, columns);
    bytes.set([1, 1, 0x11, 0], offset + 9);
  };
  // The camera data is 17 bytes with its length, and padding follows it.
  bytes.set([0xff, 0xd8, 0xff, 0xe1, 0, 17, 0xff, 0xd8]);
  writeFrame(8, 16, 16);
  bytes[21] = 0xff;
  writeFrame(22, width, height);
  return bytes;
};

const dataUrl = (bytes: Uint8Array, type = "image/png"): string =>
  `data:${type};base64,${btoa(String.fromCharCode(...bytes))}`;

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

  it.each([
    {
      meshes: [{ primitives: [{ targets: [{ POSITION: 0 }] }], weights: [1] }],
    },
    { meshes: [{ primitives: [{ targets: [{ POSITION: 0 }] }] }] },
    { nodes: [{ mesh: 0, skin: 0 }] },
    { skins: [{ joints: [0] }] },
  ])("refuses deformation that flattening cannot preserve: %j", (json) => {
    expect(() => checkGlb(glbOf(json))).toThrow("morph targets or skinning");
  });

  it("accepts a file that holds its buffers and its textures itself", () => {
    expect(() =>
      checkGlb(
        glbOf(
          {
            asset: { version: "2.0" },
            buffers: [
              { byteLength: 29 },
              { uri: "data:application/octet-stream;base64,AAAA" },
            ],
            bufferViews: [{ buffer: 0, byteLength: 29 }],
            images: [{ bufferView: 0, mimeType: "image/png" }],
            textures: [{ source: 0 }],
          },
          pngOf(1024, 1024),
        ),
      ),
    ).not.toThrow();
  });

  describe("textures", () => {
    const textured = (...images: Uint8Array[]) =>
      glbOf({
        images: images.map((bytes) => ({ uri: dataUrl(bytes) })),
        textures: images.map((_, source) => ({ source })),
      });

    it.each([
      ["PNG", pngOf],
      ["JPEG", jpegOf],
    ])("refuses a small %s that unpacks to a large image", (_, imageOf) => {
      expect(() => checkGlb(textured(imageOf(2048, 2048)))).not.toThrow();
      expect(() => checkGlb(textured(imageOf(2049, 2048)))).toThrow(
        "2,049 × 2,048",
      );
      expect(() => checkGlb(textured(imageOf(4096, 1024)))).toThrow(
        "4,096 × 1,024",
      );
      expect(() => checkGlb(textured(imageOf(1024, 4096)))).toThrow(
        "1,024 × 4,096",
      );
      expect(() => checkGlb(textured(imageOf(2048, 1)))).not.toThrow();
      expect(() => checkGlb(textured(imageOf(1, 2048)))).not.toThrow();
    });

    it("refuses images that are too large together", () => {
      const images = Array.from({ length: 7 }, () => pngOf(1024, 1024));
      expect(() => checkGlb(textured(...images.slice(1)))).not.toThrow();
      expect(() => checkGlb(textured(...images))).toThrow("together");
    });

    it("measures the bytes the loader reads, wherever they are and whatever the file calls them", () => {
      const large = pngOf(30_000, 30_000);
      const small = pngOf(1, 1);
      const image = { bufferView: 0, mimeType: "image/jpeg" };
      const textures = [{ source: 0 }];
      const inBuffer = new Uint8Array(40);
      inBuffer.set(large, 5);

      // The loader reads the last binary chunk, and a view before a URL.
      const bufferViews = [{ buffer: 0, byteLength: 29 }];
      const json = { bufferViews, images: [image], textures };
      expect(() => checkGlb(glbOf(json, small, large))).toThrow("30,000");
      expect(() => checkGlb(glbOf(json, large, small))).not.toThrow();
      expect(() =>
        checkGlb(
          glbOf(
            { ...json, images: [{ ...image, uri: dataUrl(small) }] },
            large,
          ),
        ),
      ).toThrow("30,000");
      expect(() =>
        checkGlb(
          glbOf({
            buffers: [{ uri: dataUrl(inBuffer, "application/gltf-buffer") }],
            bufferViews: [{ buffer: 0, byteOffset: 5, byteLength: 29 }],
            images: [image],
            textures,
          }),
        ),
      ).toThrow("30,000");
      expect(() =>
        checkGlb(
          glbOf({
            images: [{ uri: dataUrl(small) }, { uri: dataUrl(large) }],
            textures: [
              { source: 0, extensions: { EXT_texture_webp: { source: 1 } } },
            ],
          }),
        ),
      ).toThrow("30,000");
    });

    it("refuses an image whose size it cannot tell", () => {
      const webp = new TextEncoder().encode("RIFF\x24\0\0\0WEBPVP8L");
      for (const bytes of [webp, new Uint8Array(), jpegOf(8, 8).slice(0, 30)]) {
        expect(() => checkGlb(textured(bytes))).toThrow("PNG or JPEG");
      }
      expect(() =>
        checkGlb(
          glbOf({
            images: [{ uri: "data:image/svg+xml,<svg/>" }],
            textures: [{ source: 0 }],
          }),
        ),
      ).toThrow("PNG or JPEG");
    });

    it("charges an image once, and its copy on the graphics card for each way it is sampled", () => {
      const png = pngOf(30, 20);
      const file = glbOf({
        images: [{ uri: dataUrl(png) }, { uri: "data:image/webp;base64,AAAA" }],
        // The second image is never drawn, so the loader never unpacks it.
        textures: [
          { source: 0, sampler: 0 },
          { source: 0, sampler: 0 },
          { source: 0, sampler: 1 },
        ],
      });
      // 600 pixels of 4 bytes, and twice that and a third more for its smaller copies.
      expect(checkGlb(file)).toBe(file.byteLength + 29 + 2_400 + 2 * 3_200);
    });

    it("refuses one image sampled in so many ways that its copies fill the memory", () => {
      const sampledIn = (ways: number) =>
        glbOf({
          images: [{ uri: dataUrl(pngOf(2048, 2048)) }],
          textures: Array.from({ length: ways }, (_, sampler) => ({
            source: 0,
            sampler,
          })),
        });
      expect(() => checkGlb(sampledIn(2))).not.toThrow();
      expect(() => checkGlb(sampledIn(3))).toThrow("too much memory");
    });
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
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("times out before headers, aborting the request", async () => {
    vi.useFakeTimers();
    const request = vi.fn<typeof fetch>(
      (_url, options) =>
        new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () =>
            reject(new Error("Aborted")),
          );
        }),
    );
    vi.stubGlobal("fetch", request);
    const result = expect(fetchGlb("model.glb")).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(request.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await result;
  });

  it("applies one deadline across headers and a stalled response body", async () => {
    vi.useFakeTimers();
    const headers = Promise.withResolvers<Response>();
    const cancel = vi.fn();
    vi.stubGlobal("fetch", () => headers.promise);
    const result = expect(fetchGlb("model.glb")).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(20_000);
    headers.resolve(new Response(new ReadableStream({ cancel })));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels a stalled body immediately when its last consumer leaves", async () => {
    const cancel = vi.fn();
    const started = Promise.withResolvers<void>();
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            pull: () => started.resolve(),
            cancel,
          }),
        ),
      ),
    );
    const controller = new AbortController();
    const result = expect(
      fetchGlb("model.glb", controller.signal),
    ).rejects.toThrow();
    await started.promise;
    controller.abort();
    await result;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not request a model whose consumer already left", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const controller = new AbortController();
    controller.abort();
    await expect(fetchGlb("model.glb", controller.signal)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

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
    vi.useFakeTimers();
    const file = new Uint8Array(glbOf({ asset: { version: "2.0" } }));
    answerWith(file, 1);

    const { data, bytes } = await fetchGlb("model.glb");
    expect(new Uint8Array(data)).toEqual(file);
    expect(bytes).toBe(file.byteLength);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops reading a file that says no length once it is too large", async () => {
    const megabyte = new Uint8Array(1024 * 1024);
    const taken = answerWith(megabyte, 1_000);

    await expect(fetchGlb("model.glb")).rejects.toThrow("larger than 16 MB");
    expect(taken).toEqual({ parts: 17, cancelled: true });
  });
});
