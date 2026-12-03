import { isOverTokens, targetOf, type CheckedNames } from "./check";
import { functionNamed, type PercentileMethod } from "./functions";
import {
  windowOf,
  type BinaryOperator,
  type ExpressionNode,
  type LetNode,
  type TimeWindow,
} from "./syntax";

import type { ReferenceTarget, TokenValues } from "./model";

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

/** The token a function computing per token is on, and in a REDUCE the result so far. */
type Row = { token: TokenValues; soFar: number | undefined };

/**
 * The values named by the `let`s around a part. A name stands for its
 * expression, read again at whatever instant the name is read at: that is
 * what makes a named condition mean the same inside ALWAYS as written out.
 */
type Scope = ReadonlyMap<
  string,
  { node: ExpressionNode; scope: Scope; rows: readonly Row[] }
>;

const noScope: Scope = new Map();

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

/**
 * The number below which `share` of the numbers lies. The rank it falls on
 * is `share` of the way from the first to the last once sorted, and
 * `method` picks between the two numbers around that rank.
 */
const percentileOf = (
  numbers: readonly number[],
  share: number,
  method: PercentileMethod,
): number => {
  const sorted = numbers.toSorted((left, right) => left - right);
  const rank = Math.min(Math.max(share, 0), 1) * (sorted.length - 1);
  const lower = sorted[Math.floor(rank)]!;
  const higher = sorted[Math.ceil(rank)]!;
  switch (method) {
    case "lower":
      return lower;
    case "higher":
      return higher;
    case "nearest":
      return sorted[Math.round(rank)]!;
    case "linear":
      return lower + (higher - lower) * (rank - Math.floor(rank));
  }
};

