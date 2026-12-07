import { describe, expect, it } from "vitest";

import {
  getPlaceDynamicsEquationIds,
  placeUsesDifferentialEquation,
  remapPlaceDynamics,
  removeDifferentialEquationTerms,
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

describe("removeDifferentialEquationTerms", () => {
  const removeFrom = (source: Place, equationIds: string[]): Place => {
    removeDifferentialEquationTerms(source, new Set(equationIds));
    return source;
  };

  it("leaves a place that referenced none of the equations as it was", () => {
    expect(
      removeFrom(place({ dynamics: [{ differentialEquationId: "Orbit" }] }), [
        "Pull",
      ]),
    ).toEqual(place({ dynamics: [{ differentialEquationId: "Orbit" }] }));
    expect(removeFrom(place({}), ["Orbit"])).toEqual(place({}));
  });

  it("removes every term of each equation, keeping the list", () => {
    const source = place({
      dynamics: [
        { differentialEquationId: "Orbit" },
        { differentialEquationId: "Pull" },
        { differentialEquationId: "Drag" },
        { differentialEquationId: "Orbit" },
      ],
    });
    const terms = source.dynamics;
    expect(removeFrom(source, ["Orbit", "Drag"])).toEqual(
      place({ dynamics: [{ differentialEquationId: "Pull" }] }),
    );
    expect(source.dynamics).toBe(terms);
  });

  it("leaves an empty list when the last term goes", () => {
    expect(
      removeFrom(place({ dynamics: [{ differentialEquationId: "Orbit" }] }), [
        "Orbit",
      ]),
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
