import { describe, expect, it } from "vitest";

import { analyzeExpression } from "../expression/expression";
import {
  readMetricExpression,
  writeMetricExpression,
} from "../expression/metric-code";
import { expressionModelOfNet } from "../expression/net-model";
import { compileHirArtifacts } from "../hir/compile";
import { PETRINAUT_DEFAULT_SEED } from "../simulation/api";
import { createRunConstraintMonitors } from "../simulation/constraint-monitor/run-monitors";
import { createRunStepper } from "../simulation/steppers/steppers";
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
    const { artifacts, failures } = compileHirArtifacts(sdcpn);
    expect(failures).toEqual([]);
    const stepper = createRunStepper(
      { id: "js-adaptive", parameters: { tolerance: 1e-6 } },
      {
        sdcpn,
        hirArtifacts: artifacts,
        initialMarking: {},
        parameterValues: {},
        seed: PETRINAUT_DEFAULT_SEED,
        maxTime: 60,
      },
    );
    const monitors = createRunConstraintMonitors({
      position: stepper,
      constraints,
      artifacts: artifacts.constraints,
      places: sdcpn.places,
    });
    expect(monitors).not.toBeNull();

    for (;;) {
      const advance = stepper.advance();
      expect(advance.error ?? null).toBeNull();
      monitors!.observe();
      if (advance.completion !== null) {
        monitors!.finish(advance.completion);
        break;
      }
    }

    const results = monitors!.read();
    const settled = constraints.map((constraint) => {
      const result = results[constraint.id];
      return [
        constraint.name,
        result?.status === "monitored" ? result.verdict.holds !== null : false,
      ];
    });
    expect(settled).toEqual(constraints.map(({ name }) => [name, true]));
    // The oven outpaces the customers, so the tenth loaf is always sold.
    const tenSold = results.constraint__ten_sold;
    expect(tenSold?.status === "monitored" && tenSold.verdict.holds).toBe(true);
  });
});
