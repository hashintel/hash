/**
 * HIR-based semantic linting.
 *
 * Combines lowering, type checking and analyses into a single diagnostics
 * pass over one piece of user code. All spans are relative to the
 * user-visible source text, so results can be surfaced in the editor without
 * adjustment.
 *
 * Lowering failures short-circuit: when the code is outside the analyzable
 * subset the result carries a single positioned diagnostic (downgraded to a
 * severity chosen by the caller) and no artifacts.
 */
import { analyzeHir, foldHir } from "./analyze";
import {
  emitBufferDynamicsJs,
  emitBufferKernelJs,
  emitBufferLambdaJs,
  emitBufferMetricJs,
} from "./emit-buffer-js";
import { walkHir } from "./hir";
import { linkMetricReads, metricContextOf } from "./link-metrics";
import {
  lowerStateConstraintToHir,
  lowerTypeScriptToHir,
} from "./lower-typescript";
import { typecheckHir } from "./typecheck";

import type { HirAnalysis } from "./analyze";
import type { HirDiagnostic, HirFunction, Span } from "./hir";
import type { HirFunctionContext } from "./surface-context";
import type { HirTypecheckResult } from "./typecheck";

export type HirLintResult = {
  diagnostics: HirDiagnostic[];
  /** Present when lowering succeeded. */
  fn?: HirFunction;
  analysis?: HirAnalysis;
  typecheck?: HirTypecheckResult;
};

export type HirLintOptions = {
  /**
   * Severity for out-of-subset diagnostics. The HIR pipeline is the only
   * compiler — code outside the subset cannot run — so these default to
   * errors; tooling that only analyzes may downgrade them.
   * @default "error"
   */
  subsetSeverity?: HirDiagnostic["severity"];
};

/** Lint codes that describe out-of-subset code rather than definite bugs. */
const SUBSET_CODES = new Set([
  "hir:unsupported-statement",
  "hir:unsupported-syntax",
  "hir:unsupported-operator",
  "hir:unsupported-call",
  "hir:mutable-binding",
  "hir:destructured-binding",
  "hir:destructured-parameter",
  "hir:if-statement",
  "hir:loop-statement",
  "hir:early-return",
  "hir:spread",
  "hir:computed-key",
  "hir:map-callback",
  "hir:unknown-math-function",
  "hir:math-reference",
]);

const SUBSET_NOTE =
  " Petrinaut compiles a restricted TypeScript subset — rewrite using `const` bindings, conditionals (`?:` or guard `if`s), `.map(...)` and `Math.*`.";

/**
 * `.length` reads that have a standard replacement:
 *
 * - on a transition input (`input.<Place>.length`), the arc weight, a
 *   constant: write the number, or read `.count` for the place's tokens;
 * - on a metric's place tokens (`state.places.<Place>.tokens.length`), the
 *   place's token count: read `state.places.<Place>.count`.
 */
function collectDeprecatedLengths(
  fn: HirFunction,
  types: HirTypecheckResult["types"],
): HirDiagnostic[] {
  const diagnostics: HirDiagnostic[] = [];
  walkHir(fn.body, (expr) => {
    if (expr.kind !== "length") {
      return;
    }
    const targetType = types.get(expr.target.id);
    if (targetType?.kind !== "array") {
      return;
    }
    if (targetType.inputPlace && targetType.length !== undefined) {
      diagnostics.push({
        code: "hir:deprecated-length",
        severity: "hint",
        message: `\`.length\` is deprecated on a transition input: it is the arc weight, always ${targetType.length}. Write ${targetType.length}, or read \`.count\` for how many tokens the place holds.`,
        span: expr.span,
      });
      return;
    }
    const { target } = expr;
    if (
      fn.surface === "metric" &&
      target.kind === "fieldAccess" &&
      target.field === "tokens" &&
      target.target.kind === "fieldAccess"
    ) {
      diagnostics.push({
        code: "hir:deprecated-length",
        severity: "hint",
        message: `\`.tokens.length\` is deprecated: read \`state.places.${target.target.field}.count\` instead.`,
        span: expr.span,
      });
    }
  });
  return diagnostics;
}

function collectMathRandomSpans(fn: HirFunction): Span[] {
  const spans: Span[] = [];
  walkHir(fn.body, (expr) => {
    if (expr.kind === "mathCall" && expr.fn === "random") {
      spans.push(expr.span);
    }
  });
  return spans;
}

function canEmitBufferProgram(
  fn: HirFunction,
  context: HirFunctionContext,
): boolean {
  switch (context.surface) {
    case "dynamics":
      return emitBufferDynamicsJs(fn, context.elements, context.arity) !== null;
    case "lambda":
      return emitBufferLambdaJs(fn, context) !== null;
    case "kernel":
      return emitBufferKernelJs(fn, context) !== null;
    case "metric":
      return emitBufferMetricJs(fn, context) !== null;
    case "scenario-expression":
    case "scenario-code":
      // Scenario surfaces are interpreted (`interpret.ts`), never emitted as
      // buffer programs, so every checked shape can run.
      return true;
  }
}

