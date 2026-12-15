import { describe, expect, it } from "vitest";

import { dronePatrol } from "../examples/drone-patrol";
import { sirModel } from "../examples/sir-model";
import { webGpuAdaptiveRefusal } from "./webgpu-adaptive-support";

import type { SDCPN } from "../types/sdcpn";

describe("webGpuAdaptiveRefusal", () => {
  it("takes a timed net without typed tokens", () => {
    expect(webGpuAdaptiveRefusal(sirModel.petriNetDefinition)).toBeNull();
  });

  it("refuses a net with typed tokens", () => {
    expect(webGpuAdaptiveRefusal(dronePatrol.petriNetDefinition)).toBe(
      "Typed tokens are not supported yet",
    );
  });

  it("refuses a net whose transitions are all predicates", () => {
    const sir = sirModel.petriNetDefinition;
    const untimed: SDCPN = {
      ...sir,
      transitions: sir.transitions.map((transition) => ({
        ...transition,
        lambdaType: "predicate",
        lambdaCode: "return true;",
      })),
    };
    expect(webGpuAdaptiveRefusal(untimed)).toBe(
      "An untimed net has no waiting times",
    );
  });
});
