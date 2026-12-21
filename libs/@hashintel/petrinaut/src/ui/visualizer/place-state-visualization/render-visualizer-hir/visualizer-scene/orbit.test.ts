import { describe, expect, it } from "vitest";

import {
  dragOrbit,
  homeOrbit,
  isHomeOrbit,
  turnOrbit,
  wheelOrbit,
  zoomOrbit,
} from "./orbit";

describe("the orbit of a scene", () => {
  it("is home until the viewer turns or zooms it", () => {
    expect(isHomeOrbit(homeOrbit)).toBe(true);
    expect(isHomeOrbit(turnOrbit(homeOrbit, 0.1, 0))).toBe(false);
    expect(isHomeOrbit(zoomOrbit(homeOrbit, 2))).toBe(false);
  });

  it("turns all the way round, and tilts a quarter turn at most", () => {
    const turned = turnOrbit(turnOrbit(homeOrbit, 4, 1), 4, 1);

    expect(turned.yaw).toBe(8);
    expect(turned.pitch).toBe(Math.PI / 2);
    expect(turnOrbit(turned, 0, -10).pitch).toBe(-Math.PI / 2);
  });

  it("keeps the zoom within reach of the scene", () => {
    expect(zoomOrbit(homeOrbit, 3).zoom).toBe(3);
    expect(zoomOrbit(homeOrbit, 1000).zoom).toBe(20);
    expect(zoomOrbit(homeOrbit, 0.001).zoom).toBe(0.2);
  });

  it("turns with a drag, by the pixels dragged", () => {
    const dragged = dragOrbit(homeOrbit, 100, -50);

    expect(dragged.yaw).toBeCloseTo(0.8);
    expect(dragged.pitch).toBeCloseTo(-0.4);
  });

  it("moves closer when the wheel turns away, a line counting for sixteen pixels", () => {
    const closer = wheelOrbit(homeOrbit, { deltaY: -32, deltaMode: 0 });

    expect(closer.zoom).toBeGreaterThan(1);
    expect(wheelOrbit(homeOrbit, { deltaY: -2, deltaMode: 1 }).zoom).toBe(
      closer.zoom,
    );
    expect(wheelOrbit(homeOrbit, { deltaY: 32, deltaMode: 0 }).zoom).toBe(
      1 / closer.zoom,
    );
  });
});
