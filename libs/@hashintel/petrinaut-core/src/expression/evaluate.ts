import { isOverTokens, targetOf, type CheckedNames } from "./check";
import { functionNamed } from "./functions";
import {
  walkExpression,
  type BinaryOperator,
  type ExpressionNode,
} from "./syntax";

import type { TokenValues } from "./model";

/** A place at one instant: its tokens one by one where known, or only how many. */
export type PlaceValue = {
  tokens: readonly TokenValues[] | null;
  count: number | null;
};

/** What an expression is computed on: a value per name, by what the name is. */
export type ExpressionValues = {
  place: (name: string) => PlaceValue | null | undefined;
  parameter: (name: string) => number | boolean | null | undefined;
  metric: (name: string) => number | null | undefined;
};

/**
 * The parts of trees still to be read before an evaluation gives up. One
 * budget can be given to several evaluations, which then share it.
 */
export type EvaluationBudget = { reads: number };

/**
 * The parts one budget lets be read. A function on a list reads its argument
 * once per token, and one inside another once per pair of tokens: ten nested
 * levels over ten tokens each would read ten billion parts.
 */
const maxReads = 2_000_000;

/** A budget with nothing spent. */
export const evaluationBudget = (): EvaluationBudget => ({ reads: maxReads });

/** Thrown where a budget runs out, and caught by the evaluation it ends. */
const budgetSpent = new Error("The evaluation budget is spent.");

/**
 * What a part of an expression comes to: a number, a condition, a text, a
 * list of tokens, or null where it cannot be computed.
 */
export type ExpressionValue = number | boolean | string | null | PlaceValue;

/** A value where a condition is needed, or null for one that is none. */
const booleanOf = (value: ExpressionValue): boolean | null =>
  typeof value === "boolean" ? value : null;

/** A value that is a list of tokens, or null for one that is none. */
const tokensOf = (value: ExpressionValue): PlaceValue | null =>
  typeof value === "object" && value !== null && "tokens" in value
    ? value
    : null;

/** How many tokens a list holds: its tokens counted where known, its count otherwise. */
const tokenCount = (list: PlaceValue): number | null =>
  list.tokens?.length ?? list.count;

/** A value where a number is needed: a list of tokens is how many it holds. */
const numberOf = (value: ExpressionValue): number | null => {
  if (typeof value === "number") {
    return value;
  }
  const list = tokensOf(value);
  return list ? tokenCount(list) : null;
};

/** A function of numbers on the numbers given, or null for a function that is none. */
const computeNumbers = (callee: string, numbers: number[]): number | null => {
  if (callee === "SUM" || callee === "AVERAGE") {
    const total = numbers.reduce((sum, value) => sum + value, 0);
    return callee === "SUM" ? total : total / numbers.length;
  }
  const math = functionNamed(callee)?.math;
  if (math === "min" || math === "max") {
    // One number at a time: a place can hold more tokens than a call takes arguments.
    return numbers.reduce(
      (best, value) => Math[math](best, value),
      math === "min" ? Infinity : -Infinity,
    );
  }
  return math
    ? (Math[math] as (...values: number[]) => number)(...numbers)
    : null;
};

/**
 * Whether a part can have a value at one instant: no operand in it is
 * missing, and no function in it reads a whole run.
 */
const readsOneInstant = (part: ExpressionNode): boolean => {
  let instant = true;
  walkExpression(part, (node) => {
    if (
      node.kind === "missing" ||
      (node.kind === "call" && functionNamed(node.callee)?.temporal === true)
    ) {
      instant = false;
    }
  });
  return instant;
};

/** An operator on its two values, or null where one is unknown or not what the operator takes. */
const computeBinary = (
  operator: BinaryOperator,
  left: ExpressionValue,
  right: ExpressionValue,
): ExpressionValue => {
  if (operator === "and" || operator === "or") {
    const first = booleanOf(left);
    const second = booleanOf(right);
    if (first === null || second === null) {
      return null;
    }
    return operator === "and" ? first && second : first || second;
  }
  // Two texts are the same or are not, and nothing else is asked of them.
  if (typeof left === "string" && typeof right === "string") {
    if (operator === "=" || operator === "<>") {
      return (left === right) === (operator === "=");
    }
    return null;
  }
  const first = numberOf(left);
  const second = numberOf(right);
  if (first === null || second === null) {
    return null;
  }
  switch (operator) {
    case "+":
      return first + second;
    case "-":
      return first - second;
    case "*":
      return first * second;
    case "/":
      return first / second;
    case "^":
      return first ** second;
    case "<":
      return first < second;
    case "<=":
      return first <= second;
    case ">":
      return first > second;
    case ">=":
      return first >= second;
    case "=":
      return first === second;
    case "<>":
      return first !== second;
  }
};

