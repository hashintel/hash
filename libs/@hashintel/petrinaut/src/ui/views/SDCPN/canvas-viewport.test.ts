import { describe, expect, it } from "vitest";

import {
  clearAreaOf,
  fitSceneViewport,
  fitViewportToBounds,
  isScenePointInView,
  MAX_FIT_ZOOM,
  revealBounds,
} from "./canvas-viewport";

const canvasSize = { width: 1000, height: 600 };
const insets = { left: 200, right: 300, bottom: 100 };
const atOrigin = { x: 0, y: 0, zoom: 1 };

describe("revealBounds", () => {
  const reveal = (bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) =>
    revealBounds({
      bounds,
      viewport: atOrigin,
      container: canvasSize,
      insets,
      minZoom: 0.1,
    });

  it("leaves bounds that already show alone", () => {
    expect(reveal({ x: 300, y: 100, width: 100, height: 80 })).toBeNull();
  });

  it("pans a node under the right panel just far enough out", () => {
    // The uncovered area ends at 1000 - 300 = 700.
    expect(reveal({ x: 650, y: 100, width: 100, height: 80 })).toEqual({
      x: -50,
      y: 0,
      zoom: 1,
    });
  });

  it("pans a node under the left panel and the bottom panel", () => {
    expect(reveal({ x: 100, y: 450, width: 100, height: 80 })).toEqual({
      x: 100,
      y: -30,
      zoom: 1,
    });
  });

  it("fits bounds too large for the area that are out of view altogether", () => {
    // The uncovered area is 500 by 500: the zoom fits 1000 scene pixels
    // across it, and the bounds sit centred in it.
    expect(reveal({ x: 2000, y: 0, width: 1000, height: 200 })).toEqual({
      zoom: 0.5,
      x: -800,
      y: 200,
    });
  });

  it("leaves bounds too large for the area alone while any of them shows", () => {
    expect(reveal({ x: 0, y: 0, width: 1000, height: 200 })).toBeNull();
  });

  it("pans bounds too wide for the area along the axis they fit", () => {
    expect(reveal({ x: 0, y: 450, width: 1000, height: 80 })).toEqual({
      x: 0,
      y: -30,
      zoom: 1,
    });
  });
});

describe("isScenePointInView", () => {
  it("counts a point under a panel as out of view", () => {
    expect(
      isScenePointInView({ x: 100, y: 100 }, atOrigin, canvasSize, insets),
    ).toBe(false);
    expect(
      isScenePointInView({ x: 400, y: 100 }, atOrigin, canvasSize, insets),
    ).toBe(true);
  });
});

describe("fitViewportToBounds", () => {
  it("centres the bounds and leaves the padding free", () => {
    const result = fitViewportToBounds(
      { x: 0, y: 0, width: 200, height: 100 },
      { width: 600, height: 600 },
      0.1,
      10,
      0.5,
    );
    // Width limits: 600 / (200 * 1.5) = 2
    expect(result.zoom).toBe(2);
    // Bounds centre (100, 50) lands on the container centre (300, 300)
    expect(result.x).toBe(300 - 100 * 2);
    expect(result.y).toBe(300 - 50 * 2);
  });

  it("centres within asymmetric panel insets", () => {
    const result = fitViewportToBounds(
      { x: 0, y: 0, width: 200, height: 100 },
      { width: 1000, height: 600 },
      0.1,
      10,
      0,
      { left: 100, right: 300, bottom: 200 },
    );
    expect(result.zoom).toBe(3);
    // The visible area is x=[100,700], y=[0,400].
    expect(result.x).toBe(400 - 100 * 3);
    expect(result.y).toBe(200 - 50 * 3);
  });
});

describe("fitSceneViewport", () => {
  it("returns nothing when there is nothing to fit", () => {
    expect(fitSceneViewport(null, { width: 500, height: 400 })).toBeNull();
  });

  it("never zooms in past the fit ceiling", () => {
    const result = fitSceneViewport(
      { x: 0, y: 0, width: 10, height: 10 },
      { width: 1000, height: 1000 },
    );
    expect(result?.zoom).toBe(MAX_FIT_ZOOM);
  });
});

describe("clearAreaOf", () => {
  /** The canvas with a chat docked on its right, at the size of a laptop. */
  const canvas = { x: 0, y: 48, width: 905, height: 882 };
  const noPanels = { left: 0, right: 0, bottom: 0 };
  const clearOf = (...windows: Parameters<typeof clearAreaOf>[2]) =>
    clearAreaOf(canvas, noPanels, windows);
  const whole = clearOf();

  it("goes under a window in the corner, a gap away from it", () => {
    expect(clearOf({ x: 401, y: 72, width: 480, height: 380 })).toEqual({
      ...whole,
      top: 420,
    });
  });

  it("goes beside a window as tall as the canvas", () => {
    expect(clearOf({ x: 500, y: 72, width: 380, height: 800 })).toEqual({
      ...whole,
      right: 484,
    });
  });

  it("goes between two windows, and ignores how they overlap", () => {
    expect(
      clearOf(
        { x: 40, y: 60, width: 600, height: 150 },
        { x: 300, y: 80, width: 600, height: 160 },
        { x: 40, y: 700, width: 800, height: 200 },
      ),
    ).toEqual({ ...whole, top: 208, bottom: 636 });
  });

  it("keeps the whole area when the windows leave no room, or are elsewhere", () => {
    expect(clearOf({ x: 100, y: 100, width: 720, height: 700 })).toEqual(whole);
    expect(clearOf({ x: 905, y: 48, width: 400, height: 882 })).toEqual(whole);
  });

  it("keeps clear of the panels too", () => {
    expect(
      clearAreaOf(canvas, { ...noPanels, left: 250 }, [
        { x: 401, y: 72, width: 480, height: 380 },
      ]),
    ).toEqual({ ...whole, left: 250 + whole.left, top: 420 });
  });
});
