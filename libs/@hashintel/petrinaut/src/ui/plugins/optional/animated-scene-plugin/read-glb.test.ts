import { afterEach, describe, expect, it, vi } from "vitest";

import {
  binaryChunkOf,
  glbOf,
  glbOfChunks,
  jsonChunkOf,
  pngOf,
  triangle,
} from "./model-file.test-helpers";
import { checkGlb, fetchGlb, maxModelBytes, maxModelMeshes } from "./read-glb";

describe("checkGlb", () => {
  it("counts the memory of a file that holds its buffers and its textures itself", () => {
    const { json, body } = triangle;
    const png = pngOf(10, 10);
    const whole = new Uint8Array(body.length + png.length);
    whole.set(body);
    whole.set(png, body.length);

    expect(
      checkGlb(
        glbOf(
          {
            ...json,
            buffers: [{ byteLength: whole.length }],
            bufferViews: [
              ...json.bufferViews,
              { buffer: 0, byteOffset: body.length, byteLength: png.length },
            ],
            images: [{ bufferView: 1, mimeType: "image/png" }],
          },
          whole,
        ),
      ),
    ).toBe(whole.length + body.length + 10 * 10 * 4);
  });

  it.each([
    [
      "says two things of itself",
      [jsonChunkOf({}), jsonChunkOf(triangle.json)],
    ],
    [
      "has two binary parts",
      [
        jsonChunkOf({}),
        binaryChunkOf(triangle.body),
        binaryChunkOf(triangle.body),
      ],
    ],
    ["starts with its binary part", [binaryChunkOf(triangle.body)]],
  ])("refuses a file that %s", (_, chunks) => {
    expect(() => checkGlb(glbOfChunks(...chunks))).toThrow(
      "not a complete binary glTF",
    );
  });

  it("refuses a file cut short", () => {
    const { json, body } = triangle;
    expect(() => checkGlb(glbOf(json, body).slice(0, -4))).toThrow(
      "not a complete binary glTF",
    );
  });

  it("refuses a file that is not a binary glTF", () => {
    expect(() =>
      checkGlb(new TextEncoder().encode('{"asset":{"version":"2.0"}}').buffer),
    ).toThrow("not a binary glTF");
  });

  it.each([
    ["buffer", { buffers: [{ uri: "https://example.com/mesh.bin" }] }],
    ["texture", { images: [{ uri: "textures/wood.png" }] }],
    ["texture written as text", { images: [{ uri: "data:image/png," }] }],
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

  it("counts the copies a file lists of a mesh", () => {
    const listing = (count: unknown) =>
      glbOf({
        accessors: [{ componentType: 5126, type: "VEC3", count }],
        meshes: [{ primitives: [{}] }],
        nodes: [
          {
            mesh: 0,
            extensions: {
              EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 0 } },
            },
          },
        ],
      });
    expect(() => checkGlb(listing(maxModelMeshes))).not.toThrow();
    expect(() => checkGlb(listing(maxModelMeshes + 1))).toThrow(
      "more than 5,000 meshes",
    );
  });

  it("refuses a count that is not a number, whatever is counted with it", () => {
    const listed = {
      extensions: {
        EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 0 } },
      },
    };
    expect(() =>
      checkGlb(
        glbOf({
          accessors: [{ count: "many" }],
          meshes: [{ primitives: [] }],
          nodes: [{ mesh: 0, ...listed }],
        }),
      ),
    ).toThrow("more than 5,000 meshes");
  });
});

describe("fetchGlb", () => {
  afterEach(() => vi.unstubAllGlobals());

  const asked = () => ({
    signal: new AbortController().signal,
    reserve: vi.fn<(bytes: number) => void>(),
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

    expect(new Uint8Array(await fetchGlb("model.glb", asked()))).toEqual(file);
  });

  it("stops reading a file that says no length once it is too large", async () => {
    const megabyte = new Uint8Array(1024 * 1024);
    const taken = answerWith(megabyte, 1_000);

    await expect(fetchGlb("model.glb", asked())).rejects.toThrow(
      "larger than 16 MB",
    );
    expect(taken).toEqual({ parts: 17, cancelled: true });
  });

  it("asks for room for the file, then for the model as well", async () => {
    const { json, body } = triangle;
    const file = new Uint8Array(glbOf(json, body));
    answerWith(file, 1);
    const asking = asked();
    await fetchGlb("model.glb", asking);

    expect(asking.reserve.mock.calls).toEqual([
      [file.length],
      [file.length + 2 * body.length],
    ]);
  });

  it("stops reading when there is no room for more", async () => {
    const megabyte = new Uint8Array(1024 * 1024);
    const taken = answerWith(megabyte, 1_000);
    const reserve = (bytes: number) => {
      if (bytes > 3 * megabyte.length) {
        throw new Error("No room.");
      }
    };

    await expect(
      fetchGlb("model.glb", { ...asked(), reserve }),
    ).rejects.toThrow("No room.");
    expect(taken).toEqual({ parts: 4, cancelled: true });
  });
});
