import { describe, expect, it } from "vitest";

import { metricBodiesOf } from "./metric-bodies";
import { isTypeScriptMetric, metricExpressionOf } from "./metric-source";

import type { ExpressionNet } from "./net-model";

const place = (name: string) => ({ id: `place-${name}`, name });

const net = (metrics: ExpressionNet["metrics"]): ExpressionNet => ({
  places: [place("Infected"), place("Recovered")],
  parameters: [{ name: "rate", type: "real" }],
  metrics,
});

describe("metricBodiesOf", () => {
  it("gives each expression the body it lowers to, in the order of the metrics", () => {
    expect(
      metricBodiesOf(
        net([
          { name: "Total", expression: "Infected.count + Recovered.count" },
          { name: "Share", expression: "Infected.count / Total" },
          { name: "Scaled", expression: "Total * rate" },
        ]),
      ),
    ).toEqual([
      'return (state.places["Infected"].count + state.places["Recovered"].count);',
      'return (state.places["Infected"].count / metrics["Total"]);',
      'return (metrics["Total"] * parameters.rate);',
    ]);
  });

  it("gives a metric written in TypeScript its code", () => {
    expect(
      metricBodiesOf(
        net([
          { name: "Handwritten", code: "return 1;" },
          { name: "Reader", expression: "Handwritten + 1" },
        ]),
      ),
    ).toEqual(["return 1;", 'return (metrics["Handwritten"] + 1);']);
  });

  it("gives a blank expression the body that returns 0, and what reads it its own", () => {
    expect(
      metricBodiesOf(
        net([
          { name: "Blank", expression: "  " },
          { name: "Reader", expression: "Blank + 1" },
        ]),
      ),
    ).toEqual(["return 0;", 'return (metrics["Blank"] + 1);']);
  });

  it("gives no body to an expression that does not check, nor to one that reads it", () => {
    expect(
      metricBodiesOf(
        net([
          { name: "Total", expression: "Recovered.count +" },
          { name: "Share", expression: "Infected.count / Total" },
          { name: "Apart", expression: "Infected" },
        ]),
      ),
    ).toEqual(["", "", 'return state.places["Infected"].count;']);
  });

  it("gives no body to an expression that reads a name the net does not hold", () => {
    expect(
      metricBodiesOf(net([{ name: "Load", expression: "Queue" }])),
    ).toEqual([""]);
  });

  it("answers the same list for the same net", () => {
    const counted = net([{ name: "Load", expression: "Infected" }]);
    expect(metricBodiesOf(counted)).toBe(metricBodiesOf(counted));
  });
});

describe("what a metric is written in", () => {
  it("reads the expression of a metric, and none from TypeScript", () => {
    expect(metricExpressionOf({ expression: "rate * 2" })).toBe("rate * 2");
    expect(metricExpressionOf({ expression: "" })).toBe("");
    expect(metricExpressionOf({ code: "return 1;" })).toBeNull();
  });

  it("counts as TypeScript the code a person wrote, and neither a blank code nor an expression", () => {
    expect(isTypeScriptMetric({ code: "return 1;" })).toBe(true);
    expect(isTypeScriptMetric({ code: "  " })).toBe(false);
    expect(isTypeScriptMetric({ expression: "" })).toBe(false);
    expect(isTypeScriptMetric({ expression: "Infected" })).toBe(false);
  });
});
