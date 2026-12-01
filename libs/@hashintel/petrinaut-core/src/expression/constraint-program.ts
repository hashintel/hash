import { bind, lowerToTypeScript, type Scope } from "./lower";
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
};

/** What a constraint does with its atoms. It reads no state itself. */
export type ConstraintNode =
  | { kind: "atom"; atom: number }
  | { kind: "constant"; value: boolean }
  | { kind: "not"; operand: ConstraintNode }
  | { kind: "and" | "or"; operands: ConstraintNode[] }
  | { kind: "implies"; left: ConstraintNode; right: ConstraintNode }
  | {
      kind: "always" | "eventually";
      /** Null for the rest of the run. */
      window: TimeWindow | null;
      operand: ConstraintNode;
    }
  | {
      kind: "until";
      window: TimeWindow | null;
      hold: ConstraintNode;
      release: ConstraintNode;
    };

/**
 * A constraint as a simulator would run it: the atoms it observes at each
 * instant, and the formula over them. It is the form between the expression
 * and a monitor; nothing compiles it yet.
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
    case "implies":
      return Math.max(horizonOf(node.left), horizonOf(node.right));
    case "always":
    case "eventually":
      return node.window === null
        ? Number.POSITIVE_INFINITY
        : node.window.to + horizonOf(node.operand);
    case "until":
      return node.window === null
        ? Number.POSITIVE_INFINITY
        : node.window.to +
            Math.max(horizonOf(node.hold), horizonOf(node.release));
  }
};

/**
 * Lowers a checked constraint to its program. Each comparison becomes an
 * atom, and the words, the functions AND and OR and the functions that read
 * a run become the formula. The tree must check as a condition.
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

  const lower = (node: ExpressionNode, scope: Scope): ConstraintNode => {
    const write = (part: ExpressionNode) =>
      lowerToTypeScript(part, checked, inlineMetric, scope);
    switch (node.kind) {
      case "group":
        return lower(node.inner, scope);
      case "boolean":
        return { kind: "constant", value: node.value };
      // A named number is written out in the atoms that read it, and a named
      // condition is lowered again wherever its name stands.
      case "let":
        return lower(node.body, bind(node, scope, []));
      case "reference": {
        const named = scope.get(node.name);
        const isCondition = checked.types.get(node)?.type === "boolean";
        if (isCondition && named && "node" in named) {
          return lower(named.node, named.named);
        }
        break;
      }
      case "unary":
        if (node.operator === "not") {
          return { kind: "not", operand: lower(node.operand, scope) };
        }
        break;
      case "binary": {
        const { operator } = node;
        if (operator === "and" || operator === "or") {
          return flatten(operator, [
            lower(node.left, scope),
            lower(node.right, scope),
          ]);
        }
        if (operator === "=>") {
          return {
            kind: "implies",
            left: lower(node.left, scope),
            right: lower(node.right, scope),
          };
        }
        if (isArithmetic(operator)) {
          break;
        }
        atoms.push({
          from: node.from,
          to: node.to,
          condition: write(node),
          margin: marginOf(operator, write(node.left), write(node.right)),
        });
        return { kind: "atom", atom: atoms.length - 1 };
      }
      case "call": {
        const [first, second] = node.args;
        const operands = () => node.args.map((arg) => lower(arg, scope));
        switch (node.callee) {
          case "AND":
            return flatten("and", operands());
          case "OR":
            return flatten("or", operands());
          case "ALWAYS":
          case "EVENTUALLY":
            return {
              kind: node.callee === "ALWAYS" ? "always" : "eventually",
              window: windowOf(node.args.slice(1)),
              operand: lower(first!, scope),
            };
          case "UNTIL":
            return {
              kind: "until",
              window: windowOf(node.args.slice(2)),
              hold: lower(first!, scope),
              release: lower(second!, scope),
            };
          default:
            break;
        }
        break;
      }
      case "access":
      case "path":
      case "lambda":
      case "number":
      case "missing":
        break;
    }
    throw new Error("A constraint is built from conditions");
  };

  const formula = lower(tree, new Map());
  const horizon = horizonOf(formula);
  return {
    atoms,
    formula,
    horizon: Number.isFinite(horizon) ? horizon : null,
  };
};