/**
 * Lints one piece of user code (a bare function body or a legacy
 * `export default Ctor(...)` module — see `user-code-form.ts`).
 *
 * Callers should skip this when the TypeScript checker already reports errors
 * for the same code — HIR lints assume syntactically and type-valid input.
 */
export function lintHirUserCode(
  code: string,
  context: HirFunctionContext,
  options: HirLintOptions = {},
): HirLintResult {
  const subsetSeverity = options.subsetSeverity ?? "error";
  const lowered =
    context.surface === "metric" && context.expected === "boolean"
      ? lowerStateConstraintToHir(code)
      : lowerTypeScriptToHir(
          code,
          context.surface,
          context.surface === "dynamics" ? { arity: context.arity } : {},
        );

  if (!lowered.ok) {
    return {
      diagnostics: lowered.diagnostics.map((diagnostic) =>
        SUBSET_CODES.has(diagnostic.code)
          ? {
              ...diagnostic,
              severity: subsetSeverity,
              message: diagnostic.message + SUBSET_NOTE,
            }
          : diagnostic,
      ),
    };
  }

  const { fn } = lowered;
  const typecheck = typecheckHir(fn, context);
  const analysis = analyzeHir(fn);
  const diagnostics: HirDiagnostic[] = [...typecheck.diagnostics];

  // --- Reproducibility -----------------------------------------------------
  if (analysis.dependencies.usesMathRandom) {
    for (const node of collectMathRandomSpans(fn)) {
      diagnostics.push({
        code: "hir:math-random",
        severity: "warning",
        message:
          "`Math.random()` is not seeded — simulation runs will not be reproducible." +
          (context.surface === "kernel"
            ? " Use `Distribution.Uniform(min, max)` instead."
            : ""),
        span: node,
      });
    }
  }

  // --- Dead transitions ----------------------------------------------------
  if (context.surface === "lambda") {
    const folded = foldHir(fn.body);
    if (
      (context.lambdaType === "stochastic" &&
        folded.kind === "numberLit" &&
        folded.value === 0) ||
      (context.lambdaType === "predicate" &&
        folded.kind === "boolLit" &&
        !folded.value)
    ) {
      diagnostics.push({
        code: "hir:transition-never-fires",
        severity: "warning",
        message:
          context.lambdaType === "stochastic"
            ? "This rate is always 0 — the transition will never fire."
            : "This predicate is always false — the transition will never fire.",
        span: folded.span,
      });
    }
  }

  // --- Deprecated syntax ---------------------------------------------------
  diagnostics.push(...collectDeprecatedLengths(fn, typecheck.types));

  // --- Shared distribution draws -------------------------------------------
  for (const nodeId of analysis.distributionDag.sharedSampleNodeIds) {
    const node = analysis.distributionDag.nodes.find(
      (candidate) => candidate.nodeId === nodeId,
    );
    if (!node) {
      continue;
    }
    const sinkCount = analysis.distributionDag.sinks.filter(
      (sink) => sink.nodeId === nodeId,
    ).length;
    diagnostics.push({
      code: "hir:shared-sample",
      severity: "info",
      message: `This distribution feeds ${sinkCount} output attributes — they will all receive the same sampled value. Construct separate distributions for independent samples.`,
      span: node.span,
    });
  }

  // --- Unused bindings -------------------------------------------------------
  for (const binding of analysis.bindings) {
    if (binding.referenceCount === 0 && !binding.name.startsWith("_")) {
      diagnostics.push({
        code: "hir:unused-binding",
        severity: "hint",
        message: `\`${binding.name}\` is never used.`,
        span: binding.nameSpan,
      });
    }
  }

  // --- Buffer compilability -------------------------------------------------
  // Every runtime surface has exactly one program shape. Surface emitter
  // failures here so editor gating matches `compileHirArtifacts` exactly.
  if (!diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
    // A program is emitted with the metrics it reads bound in it.
    const linked = linkMetricReads(fn, metricContextOf(context));
    if (!linked.ok) {
      diagnostics.push(...linked.diagnostics);
    } else if (!canEmitBufferProgram(linked.fn, context)) {
      diagnostics.push({
        code: "hir:not-compilable",
        severity: "error",
        message:
          "This code shape cannot be compiled to a buffer program (e.g. dynamic token indices, structurally-dynamic results). Restructure it as static token records / `.map(...)` over input tokens.",
        span: fn.body.span,
      });
    }
  }

  return { diagnostics, fn, analysis, typecheck };
}
