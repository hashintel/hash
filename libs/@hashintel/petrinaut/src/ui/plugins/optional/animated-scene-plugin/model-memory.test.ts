import { describe, expect, it } from "vitest";

import { pngOf } from "./model-file.test-helpers";
import { modelMemory } from "./model-memory";

const floats = { componentType: 5126, type: "VEC3" };
const nothing = new Uint8Array();

describe("modelMemory", () => {
  it("counts a part of the file, and its values on the graphics card", () => {
    expect(
      modelMemory(
        {
          accessors: [{ ...floats, bufferView: 0, count: 100 }],
          bufferViews: [{ buffer: 0, byteLength: 1_200 }],
        },
        nothing,
      ),
    ).toBe(1_200 + 1_200);
  });

  it("counts each part, though they are the same bytes of the file", () => {
    const bufferViews = Array.from({ length: 1_000 }, () => ({
      buffer: 0,
      byteLength: 1_000_000,
    }));
    expect(modelMemory({ bufferViews }, nothing)).toBe(1e9);
  });

  it.each([
    ["does not hold", {}],
    ["holds in part", { bufferView: 0, sparse: {} }],
  ])("counts twice the values a file %s", (_, held) => {
    expect(
      modelMemory(
        { accessors: [{ ...floats, ...held, count: 4_000_000 }] },
        nothing,
      ),
    ).toBe(2 * 12 * 4_000_000);
  });

  it.each([0, "0"])(
    "counts the room between values that stand apart, in the part at %j",
    (bufferView) => {
      expect(
        modelMemory(
          {
            accessors: [{ ...floats, bufferView, count: 10 }],
            bufferViews: [{ buffer: 0, byteLength: 0, byteStride: 252 }],
          },
          nothing,
        ),
      ).toBe(2_520);
    },
  );

  it("counts a strip written out as triangles, each time it is drawn", () => {
    const strip = { mode: 5, attributes: { POSITION: 0 } };
    const json = {
      accessors: [{ componentType: 5121, type: "SCALAR", count: 1_000 }],
      meshes: [{ primitives: [strip, strip, { ...strip, mode: 4 }] }],
    };
    expect(modelMemory(json, nothing)).toBe(2 * 1_000 + 2 * 12 * 1_000);
  });

  it("counts the pixels of a texture, and again on the graphics card", () => {
    const body = pngOf(3_000, 1_000);
    const json = {
      bufferViews: [{ buffer: 0, byteLength: body.length }],
      images: [{ bufferView: 0 }],
      textures: [{ source: 0 }, {}],
    };
    const pixels = 3_000 * 1_000 * 4;
    expect(modelMemory(json, body)).toBeCloseTo(
      body.length + pixels + 2 * (4 / 3) * pixels,
    );
  });

  it.each([
    ["is of another kind", { buffer: 0, byteLength: 4 }],
    ["is not in the file", { buffer: 1, byteLength: 33 }],
  ])("refuses a texture that %s", (_, bufferView) => {
    expect(() =>
      modelMemory(
        { bufferViews: [bufferView], images: [{ bufferView: 0 }] },
        pngOf(1, 1),
      ),
    ).toThrow("not a PNG or JPEG image");
  });

  it.each([-1, "1000", null])("has no room for the amount %j", (count) => {
    expect(modelMemory({ accessors: [{ ...floats, count }] }, nothing)).toBe(
      Infinity,
    );
  });
});
