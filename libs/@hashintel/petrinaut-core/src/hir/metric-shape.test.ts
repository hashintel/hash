import { describe, expect, it } from "vitest";

import {
  probabilisticSatellitesSDCPN,
  supplyChainWithDisruption,
} from "../examples";
import { compileHirArtifacts } from "./compile";

const shapesOf = (
  definition: typeof probabilisticSatellitesSDCPN.petriNetDefinition,
) => {
  const { artifacts, failures } = compileHirArtifacts(definition);
  expect(failures).toEqual([]);
  return new Map(
    (definition.metrics ?? []).map((metric) => [
      metric.name,
      artifacts.metrics[metric.id]?.shape,
    ]),
  );
};

describe("inferMetricShape", () => {
  it("tells counts from attributes that follow dynamics", () => {
    const shapes = shapesOf(probabilisticSatellitesSDCPN.petriNetDefinition);
    expect(shapes.get("SatellitesInOrbit")).toBe("discrete");
    expect(shapes.get("DebrisObjects")).toBe("discrete");
    expect(shapes.get("AverageOrbitalRadius")).toBe("continuous");
    expect(shapes.get("AverageOrbitalSpeed")).toBe("continuous");
  });

  it("keeps a metric over counts discrete whatever it computes from them", () => {
    const shapes = shapesOf(supplyChainWithDisruption.petriNetDefinition);
    expect(shapes.get("FactoryAvailable")).toBe("discrete");
    expect(shapes.get("InboundPipeline")).toBe("discrete");
    expect(shapes.get("AverageInboundRisk")).toBe("continuous");
    expect(shapes.get("AverageWaitingOrderAge")).toBe("continuous");
  });
});
