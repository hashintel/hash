import { accumulatorWord } from "./functions";

import type { ResolvedReference } from "./check";
import type { PercentileMethod } from "./functions";
import type { TokenValues } from "./model";
import type { ExpressionNode, LetNode } from "./syntax";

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
 * tokens, the one token a function is on, or null where it cannot be
 * computed.
 */
export type ExpressionValue =
  | number
  | boolean
  | null
  | PlaceValue
  | { token: TokenValues };

/** The token a function computing per token is on, with the names it is read by. */
type Row = {
  token: TokenValues;
  /** The name of the token, where a function of the fluent style gives it one. */
  name: string | null;
  /** The result so far, in a REDUCE, by the name it has. */
  accumulator: { name: string; value: number } | null;
};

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

const numberOf = (value: ExpressionValue): number | null =>
  typeof value === "number" ? value : null;

const booleanOf = (value: ExpressionValue): boolean | null =>
  typeof value === "boolean" ? value : null;

const tokensOf = (value: ExpressionValue): PlaceValue | null =>
  typeof value === "object" && value !== null && "tokens" in value
    ? value
    : null;

const tokenOf = (value: ExpressionValue): TokenValues | null =>
  typeof value === "object" && value !== null && "token" in value
    ? value.token
    : null;

/** The innermost row a name is given in. */
const rowNamed = (
  rows: readonly Row[],
  matches: (row: Row) => boolean,
): Row | undefined => rows.toReversed().find(matches);

