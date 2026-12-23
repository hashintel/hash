import { GridCellKind } from "@glideapps/glide-data-grid";
import { describe, expect, it, vi } from "vitest";

import { createListCellTransition } from "./use-list-cell-transition";

describe("list cell transition", () => {
  it("starts on the first real cell, staggers rows and stops requesting frames", () => {
    const drawCell = createListCellTransition();
    const requestAnimationFrame = vi.fn();
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      globalAlpha: 1,
    };
    const frame = (frameTime: number, row = 0, displayData = "Airport") => {
      ctx.globalAlpha = 1;
      const args = {
        row,
        col: 0,
        ctx,
        frameTime,
        requestAnimationFrame,
        cell: { kind: GridCellKind.Text, displayData },
      };
      const draw = vi.fn();
      drawCell(args as unknown as Parameters<typeof drawCell>[0], draw);
      expect(draw).toHaveBeenCalledOnce();
      return ctx.globalAlpha;
    };
    expect(frame(0, 0, "")).toBe(1);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(frame(1000)).toBe(0);
    expect(ctx.translate).toHaveBeenCalledWith(0, 6);
    const opacity = frame(1080);
    expect(opacity).toBeGreaterThan(frame(1080, 5));
    expect(opacity).toBeLessThan(1);
    expect(ctx.restore).toHaveBeenCalledTimes(3);
    expect(frame(1450, 12)).toBe(1);
    expect(frame(3500, 120)).toBe(1);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(3);
  });
});
