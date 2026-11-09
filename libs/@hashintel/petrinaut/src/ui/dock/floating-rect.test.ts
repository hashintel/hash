import { describe, expect, it } from "vitest";

import { moveFloatingRect, resizeFloatingRect } from "./floating-rect";

const bounds = { width: 1000, height: 700 };
const rect = { x: 100, y: 100, width: 300, height: 200 };

describe("moveFloatingRect", () => {
  it("keeps the header inside the workspace", () => {
    expect(moveFloatingRect(rect, { x: -900, y: -500 }, bounds)).toEqual({
      ...rect,
      x: -252,
      y: 0,
    });
    expect(moveFloatingRect(rect, { x: 2000, y: 2000 }, bounds)).toEqual({
      ...rect,
      x: 952,
      y: 652,
    });
  });
});

describe("resizeFloatingRect", () => {
  it("grows from the bottom-right corner up to the workspace edge", () => {
    expect(
      resizeFloatingRect(rect, "bottom-right", { x: 900, y: 50 }, bounds),
    ).toEqual({ x: 100, y: 100, width: 900, height: 250 });
  });

  it("moves the left and top edges, stopping at the minimum size", () => {
    expect(
      resizeFloatingRect(rect, "top-left", { x: 200, y: 150 }, bounds),
    ).toEqual({ x: 180, y: 160, width: 220, height: 140 });
  });
});
