import { isOverTokens, targetOf, type CheckedNames } from "./check";
import { functionNamed } from "./functions";
import {
  windowOf,
  type BinaryOperator,
  type ExpressionNode,
  type TimeWindow,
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
  parameter: (name: string) => number | null | undefined;
  metric: (name: string) => number | null | undefined;
};

/** The samples of one run: a time per sample, and the values at that sample. */
export type ExpressionTrace = {
  times: readonly number[];
  valuesAt: (sample: number) => ExpressionValues;
};

/**
 * What a part of an expression comes to: a number, a condition, a list of
 * tokens, or null where it cannot be computed.
 */
export type ExpressionValue = number | boolean | null | PlaceValue;

const booleanOf = (value: ExpressionValue): boolean | null =>
  typeof value === "boolean" ? value : null;

const tokensOf = (value: ExpressionValue): PlaceValue | null =>
  typeof value === "object" && value !== null && "tokens" in value
    ? value
    : null;

const countOf = (list: PlaceValue): number | null =>
  list.tokens?.length ?? list.count;

/** A value where a number is needed: a list of tokens is how many it holds. */
const numberOf = (value: ExpressionValue): number | null => {
  if (typeof value === "number") {
    return value;
  }
  const list = tokensOf(value);
  return list ? countOf(list) : null;
};

/** A function of numbers on the numbers given, or null for a function that is none. */
const computeNumbers = (callee: string, numbers: number[]): number | null => {
  const total = numbers.reduce((sum, value) => sum + value, 0);
  if (callee === "SUM") {
    return total;
  }
  if (callee === "AVERAGE") {
    return total / numbers.length;
  }
  const math = functionNamed(callee)?.math;
  return math
    ? (Math[math] as (...values: number[]) => number)(...numbers)
    : null;
};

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
 * Computes a checked tree. On `values` alone it reads one instant, and a
 * part that reads a whole run is null. On a `trace` it reads the run from the
 * sample `at`: a window that runs past the last sample is judged on the
 * samples there are. A tree that is a list of tokens comes to how many
 * tokens it holds. Null where a value is unknown or an operand is missing.
 */
export const evaluateExpression = (
  tree: ExpressionNode,
  checked: CheckedNames,
  on: ExpressionValues | { trace: ExpressionTrace; at: number },
): number | boolean | null => {
  const { references } = checked;
  const trace = "trace" in on ? on.trace : null;

  /** The samples a window covers, counted from the sample `at`. */
  const samplesIn = (at: number, window: TimeWindow | null): number[] => {
    const times = trace!.times;
    const now = times[at] ?? 0;
    const samples: number[] = [];
    for (let sample = at; sample < times.length; sample += 1) {
      const elapsed = times[sample]! - now;
      if (window === null || (elapsed >= window.from && elapsed <= window.to)) {
        samples.push(sample);
      }
    }
    return samples;
  };

  const valuesAt = (at: number): ExpressionValues =>
    trace ? trace.valuesAt(at) : (on as ExpressionValues);

  /** One part of the tree at one sample. */
  const read = (
    node: ExpressionNode,
    at: number,
    /** The token each function computing per token around the part is on, outermost first. */
    rows: readonly TokenValues[],
  ): ExpressionValue => {
    const sub = (part: ExpressionNode) => read(part, at, rows);
    /** The fallback of a function that has nothing to compute from: its argument, or 0. */
    const otherwise = (part: ExpressionNode | undefined) =>
      part ? numberOf(sub(part)) : 0;

    switch (node.kind) {
      case "number":
      case "boolean":
        return node.value;
      case "missing":
        return null;
      case "group":
        return sub(node.inner);
      case "reference": {
        const target = targetOf(references, node);
        if (target === "place") {
          return valuesAt(at).place(node.name) ?? null;
        }
        return target === "parameter" || target === "metric"
          ? (valuesAt(at)[target](node.name) ?? null)
          : null;
      }
      case "path":
        return rows.at(-1)?.[node.attribute] ?? null;
      case "access": {
        const list = tokensOf(sub(node.target));
        return list && node.attribute === "count" ? countOf(list) : null;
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
      case "binary":
        return computeBinary(node.operator, sub(node.left), sub(node.right));
      case "call": {
        const { callee, args } = node;
        const [first, second, third] = args;
        if (callee === "ALWAYS" || callee === "EVENTUALLY") {
          if (!trace) {
            return null;
          }
          const [condition, ...bounds] = args;
          const held = samplesIn(at, windowOf(bounds)).map((sample) =>
            condition ? booleanOf(read(condition, sample, rows)) : null,
          );
          if (held.includes(null)) {
            return null;
          }
          return callee === "ALWAYS"
            ? !held.includes(false)
            : held.includes(true);
        }

        // The form on a list, as the check read the call: a function with
        // both forms given a list first is a function of numbers where the
        // argument after the list reads no token.
        const list =
          first && isOverTokens(checked, node) ? tokensOf(sub(first)) : null;
        if (list && second) {
          const { tokens } = list;
          if (!tokens) {
            return null;
          }
          /** What the argument computed per token comes to for one token of the list. */
          const perToken = (token: TokenValues): ExpressionValue =>
            read(second, at, [...rows, token]);
          if (callee === "FILTER") {
            const kept = tokens.filter((token) => perToken(token) === true);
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
          if (part === null || whole === null) {
            return null;
          }
          return whole === 0 ? otherwise(third) : part / whole;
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

  const value = read(tree, "trace" in on ? on.at : 0, []);
  return typeof value === "boolean" ? value : numberOf(value);
};
