import { describe, expect, it } from "vitest";

import { dragOrbit, homeOrbit, isHomeOrbit, wheelOrbit } from "./orbit";

describe("the orbit of a scene", () => {
  it("turns all the way round, and tilts a quarter turn at most", () => {
    const dragged = dragOrbit(homeOrbit, 100, -50);
    expect(dragged.yaw).toBeCloseTo(0.8);
    expect(dragged.pitch).toBeCloseTo(-0.4);

    const turned = dragOrbit(dragged, 1000, 1000);
    expect(turned.yaw).toBeCloseTo(8.8);
    expect(turned.pitch).toBe(Math.PI / 2);
    expect(dragOrbit(turned, 0, -1000).pitch).toBe(-Math.PI / 2);
  });

  it("moves closer when the wheel turns away, a line counting for sixteen pixels", () => {
    const closer = wheelOrbit(homeOrbit, { deltaY: -32, deltaMode: 0 });

    expect(closer.zoom).toBeGreaterThan(1);
    expect(wheelOrbit(homeOrbit, { deltaY: -2, deltaMode: 1 })).toEqual(closer);
    expect(wheelOrbit(closer, { deltaY: 32, deltaMode: 0 }).zoom).toBeCloseTo(
      1,
    );
  });

  it("is still home after input that moves nothing, such as a sideways scroll", () => {
    const scrolled = wheelOrbit(
      homeOrbit,
      { deltaY: 0, deltaMode: 0 },
      [3, 2, 1],
    );
    expect(isHomeOrbit(dragOrbit(scrolled, 0, 0))).toBe(true);
    expect(isHomeOrbit(dragOrbit(homeOrbit, 1, 0))).toBe(false);
    expect(isHomeOrbit({ ...homeOrbit, pan: [0, 0, 1] })).toBe(false);
  });

  it("keeps the zoom within reach of the scene", () => {
    const zoomed = (deltaY: number) => {
      let orbit = homeOrbit;
      for (let turn = 0; turn < 20; turn++) {
        orbit = wheelOrbit(orbit, { deltaY, deltaMode: 0 });
      }
      return orbit.zoom;
    };

    expect(zoomed(-200)).toBe(20);
    expect(zoomed(200)).toBe(0.2);
  });
});