/**
 * Computes a checked tree on the values of one instant. A tree that is a
 * list of tokens comes to how many tokens it holds. Null where a value it
 * needs is unknown, an operand is missing, a part reads a whole run, or the
 * budget runs out before the tree is computed.
 *
 * An unknown value is not needed where the rest settles the result, as in
 * the body a text lowers to: beside the FALSE of an AND or the TRUE of an
 * OR, and as the part of a RATIO whose whole is 0.
 */
export const evaluateExpression = (
  tree: ExpressionNode,
  checked: CheckedNames,
  values: ExpressionValues,
  budget: EvaluationBudget = evaluationBudget(),
): number | boolean | null => {
  const { references } = checked;

  /** One part of the tree. */
  const read = (
    node: ExpressionNode,
    /** The token each function computing per token around the part is on, outermost first. */
    rows: readonly TokenValues[],
  ): ExpressionValue => {
    if (budget.reads <= 0) {
      throw budgetSpent;
    }
    // oxlint-disable-next-line no-param-reassign -- the budget is shared, and spent here
    budget.reads -= 1;
    const sub = (part: ExpressionNode) => read(part, rows);
    /** The fallback of a function that has nothing to compute from: its argument, or 0. */
    const otherwise = (part: ExpressionNode | undefined) =>
      part ? numberOf(sub(part)) : 0;

    switch (node.kind) {
      case "number":
      case "boolean":
      case "text":
        return node.value;
      case "missing":
        return null;
      case "group":
        return sub(node.inner);
      case "reference": {
        const target = targetOf(references, node);
        return target === "place" ||
          target === "parameter" ||
          target === "metric"
          ? (values[target](node.name) ?? null)
          : null;
      }
      case "path":
        return rows.at(-1)?.[node.attribute] ?? null;
      case "access": {
        const list = tokensOf(sub(node.target));
        return list && node.attribute === "count" ? tokenCount(list) : null;
      }
      case "unary": {
        const operand = sub(node.operand);
        if (node.operator === "-") {
          const number = numberOf(operand);
          return number === null ? null : -number;
        }
        const condition = booleanOf(operand);
        return condition === null ? null : !condition;
      }
      case "binary": {
        const { operator } = node;
        const left = sub(node.left);
        const right = sub(node.right);
        if (operator === "and" || operator === "or") {
          // FALSE settles an AND and TRUE an OR, whatever the other side
          // comes to: that side can be unknown at this instant.
          const settling = operator === "or";
          if (
            (left === settling &&
              right === null &&
              readsOneInstant(node.right)) ||
            (right === settling && left === null && readsOneInstant(node.left))
          ) {
            return settling;
          }
        }
        return computeBinary(operator, left, right);
      }
      case "call": {
        const { callee, args } = node;
        const [first, second, third] = args;
        // The form on a list, as the check read the call: a function with
        // both forms given a list first is a function of numbers where the
        // argument after the list reads no token.
        const list =
          first && isOverTokens(checked, node) ? tokensOf(sub(first)) : null;
        if (list && second) {
          // A list that holds no token has none to read, known one by one or not.
          const tokens = list.tokens ?? (list.count === 0 ? [] : null);
          if (!tokens) {
            return null;
          }
          /** What the argument computed per token comes to for one token of the list. */
          const perToken = (token: TokenValues): ExpressionValue =>
            read(second, [...rows, token]);
          if (callee === "FILTER") {
            const held = tokens.map((token) => booleanOf(perToken(token)));
            if (held.includes(null)) {
              return null;
            }
            const kept = tokens.filter((_token, index) => held[index]);
            return { tokens: kept, count: kept.length };
          }
          const numbers = tokens.map((token) => numberOf(perToken(token)));
          if (numbers.includes(null)) {
            return null;
          }
          // No token adds up to 0. The other functions have nothing to compute from.
          return numbers.length === 0 && callee !== "SUM"
            ? otherwise(third)
            : computeNumbers(callee, numbers as number[]);
        }

        if (callee === "RATIO") {
          const part = first ? numberOf(sub(first)) : null;
          const whole = second ? numberOf(sub(second)) : null;
          // A whole of 0 gives the fallback before the part is read: the
          // part can be unknown at this instant.
          if (
            whole === 0 &&
            first &&
            (part !== null || readsOneInstant(first))
          ) {
            return otherwise(third);
          }
          return part === null || whole === null ? null : part / whole;
        }

        const computed = args.map(sub);
        if (callee === "IF") {
          const condition = booleanOf(computed[0] ?? null);
          return condition === null
            ? null
            : numberOf((condition ? computed[1] : computed[2]) ?? null);
        }
        const numbers = computed.map(numberOf);
        return numbers.includes(null)
          ? null
          : computeNumbers(callee, numbers as number[]);
      }
    }
  };

  try {
    const value = read(tree, []);
    return typeof value === "boolean" ? value : numberOf(value);
  } catch (error) {
    if (error === budgetSpent) {
      return null;
    }
    throw error;
  }
};
