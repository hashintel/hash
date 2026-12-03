import { describe, expect, it } from "vitest";

import {
  getPlaceDynamicsEquationIds,
  placeUsesDifferentialEquation,
  remapPlaceDynamics,
  withoutDifferentialEquations,
} from "./place-dynamics";

import type { Place } from "../types/sdcpn";

const place = (fields: Partial<Place>): Place => ({
  id: "Space",
  colorId: "Satellite",
  dynamicsEnabled: true,
  x: 0,
  y: 0,
  ...fields,
});

describe("getPlaceDynamicsEquationIds", () => {
  it("lists the composed equations in order", () => {
    expect(
      getPlaceDynamicsEquationIds(
        place({
          dynamics: [
            { differentialEquationId: "Orbit" },
            { differentialEquationId: "Pull" },
            { differentialEquationId: "Drag" },
          ],
        }),
      ),
    ).toEqual(["Orbit", "Pull", "Drag"]);
  });

  it("is empty for a place without equations", () => {
    expect(getPlaceDynamicsEquationIds(place({}))).toEqual([]);
    expect(getPlaceDynamicsEquationIds(place({ dynamics: [] }))).toEqual([]);
  });
});

describe("placeUsesDifferentialEquation", () => {
  it("finds an equation anywhere in the list", () => {
    const composed = place({
      dynamics: [
        { differentialEquationId: "Orbit" },
        { differentialEquationId: "Pull" },
      ],
    });
    expect(placeUsesDifferentialEquation(composed, "Orbit")).toBe(true);
    expect(placeUsesDifferentialEquation(composed, "Pull")).toBe(true);
    expect(placeUsesDifferentialEquation(composed, "Drag")).toBe(false);
    expect(placeUsesDifferentialEquation(place({}), "Orbit")).toBe(false);
  });
});

describe("withoutDifferentialEquations", () => {
  it("returns the same place when nothing referenced the equations", () => {
    const source = place({ dynamics: [{ differentialEquationId: "Orbit" }] });
    expect(withoutDifferentialEquations(source, new Set(["Pull"]))).toBe(
      source,
    );
    expect(withoutDifferentialEquations(source, new Set())).toBe(source);
    const bare = place({});
    expect(withoutDifferentialEquations(bare, new Set(["Orbit"]))).toBe(bare);
  });

  it("removes every term that referenced the equation", () => {
    const source = place({
      dynamics: [
        { differentialEquationId: "Orbit" },
        { differentialEquationId: "Pull" },
        { differentialEquationId: "Orbit" },
      ],
    });
    expect(withoutDifferentialEquations(source, new Set(["Orbit"]))).toEqual(
      place({ dynamics: [{ differentialEquationId: "Pull" }] }),
    );
  });

  it("removes the terms of several equations at once", () => {
    const source = place({
      dynamics: [
        { differentialEquationId: "Orbit" },
        { differentialEquationId: "Pull" },
        { differentialEquationId: "Drag" },
      ],
    });
    expect(
      withoutDifferentialEquations(source, new Set(["Orbit", "Drag"])),
    ).toEqual(place({ dynamics: [{ differentialEquationId: "Pull" }] }));
  });

  it("leaves an empty list when the last term goes", () => {
    expect(
      withoutDifferentialEquations(
        place({ dynamics: [{ differentialEquationId: "Orbit" }] }),
        new Set(["Orbit"]),
      ),
    ).toEqual(place({ dynamics: [] }));
  });
});

describe("remapPlaceDynamics", () => {
  it("passes every equation id through the map, in order", () => {
    expect(
      remapPlaceDynamics(
        place({
          dynamics: [
            { differentialEquationId: "Orbit" },
            { differentialEquationId: "Pull" },
          ],
        }),
        (equationId) => `${equationId}Copy`,
      ),
    ).toEqual({
      dynamics: [
        { differentialEquationId: "OrbitCopy" },
        { differentialEquationId: "PullCopy" },
      ],
    });
  });

  it("adds no key to a place without dynamics", () => {
    expect(remapPlaceDynamics(place({}), (equationId) => equationId)).toEqual(
      {},
    );
  });
});
