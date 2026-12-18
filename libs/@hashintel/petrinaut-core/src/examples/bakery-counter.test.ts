import { describe, expect, it } from "vitest";

import {
  analyzeExpression,
  expressionModelOfNet,
  readMetricExpression,
  writeMetricExpression,
} from "../expression";
import { PETRINAUT_DEFAULT_SEED } from "../simulation/api";
import { compilePetrinautModel } from "../simulation/compiled-model";
import { bakeryCounter } from "./bakery-counter";

const sdcpn = bakeryCounter.petriNetDefinition;
const constraints = sdcpn.constraints ?? [];

describe("Bakery Counter", () => {
  it("holds each metric as the code the editor writes for its expression", () => {
    const model = expressionModelOfNet(sdcpn);
    for (const metric of sdcpn.metrics ?? []) {
      const text = readMetricExpression(metric.code);
      expect(text, metric.name).not.toBeNull();
      const { lowered } = analyzeExpression(text!, model, {
        kind: "metric",
        self: metric.name,
      });
      expect(lowered?.kind, metric.name).toBe("metric");
      if (lowered?.kind === "metric") {
        expect(metric.code).toBe(
          writeMetricExpression(text!, lowered.body, ""),
        );
      }
    }
  });

  it("has every constraint settled by a run of a minute", () => {
    const run = compilePetrinautModel({ sdcpn }).simulate({
      maxTime: 60,
      seed: PETRINAUT_DEFAULT_SEED,
    });

    const settled = constraints.map(({ name }) => {
      const result = run.constraints[name];
      return [
        name,
        result?.status === "monitored" ? result.verdict.holds !== null : false,
      ];
    });
    expect(settled).toEqual(constraints.map(({ name }) => [name, true]));
    // The oven outpaces the customers, so the tenth loaf is always sold.
    const tenSold = run.constraints.TenSold;
    expect(tenSold?.status === "monitored" && tenSold.verdict.holds).toBe(true);
  });
});
