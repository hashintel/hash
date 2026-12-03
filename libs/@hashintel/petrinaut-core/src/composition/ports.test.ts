import { describe, expect, it } from "vitest";

import {
  effectivePortDirection,
  effectivePortDirections,
  inferPortDirection,
  portUsageMatchesDirection,
} from "./ports";

import type { Place, Transition } from "../types/sdcpn";

const transition = (
  id: string,
  inputs: string[],
  outputs: string[],
): Transition => ({
  id,
  inputArcs: inputs.map((placeId) => ({
    placeId,
    weight: 1,
    type: "standard",
  })),
  outputArcs: outputs.map((placeId) => ({ placeId, weight: 1 })),
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

describe("port directions", () => {
  const component = {
    transitions: [
      transition("Work", ["In"], ["Out"]),
      transition("Loop", ["Pool"], ["Pool"]),
    ],
  };

  it("infers in, out and inout from the component's arcs", () => {
    expect(inferPortDirection(component, "In")).toBe("in");
    expect(inferPortDirection(component, "Out")).toBe("out");
    expect(inferPortDirection(component, "Pool")).toBe("inout");
    expect(inferPortDirection(component, "Untouched")).toBe("inout");
  });

  it("prefers a declared direction", () => {
    expect(
      effectivePortDirection(component, { id: "In", portDirection: "inout" }),
    ).toBe("inout");
    expect(effectivePortDirection(component, { id: "In" })).toBe("in");
  });

  it("answers every port of a net at once, declared or inferred, and no other place", () => {
    const place = (id: string, overrides: Partial<Place> = {}): Place => ({
      id,
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
      ...overrides,
    });
    const places = [
      place("In", { isPort: true }),
      place("Out", { isPort: true }),
      place("Pool", { isPort: true, portDirection: "out" }),
      place("Untouched", { isPort: true }),
      place("Inside"),
    ];

    expect([...effectivePortDirections({ ...component, places })]).toEqual([
      ["In", "in"],
      ["Out", "out"],
      ["Pool", "out"],
      ["Untouched", "inout"],
    ]);
    for (const port of places.filter(({ isPort }) => isPort)) {
      expect(
        effectivePortDirections({ ...component, places }).get(port.id),
      ).toBe(effectivePortDirection(component, port));
    }
  });

  it("reads no arc of a net whose ports all declare their direction", () => {
    const unreadable = {
      places: [
        {
          id: "In",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
          isPort: true,
          portDirection: "in" as const,
        },
      ],
      get transitions(): Transition[] {
        throw new Error("The arcs were read.");
      },
    };

    expect([...effectivePortDirections(unreadable)]).toEqual([["In", "in"]]);
  });

  it("holds a declared direction against the arcs", () => {
    expect(
      portUsageMatchesDirection({ consumed: true, produced: true }, "in"),
    ).toBe(false);
    expect(
      portUsageMatchesDirection({ consumed: false, produced: true }, "out"),
    ).toBe(true);
    expect(
      portUsageMatchesDirection({ consumed: true, produced: true }, "inout"),
    ).toBe(true);
  });
});
