import { describe, expect, it } from "vitest";

import { writeMetricExpression } from "../../expression";
import { checkMetric } from "./check-expressions";

import type { ExpressionModel } from "../../expression";
import type { HirDiagnostic } from "../../hir/hir";

const model: ExpressionModel = {
  places: [{ name: "Queue" }],
  parameters: [],
  metrics: [],
};

describe("checkMetric", () => {
  it("reports a metric whose text is blank", () => {
    const code = writeMetricExpression("  ", null, "");
    expect(checkMetric({ name: "Load", code }, model, [])).toMatchObject({
      content: "  ",
      diagnostics: [
        { start: 0, length: 1, messageText: "The metric needs an expression." },
      ],
    });
  });

  it("reports a metric whose code is blank as it does a blank text", () => {
    expect(checkMetric({ name: "Load", code: "" }, model, [])).toMatchObject({
      content: "",
      diagnostics: [
        { start: 0, length: 1, messageText: "The metric needs an expression." },
      ],
    });
  });

  it("reports on the whole text what stops the body of a text that checks from compiling", () => {
    const code = writeMetricExpression("Queue", null, "");
    const refusal: HirDiagnostic = {
      code: "hir:not-compilable",
      severity: "error",
      message: "This code shape cannot be compiled.",
      span: { start: 7, length: 1 },
    };
    expect(checkMetric({ name: "Load", code }, model, [refusal])).toMatchObject(
      {
        content: "Queue",
        diagnostics: [
          {
            start: 0,
            length: 5,
            messageText: "This code shape cannot be compiled.",
          },
        ],
      },
    );
  });

  it("reports nothing for a text that checks and a body that compiles", () => {
    const code = writeMetricExpression("Queue", null, "");
    expect(checkMetric({ name: "Load", code }, model, [])).toEqual({
      content: "Queue",
      diagnostics: [],
    });
  });
});
