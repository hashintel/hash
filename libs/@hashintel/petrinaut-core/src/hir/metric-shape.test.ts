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
      metric.id,
      artifacts.metrics[metric.id]?.shape,
    ]),
  );
};

describe("inferMetricShape", () => {
  it("tells counts from attributes that follow dynamics", () => {
    const shapes = shapesOf(probabilisticSatellitesSDCPN.petriNetDefinition);
    expect(shapes.get("satellites_in_orbit")).toBe("discrete");
    expect(shapes.get("debris_objects")).toBe("discrete");
    expect(shapes.get("average_orbital_radius")).toBe("continuous");
    expect(shapes.get("average_orbital_speed")).toBe("continuous");
  });

  it("keeps a metric over counts discrete whatever it computes from them", () => {
    const shapes = shapesOf(supplyChainWithDisruption.petriNetDefinition);
    expect(shapes.get("factory_available")).toBe("discrete");
    expect(shapes.get("inbound_pipeline")).toBe("discrete");
    expect(shapes.get("average_inbound_risk")).toBe("continuous");
    expect(shapes.get("average_waiting_order_age")).toBe("continuous");
  });
});