const computeBinary = (
  operator: BinaryOperator,
  left: ExpressionValue,
  right: ExpressionValue,
): ExpressionValue => {
  if (operator === "and" || operator === "or" || operator === "=>") {
    const first = booleanOf(left);
    const second = booleanOf(right);
    if (first === null || second === null) {
      return null;
    }
    switch (operator) {
      case "and":
        return first && second;
      case "or":
        return first || second;
      case "=>":
        return !first || second;
    }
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

/** Makes the function that reads one part of a tree at one sample. */
const createReader = (
  checked: CheckedNames,
  on: ExpressionValues | { trace: ExpressionTrace; at: number },
): ((
  node: ExpressionNode,
  at: number,
  scope: Scope,
  rows: readonly Row[],
) => ExpressionValue) => {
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

  /** A name that is no value named by a `let`. */
  const readName = (
    name: string,
    target: Exclude<ReferenceTarget, "local"> | undefined,
    at: number,
    rows: readonly Row[],
  ): ExpressionValue => {
    switch (target) {
      case "accumulator":
        return (
          rows.findLast((entry) => entry.soFar !== undefined)?.soFar ?? null
        );
      case "place":
        return valuesAt(at).place(name) ?? null;
      case "parameter":
      case "metric":
        return valuesAt(at)[target](name) ?? null;
      case "unknown":
      case undefined:
        return null;
    }
  };

  const read = (
    node: ExpressionNode,
    at: number,
    scope: Scope,
    /** The token each function computing per token around the part is on, outermost first. */
    rows: readonly Row[],
  ): ExpressionValue => {
    const sub = (part: ExpressionNode) => read(part, at, scope, rows);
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
      case "let":
        return read(
          node.body,
          at,
          new Map([...scope, [node.name, { node: node.value, scope, rows }]]),
          rows,
        );
      case "reference": {
        const target = targetOf(references, node);
        if (target !== "local") {
          return readName(node.name, target, at, rows);
        }
        const named = scope.get(node.name);
        return named ? read(named.node, at, named.scope, named.rows) : null;
      }
      case "path":
        return rows.at(-1)?.token[node.attribute] ?? null;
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
        const [first, second, third, fourth, fifth] = args;
        if (callee === "ALWAYS" || callee === "EVENTUALLY") {
          if (!trace) {
            return null;
          }
          const [condition, ...bounds] = args;
          const held = samplesIn(at, windowOf(bounds)).map((sample) =>
            condition ? booleanOf(read(condition, sample, scope, rows)) : null,
          );
          if (held.includes(null)) {
            return null;
          }
          return callee === "ALWAYS"
            ? !held.includes(false)
            : held.includes(true);
        }
        if (callee === "UNTIL") {
          if (!trace) {
            return null;
          }
          const released = samplesIn(at, windowOf(args.slice(2))).find(
            (sample) => second && read(second, sample, scope, rows) === true,
          );
          if (released === undefined) {
            return false;
          }
          for (let sample = at; sample < released; sample += 1) {
            if (!first || read(first, sample, scope, rows) !== true) {
              return false;
            }
          }
          return true;
        }

        /**
         * What the argument computed per token comes to for each token of
         * the list: one value per token, in their order.
         */
        const perToken =
          (argument: ExpressionNode) =>
          (token: TokenValues, soFar?: number): ExpressionValue =>
            read(argument, at, scope, [...rows, { token, soFar }]);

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
          if (callee === "FILTER") {
            const holds = perToken(second);
            const kept = tokens.filter((token) => holds(token) === true);
            return { tokens: kept, count: kept.length };
          }
          if (callee === "REDUCE") {
            const initial = third ? numberOf(sub(third)) : null;
            if (initial === null) {
              return null;
            }
            const step = perToken(second);
            let result: number | null = initial;
            for (const token of tokens) {
              result = numberOf(step(token, result));
              if (result === null) {
                return null;
              }
            }
            return result;
          }
          const compute = perToken(second);
          const numbers = tokens.map((token) => numberOf(compute(token)));
          if (numbers.includes(null)) {
            return null;
          }
          const perTokenValues = numbers as number[];
          if (callee === "SUM") {
            return computeNumbers(callee, perTokenValues);
          }
          if (callee === "PERCENTILE") {
            const share = third ? numberOf(sub(third)) : null;
            if (share === null) {
              return null;
            }
            if (perTokenValues.length === 0) {
              return otherwise(fifth);
            }
            const method =
              fourth?.kind === "reference"
                ? (fourth.name.toLowerCase() as PercentileMethod)
                : "linear";
            return percentileOf(perTokenValues, share, method);
          }
          if (perTokenValues.length === 0) {
            return otherwise(third);
          }
          if (callee === "MEDIAN") {
            return percentileOf(perTokenValues, 0.5, "linear");
          }
          return computeNumbers(callee, perTokenValues);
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
        if (callee === "AND" || callee === "OR") {
          const conditions = computed.map(booleanOf);
          if (conditions.includes(null)) {
            return null;
          }
          return callee === "AND"
            ? !conditions.includes(false)
            : conditions.includes(true);
        }
        const numbers = computed.map(numberOf);
        return numbers.includes(null)
          ? null
          : computeNumbers(callee, numbers as number[]);
      }
    }
  };

  return read;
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
  const value = createReader(checked, on)(
    tree,
    "trace" in on ? on.at : 0,
    noScope,
    [],
  );
  return typeof value === "boolean" ? value : numberOf(value);
};

/**
 * The value of each `let` an expression opens with, in the order of the
 * text: what the editor shows beside a named value.
 */
export const evaluateBindings = (
  tree: ExpressionNode,
  checked: CheckedNames,
  values: ExpressionValues,
): { binding: LetNode; value: ExpressionValue }[] => {
  const read = createReader(checked, values);
  const bindings: { binding: LetNode; value: ExpressionValue }[] = [];
  let scope = noScope;
  for (let node = tree; node.kind === "let"; node = node.body) {
    bindings.push({ binding: node, value: read(node.value, 0, scope, []) });
    scope = new Map([
      ...scope,
      [node.name, { node: node.value, scope, rows: [] }],
    ]);
  }
  return bindings;
};
