import { describe, expect, it } from "vitest";

import { homeOrbit, isHomeOrbit, turnOrbit, zoomOrbit } from "./orbit";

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
});
