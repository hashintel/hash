import { describe, expect, it } from "vitest";

import {
  centreOnBounds,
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

describe("centreOnBounds", () => {
  // The panels leave 200 to 700 across and 0 to 500 down uncovered.
  const node = { x: 900, y: 100, width: 100, height: 60 };
  const centre = (
    context: typeof node,
    {
      bounds = node,
      viewport = atOrigin,
      minZoom = 0.1,
    }: {
      bounds?: typeof node;
      viewport?: typeof atOrigin;
      minZoom?: number;
    } = {},
  ) =>
    centreOnBounds({
      bounds,
      context,
      viewport,
      container: canvasSize,
      insets,
      minZoom,
      readableZoom: 0.7,
    });
  /** Reaches 550 to the left of the node's centre: it shows whole at 500 / 1100. */
  const wide = { x: 400, y: 100, width: 600, height: 60 };

  it("puts the bounds at the centre of the uncovered part, at the zoom they are seen at", () => {
    expect(centre(node)).toEqual({ zoom: 1, x: 450 - 950, y: 250 - 130 });
  });

  it("zooms out as far as the context around the bounds takes", () => {
    // The context reaches 300 to the left of the node's centre, and the
    // uncovered part is 500 wide.
    const viewport = centre({ x: 650, y: 100, width: 350, height: 60 })!;

    expect(viewport.zoom).toBeCloseTo(500 / 600);
    // The node is still at the centre.
    expect(950 * viewport.zoom + viewport.x).toBeCloseTo(450);
    expect(130 * viewport.zoom + viewport.y).toBeCloseTo(250);
  });

  it("zooms out for the context no further than a zoom at which names can be read", () => {
    const viewport = centre(wide)!;

    expect(viewport.zoom).toBe(0.7);
    expect(950 * viewport.zoom + viewport.x).toBeCloseTo(450);
  });

  it("keeps a zoom at which the bounds can be read, and zooms in to one from an overview", () => {
    expect(centre(node, { viewport: { x: 0, y: 0, zoom: 0.8 } })?.zoom).toBe(
      0.8,
    );
    expect(centre(node, { viewport: { x: 0, y: 0, zoom: 0.2 } })?.zoom).toBe(
      0.7,
    );
    expect(centre(wide, { viewport: { x: 0, y: 0, zoom: 0.2 } })?.zoom).toBe(
      0.7,
    );
  });

  it("goes below that zoom for bounds too large to show whole at it", () => {
    // Bounds 1000 wide show whole at 500 / 1000.
    const large = { x: 400, y: 100, width: 1000, height: 60 };
    expect(centre(large, { bounds: large })?.zoom).toBe(0.5);
    expect(centre(large, { bounds: large, minZoom: 0.6 })?.zoom).toBe(0.6);
  });

  it("zooms out no further than the least zoom of the canvas", () => {
    expect(centre(wide, { minZoom: 0.8 })?.zoom).toBe(0.8);
  });

  it("returns nothing for bounds that are centred already", () => {
    expect(
      centre(node, { viewport: { zoom: 1, x: 450 - 950, y: 250 - 130 } }),
    ).toBeNull();
  });
});
