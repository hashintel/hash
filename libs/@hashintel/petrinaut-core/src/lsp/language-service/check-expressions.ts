/**
 * The diagnostics of the model's metrics and constraints, for the net-wide
 * check. An expression is checked by the expression layer, with no file in
 * the language service: its diagnostics are offsets in its own text.
 */
import { analyzeExpression } from "../../expression/expression";
import { readMetricExpression } from "../../expression/metric-code";
import { toTsDiagnostic } from "./check-hir";
import { TS_CATEGORY_ERROR } from "./check-net-timing";

import type { ExpressionModel } from "../../expression/model";
import type { ExpressionDiagnostic } from "../../expression/syntax";
import type { HirDiagnostic } from "../../hir/hir";
import type { Metric, ModelConstraint } from "../../types/sdcpn";
import type ts from "@typescript/typescript6";

/** Code of a diagnostic of the expression layer. Above the range the net's own take. */
export const EXPRESSION_DIAGNOSTIC_CODE = 99300;

type CheckedText = {
  /** The text the diagnostics' offsets are in. */
  content: string;
  diagnostics: ts.Diagnostic[];
};

const diagnosticAt = (
  start: number,
  length: number,
  messageText: string,
): ts.Diagnostic => ({
  file: undefined,
  start,
  length,
  messageText,
  category: TS_CATEGORY_ERROR,
  code: EXPRESSION_DIAGNOSTIC_CODE,
  source: "expression",
});

const ofExpression = (diagnostic: ExpressionDiagnostic): ts.Diagnostic =>
  diagnosticAt(
    diagnostic.from,
    Math.max(diagnostic.to - diagnostic.from, 1),
    diagnostic.message,
  );

/**
 * What does not check in a metric. One written as an expression is checked
 * as its text; where the text checks and the body it stands for still does
 * not compile, the first reason is reported on the whole text. One written
 * in TypeScript reports what its code does not compile for.
 */
export const checkMetric = (
  metric: Pick<Metric, "name" | "code">,
  model: ExpressionModel,
  compileErrors: readonly HirDiagnostic[],
): CheckedText => {
  const kept = readMetricExpression(metric.code);
  if (kept === null) {
    return {
      content: metric.code,
      diagnostics: compileErrors.map(toTsDiagnostic),
    };
  }
  const { diagnostics } = analyzeExpression(
    kept.text,
    model,
    { kind: "metric", self: metric.name },
    kept.dialect,
  );
  if (diagnostics.length > 0) {
    return { content: kept.text, diagnostics: diagnostics.map(ofExpression) };
  }
  const [first] = compileErrors;
  return {
    content: kept.text,
    diagnostics: first
      ? [diagnosticAt(0, Math.max(kept.text.length, 1), first.message)]
      : [],
  };
};

/** What does not check in a constraint. One with no text yet reports nothing. */
export const checkConstraint = (
  constraint: Pick<ModelConstraint, "expression" | "dialect">,
  model: ExpressionModel,
): CheckedText => ({
  content: constraint.expression,
  diagnostics: analyzeExpression(
    constraint.expression,
    model,
    { kind: "constraint" },
    constraint.dialect ?? "formula",
  ).diagnostics.map(ofExpression),
});
