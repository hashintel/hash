import { lowerToTypeScript } from "./lower";
import {
  isArithmetic,
  windowOf,
  type ComparisonOperator,
  type ExpressionNode,
  type TimeWindow,
} from "./syntax";

import type { CheckedTree } from "./check";

/**
 * One comparison of a constraint: the only part that reads the state. Both
 * texts are TypeScript expressions of the metric surface, so a simulator
 * observes an atom the way it observes a metric.
 */
export type ConstraintAtom = {
  /** Where the comparison is in the expression. */
  from: number;
  to: number;
  /** True where the comparison holds. */
  condition: string;
  /**
   * How far it is from changing: zero where the two sides are equal, and
   * otherwise more than zero where it holds and less where it does not. At
   * zero `<=`, `>=` and `=` hold, and `<`, `>` and `<>` do not.
   */
  margin: string;
  /** Whether it holds where its two sides are equal, which `margin` alone does not say. */
  holdsAtZero: boolean;
};

/** What a constraint does with its atoms. It reads no state itself. */
export type ConstraintNode =
  | { kind: "atom"; atom: number }
  | { kind: "constant"; value: boolean }
  | { kind: "not"; operand: ConstraintNode }
  | { kind: "and" | "or"; operands: ConstraintNode[] }
  | {
      kind: "always" | "eventually";
      /** Null for the rest of the run. */
      window: TimeWindow | null;
      operand: ConstraintNode;
    };

/**
 * A constraint as a simulator runs it: the atoms it observes at each
 * instant, and the formula over them. It is the form between the expression
 * and a monitor. `compileHirArtifacts` compiles the atoms, and a monitor of
 * `simulation/constraint-monitor/` computes the formula.
 */
export type ConstraintProgram = {
  atoms: ConstraintAtom[];
  formula: ConstraintNode;
  /**
   * How long after an instant the formula still reads: 0 for a condition on
   * one instant, null where it reads to the end of the run.
   */
  horizon: number | null;
};

const marginOf = (
  operator: ComparisonOperator,
  left: string,
  right: string,
): string => {
  switch (operator) {
    case "<":
    case "<=":
      return `(${right} - ${left})`;
    case ">":
    case ">=":
      return `(${left} - ${right})`;
    case "=":
      return `-Math.abs(${left} - ${right})`;
    case "<>":
      return `Math.abs(${left} - ${right})`;
  }
};

const horizonOf = (node: ConstraintNode): number => {
  switch (node.kind) {
    case "atom":
    case "constant":
      return 0;
    case "not":
      return horizonOf(node.operand);
    case "and":
    case "or":
      return Math.max(0, ...node.operands.map(horizonOf));
    case "always":
    case "eventually":
      return node.window === null
        ? Number.POSITIVE_INFINITY
        : node.window.to + horizonOf(node.operand);
  }
};

/**
 * Lowers a checked constraint to its program. Each comparison becomes an
 * atom, and the words and the functions that read a run become the formula.
 * The tree must check as a condition.
 */
export const lowerConstraint = (
  tree: ExpressionNode,
  checked: CheckedTree,
  inlineMetric: (name: string) => string,
): ConstraintProgram => {
  const atoms: ConstraintAtom[] = [];

  /** Operands of one kind, with the same kind nested in them brought up a level. */
  const flatten = (
    kind: "and" | "or",
    operands: ConstraintNode[],
  ): ConstraintNode => ({
    kind,
    operands: operands.flatMap((operand) =>
      operand.kind === kind ? operand.operands : [operand],
    ),
  });

  const lower = (node: ExpressionNode): ConstraintNode => {
    const write = (part: ExpressionNode) =>
      lowerToTypeScript(part, checked, inlineMetric);
    switch (node.kind) {
      case "group":
        return lower(node.inner);
      case "boolean":
        return { kind: "constant", value: node.value };
      case "unary":
        if (node.operator === "not") {
          return { kind: "not", operand: lower(node.operand) };
        }
        break;
      case "binary": {
        const { operator } = node;
        if (operator === "and" || operator === "or") {
          return flatten(operator, [lower(node.left), lower(node.right)]);
        }
        if (isArithmetic(operator)) {
          break;
        }
        atoms.push({
          from: node.from,
          to: node.to,
          condition: write(node),
          margin: marginOf(operator, write(node.left), write(node.right)),
          holdsAtZero:
            operator === "<=" || operator === ">=" || operator === "=",
        });
        return { kind: "atom", atom: atoms.length - 1 };
      }
      case "call": {
        const [condition] = node.args;
        if (node.callee === "ALWAYS" || node.callee === "EVENTUALLY") {
          return {
            kind: node.callee === "ALWAYS" ? "always" : "eventually",
            window: windowOf(node),
            operand: lower(condition!),
          };
        }
        break;
      }
      case "reference":
      case "access":
      case "path":
      case "number":
      case "missing":
        break;
    }
    throw new Error("A constraint is built from conditions");
  };

  const formula = lower(tree);
  const horizon = horizonOf(formula);
  return {
    atoms,
    formula,
    horizon: Number.isFinite(horizon) ? horizon : null,
  };
};
