import { describe, expect, it } from "vitest";

import { readImageSize } from "./image-size";
import { jpegOf, pngOf } from "./model-file.test-helpers";

describe("readImageSize", () => {
  it("reads the size a PNG states, wherever its bytes are held", () => {
    const png = pngOf(16_384, 8_192);
    const held = new Uint8Array(png.length + 3);
    held.set(png, 3);

    expect(readImageSize(held.subarray(3))).toEqual({
      width: 16_384,
      height: 8_192,
    });
  });

  it("reads the size a JPEG states, after its other segments", () => {
    expect(readImageSize(jpegOf(640, 480))).toEqual({
      width: 640,
      height: 480,
    });
  });

  it.each([
    ["nothing", new Uint8Array()],
    ["an SVG", new TextEncoder().encode("<svg xmlns='' width='9' />")],
    ["a PNG cut short", pngOf(1, 1).subarray(0, 20)],
    ["a JPEG cut short", jpegOf(1, 1).subarray(0, 12)],
    ["a JPEG with no size", new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 0, 0])],
    ["a JPEG with stray bytes", new Uint8Array([0xff, 0xd8, 1, 2, 3, 4, 5])],
  ])("answers null for %s", (_, bytes) => {
    expect(readImageSize(bytes)).toBeNull();
  });
});
