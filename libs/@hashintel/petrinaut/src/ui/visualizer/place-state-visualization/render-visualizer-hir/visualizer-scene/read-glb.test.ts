import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { checkGlb, maxModelBytes } from "./read-glb";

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
  it("accepts the model the stories draw", () => {
    const file = readFileSync(
      new URL("../../../../stories/models/machine.glb", import.meta.url),
    );

    expect(() =>
      checkGlb(
        file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
      ),
    ).not.toThrow();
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
});
