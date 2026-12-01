import { functionNamed } from "./functions";
import { lowerToTypeScript, type NamedValue } from "./lower";

import type { ResolvedReference } from "./check";
import type { ComparisonOperator, ExpressionNode } from "./syntax";

/** A stretch of time counted from the instant a condition is judged at. */
export type TimeWindow = { from: number; to: number };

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
  /** How far it is from changing: zero or more where it holds, less where it does not. */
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

/**
 * The values named by the `let`s around a part: a number as the TypeScript
 * it is written as, a condition as the expression to lower where it is read.
 */
type Scope = {
  numbers: ReadonlyMap<string, NamedValue>;
  conditions: ReadonlyMap<string, { node: ExpressionNode; scope: Scope }>;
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
  references: readonly ResolvedReference[],
  inlineMetric: (name: string) => string,
): ConstraintProgram => {
  const atoms: ConstraintAtom[] = [];

  const windowOf = (bounds: ExpressionNode[]): TimeWindow | null => {
    const [from, to] = bounds;
    return from?.kind === "number" && to?.kind === "number"
      ? { from: from.value, to: to.value }
      : null;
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

  /** Whether a part is a condition, by its shape: the check has passed. */
  const isCondition = (node: ExpressionNode, scope: Scope): boolean => {
    switch (node.kind) {
      case "boolean":
        return true;
      case "group":
        return isCondition(node.inner, scope);
      case "let":
        return isCondition(node.body, scope);
      case "unary":
        return node.operator === "not";
      case "binary":
        return !"+-*/^".includes(node.operator);
      case "call":
        return !node.method && functionNamed(node.callee)?.result === "boolean";
      case "reference":
        return scope.conditions.has(node.name);
      case "access":
      case "path":
      case "lambda":
      case "number":
      case "missing":
        return false;
    }
  };

  const lower = (node: ExpressionNode, scope: Scope): ConstraintNode => {
    const write = (part: ExpressionNode) =>
      lowerToTypeScript(part, references, inlineMetric, scope.numbers);
    switch (node.kind) {
      case "group":
        return lower(node.inner, scope);
      case "boolean":
        return { kind: "constant", value: node.value };
      // A named number is written out in the atoms that read it, and a named
      // condition is lowered again wherever its name stands.
      case "let":
        return lower(
          node.body,
          isCondition(node.value, scope)
            ? {
                ...scope,
                conditions: new Map([
                  ...scope.conditions,
                  [node.name, { node: node.value, scope }],
                ]),
              }
            : {
                ...scope,
                numbers: new Map([
                  ...scope.numbers,
                  [
                    node.name,
                    { node: node.value, named: scope.numbers, rows: [] },
                  ],
                ]),
              },
        );
      case "reference": {
        const named = scope.conditions.get(node.name);
        if (named) {
          return lower(named.node, named.scope);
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
        if ("+-*/^".includes(operator)) {
          break;
        }
        atoms.push({
          from: node.from,
          to: node.to,
          condition: write(node),
          margin: marginOf(
            operator as ComparisonOperator,
            write(node.left),
            write(node.right),
          ),
        });
        return { kind: "atom", atom: atoms.length - 1 };
      }
      case "call": {
        const [first, second, ...rest] = node.args;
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
              window: windowOf(second ? [second, ...rest] : []),
              operand: lower(first!, scope),
            };
          case "UNTIL":
            return {
              kind: "until",
              window: windowOf(rest),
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

  const formula = lower(tree, { numbers: new Map(), conditions: new Map() });
  const horizon = horizonOf(formula);
  return {
    atoms,
    formula,
    horizon: Number.isFinite(horizon) ? horizon : null,
  };
};
