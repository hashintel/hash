import { describe, expect, it } from "vitest";

import {
  getPlaceDynamicsEquationIds,
  placeUsesDifferentialEquation,
  remapPlaceDynamics,
  removeDifferentialEquationTerms,
} from "./place-dynamics";

import type { Place } from "../types/sdcpn";

const place = (fields: Partial<Place>): Place => ({
  id: "space",
  name: "Space",
  colorId: "satellite",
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
            { differentialEquationId: "orbit" },
            { differentialEquationId: "pull" },
            { differentialEquationId: "drag" },
          ],
        }),
      ),
    ).toEqual(["orbit", "pull", "drag"]);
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
        { differentialEquationId: "orbit" },
        { differentialEquationId: "pull" },
      ],
    });
    expect(placeUsesDifferentialEquation(composed, "orbit")).toBe(true);
    expect(placeUsesDifferentialEquation(composed, "pull")).toBe(true);
    expect(placeUsesDifferentialEquation(composed, "drag")).toBe(false);
    expect(placeUsesDifferentialEquation(place({}), "orbit")).toBe(false);
  });
});

describe("removeDifferentialEquationTerms", () => {
  const removeFrom = (source: Place, equationIds: string[]): Place => {
    removeDifferentialEquationTerms(source, new Set(equationIds));
    return source;
  };

  it("leaves a place that referenced none of the equations as it was", () => {
    expect(
      removeFrom(place({ dynamics: [{ differentialEquationId: "orbit" }] }), [
        "pull",
      ]),
    ).toEqual(place({ dynamics: [{ differentialEquationId: "orbit" }] }));
    expect(removeFrom(place({}), ["orbit"])).toEqual(place({}));
  });

  it("removes every term of each equation, keeping the list", () => {
    const source = place({
      dynamics: [
        { differentialEquationId: "orbit" },
        { differentialEquationId: "pull" },
        { differentialEquationId: "drag" },
        { differentialEquationId: "orbit" },
      ],
    });
    const terms = source.dynamics;
    expect(removeFrom(source, ["orbit", "drag"])).toEqual(
      place({ dynamics: [{ differentialEquationId: "pull" }] }),
    );
    expect(source.dynamics).toBe(terms);
  });

  it("leaves an empty list when the last term goes", () => {
    expect(
      removeFrom(place({ dynamics: [{ differentialEquationId: "orbit" }] }), [
        "orbit",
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
            { differentialEquationId: "orbit" },
            { differentialEquationId: "pull" },
          ],
        }),
        (equationId) => `${equationId}Copy`,
      ),
    ).toEqual({
      dynamics: [
        { differentialEquationId: "orbitCopy" },
        { differentialEquationId: "pullCopy" },
      ],
    });
  });

  it("adds no key to a place without dynamics", () => {
    expect(remapPlaceDynamics(place({}), (equationId) => equationId)).toEqual(
      {},
    );
  });
});
