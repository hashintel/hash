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
 * One condition of a constraint that reads the state: a comparison, or a
 * parameter that is true or false. Its margin is computed by the body of a
 * function of the metric surface, so it compiles the way a metric does.
 */
export type ConstraintAtom = {
  /** Where the condition is in the expression. */
  from: number;
  to: number;
  /**
   * The body that returns its margin, how far it is from changing: zero
   * where the two sides of a comparison are equal, and otherwise more than
   * zero where it holds and less where it does not. At zero `<=`, `>=` and
   * `=` hold, and `<`, `>` and `<>` do not. A parameter is 1 where it is
   * true and -1 where it is false, and so is a comparison of two texts.
   *
   * The margin of a comparison is the difference of its two sides and
   * nothing more, so it is not finite where a side is not, or where the two
   * are further apart than a number holds. Like the value of a metric, a
   * margin that is not finite is no value.
   */
  body: string;
  /** Whether it holds where its margin is zero, which the margin alone does not say. */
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
 * What a constraint lowers to: its atoms, each computed from the state of
 * one instant, and the formula that combines them.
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

/** The margin of a comparison between two TypeScript expressions, as `ConstraintAtom.body` describes it. */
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

/** How long after an instant a formula still reads. Infinity where it reads to the end of the run. */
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
 * atom, and so does each parameter read as a condition. The words and the
 * functions that read a run become the formula. The tree must check as a
 * condition.
 */
export const lowerConstraint = (
  tree: ExpressionNode,
  checked: CheckedTree,
): ConstraintProgram => {
  const atoms: ConstraintAtom[] = [];

  /** Adds the atom of a condition, whose margin `margin` writes from what writes each part of it. */
  const atom = (
    { from, to }: ExpressionNode,
    holdsAtZero: boolean,
    margin: Parameters<typeof lowerToTypeScript>[1],
  ): ConstraintNode => {
    const body = lowerToTypeScript(checked, margin);
    atoms.push({ from, to, body, holdsAtZero });
    return { kind: "atom", atom: atoms.length - 1 };
  };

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

  /** The formula of one condition. Each atom in it is added to `atoms`. */
  const lower = (node: ExpressionNode): ConstraintNode => {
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
        // Two texts are the same or are not: there is no distance between
        // them, so the margin is that of a condition, 1 or -1.
        if (checked.types.get(node.left)?.type === "text") {
          return atom(node, false, (write) => `(${write(node)} ? 1 : -1)`);
        }
        return atom(
          node,
          operator === "<=" || operator === ">=" || operator === "=",
          (write) => marginOf(operator, write(node.left), write(node.right)),
        );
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
      // The one name that is a condition is a parameter of type boolean.
      case "reference":
        return atom(node, false, (write) => `(${write(node)} ? 1 : -1)`);
      case "access":
      case "path":
      case "number":
      case "text":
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