const numericFunctions: Record<string, (args: number[]) => number> = {
  MIN: (args) => Math.min(...args),
  MAX: (args) => Math.max(...args),
  SUM: (args) => args.reduce((total, value) => total + value, 0),
  AVERAGE: (args) =>
    args.reduce((total, value) => total + value, 0) / args.length,
  ABS: ([value = Number.NaN]) => Math.abs(value),
  SQRT: ([value = Number.NaN]) => Math.sqrt(value),
  EXP: ([value = Number.NaN]) => Math.exp(value),
  LN: ([value = Number.NaN]) => Math.log(value),
  LOG10: ([value = Number.NaN]) => Math.log10(value),
  ROUND: ([value = Number.NaN]) => Math.round(value),
  FLOOR: ([value = Number.NaN]) => Math.floor(value),
  CEILING: ([value = Number.NaN]) => Math.ceil(value),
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

/** Makes the function that reads one part of a tree at one sample. */
const createReader = (
  references: readonly ResolvedReference[],
  on: ExpressionValues | { trace: ExpressionTrace; at: number },
): ((
  node: ExpressionNode,
  at: number,
  scope: Scope,
  rows: readonly Row[],
) => ExpressionValue) => {
  const trace = "trace" in on ? on.trace : null;

  /** The samples a window covers, counted from the sample `at`. */
  const samplesIn = (at: number, window: [number, number] | null): number[] => {
    const times = trace!.times;
    const now = times[at] ?? 0;
    const samples: number[] = [];
    for (let sample = at; sample < times.length; sample += 1) {
      const elapsed = times[sample]! - now;
      if (window === null || (elapsed >= window[0] && elapsed <= window[1])) {
        samples.push(sample);
      }
    }
    return samples;
  };

  const windowOf = (args: ExpressionNode[]): [number, number] | null => {
    const [from, to] = args;
    return from?.kind === "number" && to?.kind === "number"
      ? [from.value, to.value]
      : null;
  };

  const read = (
    node: ExpressionNode,
    at: number,
    scope: Scope,
    /** The token each function computing per token around the part is on, outermost first. */
    rows: readonly Row[],
  ): ExpressionValue => {
    const values = trace ? trace.valuesAt(at) : (on as ExpressionValues);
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
        const reference = references.find(
          (candidate) =>
            candidate.from === node.from && candidate.name === node.name,
        );
        switch (reference?.target) {
          case "local": {
            const named = scope.get(node.name);
            return named ? read(named.node, at, named.scope, named.rows) : null;
          }
          case "token": {
            const row = rowNamed(rows, (entry) => entry.name === node.name);
            return row ? { token: row.token } : null;
          }
          case "accumulator":
            return (
              rowNamed(rows, (entry) => entry.accumulator?.name === node.name)
                ?.accumulator?.value ?? null
            );
          case "place":
            return values.place(node.name) ?? null;
          case "parameter":
          case "metric":
            return values[reference.target](node.name) ?? null;
          case "unknown":
          case undefined:
            return null;
        }
      }
      // falls through: every target returns above
      case "path":
        return rows.at(-1)?.token[node.attribute] ?? null;
      case "lambda":
        return null;
      case "access": {
        const target = sub(node.target);
        const token = tokenOf(target);
        if (token) {
          return token[node.attribute] ?? null;
        }
        const list = tokensOf(target);
        return list && node.attribute === "count"
          ? (list.tokens?.length ?? list.count)
          : null;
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
        const left = sub(node.left);
        const right = sub(node.right);
        switch (node.operator) {
          case "and":
          case "or":
          case "=>": {
            const first = booleanOf(left);
            const second = booleanOf(right);
            if (first === null || second === null) {
              return null;
            }
            return node.operator === "and"
              ? first && second
              : node.operator === "or"
                ? first || second
                : !first || second;
          }
          default: {
            const first = numberOf(left);
            const second = numberOf(right);
            if (first === null || second === null) {
              return null;
            }
            switch (node.operator) {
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
          }
        }
      }
      // falls through: every operator returns above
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
        const perToken = (
          argument: ExpressionNode,
          reduces = false,
        ): ((token: TokenValues, soFar?: number) => ExpressionValue) => {
          const lambda = argument.kind === "lambda" ? argument : null;
          const tokenName = lambda
            ? (lambda.params[reduces ? 1 : 0]?.name ?? null)
            : null;
          const accumulatorName = lambda
            ? (lambda.params[0]?.name ?? accumulatorWord)
            : accumulatorWord;
          return (token, soFar) =>
            read(lambda ? lambda.body : argument, at, scope, [
              ...rows,
              {
                token,
                name: tokenName,
                accumulator:
                  soFar === undefined
                    ? null
                    : { name: accumulatorName, value: soFar },
              },
            ]);
        };

        const list = first ? tokensOf(sub(first)) : null;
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
            const step = perToken(second, true);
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
            return numericFunctions.SUM!(perTokenValues);
          }
          const percentile = callee === "PERCENTILE";
          const share =
            callee === "MEDIAN" ? 0.5 : third ? numberOf(sub(third)) : null;
          if (percentile && share === null) {
            return null;
          }
          if (perTokenValues.length === 0) {
            return otherwise(percentile ? fifth : third);
          }
          if (percentile || callee === "MEDIAN") {
            const method =
              percentile && fourth?.kind === "reference"
                ? (fourth.name.toLowerCase() as PercentileMethod)
                : "linear";
            return percentileOf(perTokenValues, share!, method);
          }
          return numericFunctions[callee]?.(perTokenValues) ?? null;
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
        const compute = numericFunctions[callee];
        return !compute || numbers.includes(null)
          ? null
          : compute(numbers as number[]);
      }
    }
  };

  return read;
};

/**
 * Computes a checked tree. On `values` alone it reads one instant, and a
 * part that reads a whole run is null. On a `trace` it reads the run from the
 * sample `at`: a window that runs past the last sample is judged on the
 * samples there are. Null where a value is unknown or an operand is missing.
 */
export const evaluateExpression = (
  tree: ExpressionNode,
  references: readonly ResolvedReference[],
  on: ExpressionValues | { trace: ExpressionTrace; at: number },
): ExpressionValue =>
  createReader(references, on)(tree, "trace" in on ? on.at : 0, noScope, []);

/**
 * The value of each `let` an expression opens with, in the order of the
 * text: what the editor shows beside a named value.
 */
export const evaluateBindings = (
  tree: ExpressionNode,
  references: readonly ResolvedReference[],
  values: ExpressionValues,
): { binding: LetNode; value: ExpressionValue }[] => {
  const read = createReader(references, values);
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
