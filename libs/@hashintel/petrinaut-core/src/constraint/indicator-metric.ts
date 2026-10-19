/**
 * A state constraint as a metric the simulation can observe: its boolean
 * body wrapped as `condition ? 1 : 0` and emitted as a buffer metric
 * program, so every run reports 1 on a frame where the condition held and 0
 * where it did not. Aggregated with `min` over a run's frames, that is the
 * "always" quantifier: 1 exactly when the condition held on every sampled
 * frame.
 *
 * The emitter imports no TypeScript compiler, so this runs on the main
 * thread; the authoring side type-checked the body already.
 */
import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  type PetrinautExtensionSettings,
  sanitizeSDCPNForExtensions,
} from "../extensions";
import { emitBufferMetricJs } from "../hir/emit-buffer-js";
import { walkHir } from "../hir/hir";
import { buildMetricContext } from "../hir/surface-context";

import type { HirExpr, HirFunction, HirNumberLit } from "../hir/hir";
import type { HirMetricArtifact } from "../hir/instantiate";
import type { SDCPN } from "../types/sdcpn";
import type { StateConstraint } from "./constraint";

const maxNodeId = (expr: HirExpr): number => {
  let max = -1;
  walkHir(expr, (node) => {
    max = Math.max(max, node.id);
  });
  return max;
};

/** The function's body wrapped as `body ? 1 : 0`, node ids kept unique. */
export const wrapHirAsIndicator = (fn: HirFunction): HirFunction => {
  const firstFreshId = maxNodeId(fn.body) + 1;
  const { span } = fn.body;
  const literal = (id: number, value: 0 | 1): HirNumberLit => ({
    kind: "numberLit",
    id,
    span,
    value,
    raw: String(value),
  });
  return {
    ...fn,
    body: {
      kind: "cond",
      id: firstFreshId,
      span,
      condition: fn.body,
      thenBranch: literal(firstFreshId + 1, 1),
      elseBranch: literal(firstFreshId + 2, 0),
    },
  };
};

/**
 * The body rewritten as its signed margin — how far the condition holds
 * (positive) or fails (negative) on a frame, in the compared quantity's own
 * units — or null when the body has a shape with no distance to the boundary.
 * Mirrors `constraintMargin`'s rules for parameter constraints: `a < b` and
 * `a <= b` give `b - a`, `a > b` and `a >= b` give `a - b`, `==` gives
 * `-|a - b|`, `!=` gives `|a - b|`, `&&` the smaller margin, `||` the larger,
 * `!` the negation and a literal ±1. Node ids stay unique.
 */
export const wrapHirAsMargin = (fn: HirFunction): HirFunction | null => {
  let nextId = maxNodeId(fn.body) + 1;
  const fresh = () => nextId++;
  const marginOf = (expr: HirExpr): HirExpr | null => {
    const { span } = expr;
    switch (expr.kind) {
      case "boolLit":
        return {
          kind: "numberLit",
          id: fresh(),
          span,
          value: expr.value ? 1 : -1,
          raw: expr.value ? "1" : "-1",
        };
      case "let": {
        const inner = marginOf(expr.body);
        return inner === null ? null : { ...expr, body: inner };
      }
      case "unary": {
        if (expr.op !== "!") {
          return null;
        }
        const inner = marginOf(expr.operand);
        return inner === null
          ? null
          : { kind: "unary", id: fresh(), span, op: "-", operand: inner };
      }
      case "binary": {
        switch (expr.op) {
          case "&&":
          case "||": {
            const left = marginOf(expr.left);
            const right = marginOf(expr.right);
            return left === null || right === null
              ? null
              : {
                  kind: "mathCall",
                  id: fresh(),
                  span,
                  fn: expr.op === "&&" ? "min" : "max",
                  args: [left, right],
                };
          }
          case "<":
          case "<=":
            return {
              kind: "binary",
              id: fresh(),
              span,
              op: "-",
              left: expr.right,
              right: expr.left,
            };
          case ">":
          case ">=":
            return {
              kind: "binary",
              id: fresh(),
              span,
              op: "-",
              left: expr.left,
              right: expr.right,
            };
          case "==":
          case "!=": {
            const distance: HirExpr = {
              kind: "mathCall",
              id: fresh(),
              span,
              fn: "abs",
              args: [
                {
                  kind: "binary",
                  id: fresh(),
                  span,
                  op: "-",
                  left: expr.left,
                  right: expr.right,
                },
              ],
            };
            return expr.op === "!="
              ? distance
              : { kind: "unary", id: fresh(), span, op: "-", operand: distance };
          }
          default:
            return null;
        }
      }
      default:
        return null;
    }
  };
  const body = marginOf(fn.body);
  return body === null ? null : { ...fn, body };
};

/**
 * The constraint's signed margin as a metric artifact over `sdcpn`, or null
 * when the body has no margin shape (`wrapHirAsMargin`) or the emitter
 * declines it. Aggregated with `min` over a run's frames it is the run's
 * closest approach to the boundary: negative exactly when the indicator's
 * `min` is 0.
 */
export const compileStateConstraintMargin = (
  constraint: StateConstraint,
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
): HirMetricArtifact | null => {
  const margin = wrapHirAsMargin(constraint.hir);
  if (margin === null) {
    return null;
  }
  const context = buildMetricContext(
    sanitizeSDCPNForExtensions(sdcpn, extensions),
    extensions,
    "real",
  );
  const program = emitBufferMetricJs(margin, context);
  return program === null
    ? null
    : { source: program.source, placeNames: program.placeNames };
};

/**
 * The constraint's indicator as a metric artifact over `sdcpn`, or null when
 * the emitter declines the body (the same shapes `compileHirArtifacts`
 * reports as not compilable).
 */
export const compileStateConstraintIndicator = (
  constraint: StateConstraint,
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
): HirMetricArtifact | null => {
  const context = buildMetricContext(
    sanitizeSDCPNForExtensions(sdcpn, extensions),
    extensions,
    "boolean",
  );
  const program = emitBufferMetricJs(
    wrapHirAsIndicator(constraint.hir),
    context,
  );
  return program === null
    ? null
    : { source: program.source, placeNames: program.placeNames };
};
