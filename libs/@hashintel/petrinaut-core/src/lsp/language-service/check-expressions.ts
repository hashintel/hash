/**
 * The diagnostics of the model's metrics and constraints, for the net-wide
 * check. An expression is checked by the expression layer, with no file in
 * the language service: its diagnostics are offsets in its own text.
 */
import { analyzeExpression, metricExpressionOf } from "../../expression";
import { toTsDiagnostic } from "./check-hir";
import { TS_CATEGORY_ERROR } from "./check-net-timing";

import type { ExpressionDiagnostic, ExpressionModel } from "../../expression";
import type { HirDiagnostic } from "../../hir/hir";
import type { Metric, ModelConstraint } from "../../types/sdcpn";
import type ts from "@typescript/typescript6";

/** Code of a diagnostic of the expression layer. Above the range the net's own take. */
const expressionDiagnosticCode = 99300;

type CheckedText = {
  /** The text the diagnostics' offsets are in. */
  content: string;
  diagnostics: ts.Diagnostic[];
};

/** An error of the expression layer on a stretch of a text, in the shape of a TypeScript diagnostic with no file. */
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
  code: expressionDiagnosticCode,
  source: "expression",
});

/** A diagnostic of an expression as an error at least one character long. One that is `incomplete` is an error too. */
const ofExpression = (diagnostic: ExpressionDiagnostic): ts.Diagnostic =>
  diagnosticAt(
    diagnostic.from,
    Math.max(diagnostic.to - diagnostic.from, 1),
    diagnostic.message,
  );

/**
 * What does not check in a metric. One with nothing written is reported,
 * whether its expression or its code is blank: it computes nothing. One
 * written as an expression is checked as its text; where the text checks
 * and the body it lowers to still does not compile, the first reason is
 * reported on the whole text. One written in TypeScript reports what its
 * code does not compile for.
 */
export const checkMetric = (
  metric: Pick<Metric, "name" | "expression" | "code">,
  model: ExpressionModel,
  compileErrors: readonly HirDiagnostic[],
): CheckedText => {
  const kept = metricExpressionOf(metric);
  const written = kept ?? metric.code ?? "";
  if (written.trim() === "") {
    return {
      content: written,
      diagnostics: [diagnosticAt(0, 1, "The metric needs an expression.")],
    };
  }
  if (kept === null) {
    return {
      content: written,
      diagnostics: compileErrors.map(toTsDiagnostic),
    };
  }
  const { diagnostics } = analyzeExpression(kept, model, {
    kind: "metric",
    self: metric.name,
  });
  if (diagnostics.length > 0) {
    return { content: kept, diagnostics: diagnostics.map(ofExpression) };
  }
  const [first] = compileErrors;
  return {
    content: kept,
    diagnostics: first
      ? [diagnosticAt(0, Math.max(kept.length, 1), first.message)]
      : [],
  };
};

/** What does not check in a constraint. One with no text yet reports nothing. */
export const checkConstraint = (
  constraint: Pick<ModelConstraint, "expression">,
  model: ExpressionModel,
): CheckedText => ({
  content: constraint.expression,
  diagnostics: analyzeExpression(constraint.expression, model, {
    kind: "constraint",
  }).diagnostics.map(ofExpression),
});
