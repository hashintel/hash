/**
 * The functions of the expression language, as one table: checking,
 * completion, the argument hint and lowering all read it.
 */
import type { ExpressionDialect, ExpressionNode } from "./syntax";

/**
 * What an expression is at one instant: one number, one condition, or a
 * list of tokens. A place is the list of its tokens.
 */
export type ValueType = "number" | "boolean" | "tokens";

export type FunctionParameter = {
  name: string;
  /** `choice` takes one of the words in `choices`, written as it is. */
  type: ValueType | "choice";
  /**
   * A number written in the text, not computed: the bounds of a time window,
   * which are known before a run starts.
   */
  literal?: boolean;
  /**
   * Computed once per token of the list before it, where an attribute of
   * that token is read as `.name`. The fluent style also takes a function
   * that names the token.
   */
  perToken?: boolean;
  /** Also reads the result so far, as `acc`, or as the first name of a function. */
  accumulator?: boolean;
  choices?: readonly string[];
};

export type FunctionGroup = "math" | "logic" | "time" | "tokens";

/** The functions of `Math` the language has, by their names there. */
type MathName =
  | "min"
  | "max"
  | "abs"
  | "sqrt"
  | "exp"
  | "log"
  | "log10"
  | "round"
  | "floor"
  | "ceil";

export type ExpressionFunction = {
  /** In capitals. A text may write it in any case. */
  name: string;
  /** The parameters of the form that takes values. None for a function of lists only. */
  required: readonly FunctionParameter[];
  /** After the required ones: all given or none, or any first few where `optionalInOrder`. */
  optional?: readonly FunctionParameter[];
  optionalInOrder?: boolean;
  /** After the required ones, any number of times. */
  rest?: FunctionParameter;
  /**
   * The form that works on a list of tokens: what follows the list. The
   * fluent style writes this form as a method of the list.
   */
  overTokens?: {
    required: readonly FunctionParameter[];
    optional?: readonly FunctionParameter[];
    result: ValueType;
  };
  result: ValueType;
  /** What kind of work it does: the editor colours a call by it. */
  group: FunctionGroup;
  /** Reads a whole run and not one instant: allowed in a constraint only. */
  temporal?: boolean;
  description: string;
  /** What the form on a list does, where the function has both forms. */
  overTokensDescription?: string;
  /** The function of `Math` that computes the form that takes values, where one does. */
  math?: MathName;
};

const value: FunctionParameter = { name: "value", type: "number" };
const condition: FunctionParameter = { name: "condition", type: "boolean" };
const tokens: FunctionParameter = { name: "tokens", type: "tokens" };
const otherwise: FunctionParameter = { name: "otherwise", type: "number" };
const valuePerToken: FunctionParameter = { ...value, perToken: true };

/** How a percentile that falls between two numbers is chosen. */
const percentileMethods = ["linear", "lower", "higher", "nearest"] as const;

export type PercentileMethod = (typeof percentileMethods)[number];

const window: FunctionParameter[] = [
  { name: "from", type: "number", literal: true },
  { name: "to", type: "number", literal: true },
];

/** A function of numbers that also has the form on a list. */
const aggregate = (
  name: string,
  description: string,
  overTokensDescription: string,
  {
    math,
    emptyGivesOtherwise = true,
  }: { math?: MathName; emptyGivesOtherwise?: boolean } = {},
): ExpressionFunction => ({
  name,
  group: "math",
  required: [value],
  rest: value,
  overTokens: {
    required: [valuePerToken],
    ...(emptyGivesOtherwise ? { optional: [otherwise] } : {}),
    result: "number",
  },
  result: "number",
  description,
  overTokensDescription,
  ...(math ? { math } : {}),
});

const ofOneNumber = (
  name: string,
  math: MathName,
  description: string,
): ExpressionFunction => ({
  name,
  group: "math",
  required: [value],
  result: "number",
  description,
  math,
});

/** A function that reads a whole run, with its window. */
const temporal = (
  name: string,
  required: FunctionParameter[],
  description: string,
): ExpressionFunction => ({
  name,
  group: "time",
  required,
  optional: window,
  result: "boolean",
  temporal: true,
  description,
});

export const expressionFunctions: readonly ExpressionFunction[] = [
  aggregate(
    "MIN",
    "The smallest of the values.",
    "The smallest value among the tokens. For none it gives the last argument, or 0 without one.",
    { math: "min" },
  ),
  aggregate(
    "MAX",
    "The largest of the values.",
    "The largest value among the tokens. For none it gives the last argument, or 0 without one.",
    { math: "max" },
  ),
  aggregate(
    "SUM",
    "The values added up.",
    "The value of each token, added up. No token adds up to 0.",
    { emptyGivesOtherwise: false },
  ),
  aggregate(
    "AVERAGE",
    "The mean of the values.",
    "The mean value of the tokens. For none it gives the last argument, or 0 without one.",
  ),
  ofOneNumber("ABS", "abs", "The value without its sign."),
  ofOneNumber("SQRT", "sqrt", "The square root."),
  ofOneNumber("EXP", "exp", "e raised to the value."),
  ofOneNumber("LN", "log", "The natural logarithm."),
  ofOneNumber("LOG10", "log10", "The logarithm in base 10."),
  ofOneNumber("ROUND", "round", "The nearest whole number."),
  ofOneNumber("FLOOR", "floor", "The whole number at or below the value."),
  ofOneNumber("CEILING", "ceil", "The whole number at or above the value."),
  {
    name: "IF",
    group: "logic",
    required: [
      condition,
      { name: "then", type: "number" },
      { name: "otherwise", type: "number" },
    ],
    result: "number",
    description: "One value where the condition holds, the other where not.",
  },
  {
    name: "AND",
    group: "logic",
    required: [condition],
    rest: condition,
    result: "boolean",
    description: "Holds where every condition holds.",
  },
  {
    name: "OR",
    group: "logic",
    required: [condition],
    rest: condition,
    result: "boolean",
    description: "Holds where one of the conditions holds.",
  },
  {
    name: "RATIO",
    group: "math",
    required: [
      { name: "part", type: "number" },
      { name: "whole", type: "number" },
    ],
    optional: [otherwise],
    result: "number",
    description:
      "The part divided by the whole. Where the whole is 0 it gives the last argument, or 0 without one.",
  },
  {
    name: "FILTER",
    group: "tokens",
    required: [],
    overTokens: {
      required: [{ ...condition, perToken: true }],
      result: "tokens",
    },
    result: "tokens",
    description: "The tokens the condition holds for.",
  },
  {
    name: "REDUCE",
    group: "tokens",
    required: [],
    overTokens: {
      required: [
        { name: "step", type: "number", perToken: true, accumulator: true },
        { name: "initial", type: "number" },
      ],
      result: "number",
    },
    result: "number",
    description:
      "One number built token by token: it starts as the initial value, and the step gives what it is after one more token.",
  },
  {
    name: "MEDIAN",
    group: "tokens",
    required: [],
    overTokens: {
      required: [valuePerToken],
      optional: [otherwise],
      result: "number",
    },
    result: "number",
    description:
      "The middle value of the tokens once sorted. For none it gives the last argument, or 0 without one.",
  },
  {
    name: "PERCENTILE",
    group: "tokens",
    required: [],
    overTokens: {
      required: [valuePerToken, { name: "share", type: "number" }],
      optional: [
        { name: "method", type: "choice", choices: percentileMethods },
        otherwise,
      ],
      result: "number",
    },
    optionalInOrder: true,
    result: "number",
    description:
      "The value below which the share of the tokens lies, the share from 0 to 1: 0.95 is the 95th percentile. Between two values it is linear unless the method says lower, higher or nearest.",
  },
  temporal(
    "ALWAYS",
    [condition],
    "Holds where the condition holds at every instant: of the rest of the run, or of the window from..to counted from now.",
  ),
  temporal(
    "EVENTUALLY",
    [condition],
    "Holds where the condition holds at some instant: of the rest of the run, or of the window from..to counted from now.",
  ),
  temporal(
    "UNTIL",
    [condition, { name: "release", type: "boolean" }],
    "Holds where the release condition comes true, in the window if one is given, and the first condition holds at every instant before.",
  ),
];

const byName = new Map(
  expressionFunctions.map((entry) => [entry.name, entry] as const),
);

/** The function a name written in any case stands for. */
export const functionNamed = (name: string): ExpressionFunction | undefined =>
  byName.get(name.toUpperCase());

/** Whether a function works on a list of tokens and on nothing else. */
export const isListOnly = (entry: ExpressionFunction): boolean =>
  entry.required.length === 0 && entry.overTokens !== undefined;

/** The functions the fluent style writes as methods of a list. */
export const listFunctions: readonly ExpressionFunction[] =
  expressionFunctions.filter((entry) => entry.overTokens !== undefined);

/**
 * The parameters a call is checked against. `overTokens` is the form that
 * takes a list of tokens first.
 */
export const parametersOf = (
  entry: ExpressionFunction,
  overTokens: boolean,
): {
  required: readonly FunctionParameter[];
  optional: readonly FunctionParameter[];
  rest: FunctionParameter | undefined;
} =>
  overTokens && entry.overTokens
    ? {
        required: [tokens, ...entry.overTokens.required],
        optional: entry.overTokens.optional ?? [],
        rest: undefined,
      }
    : {
        required: entry.required,
        optional: entry.optional ?? [],
        rest: entry.rest,
      };

/** The parameter an argument at `index` is given to, if the function takes one there. */
export const parameterAt = (
  entry: ExpressionFunction,
  index: number,
  overTokens = false,
): FunctionParameter | undefined => {
  const { required, optional, rest } = parametersOf(entry, overTokens);
  return required[index] ?? rest ?? optional[index - required.length];
};

/** The name of the result so far, where no function gives it another. */
export const accumulatorWord = "acc";

/** The token a function computing per token is on, with the names it is read by. */
export type TokenRow<Token, Value> = {
  token: Token;
  /** The name of the token, where a function of the fluent style gives it one. */
  name: string | null;
  /** The result so far, in a REDUCE, by the name it has. */
  accumulator: { name: string; value: Value } | null;
};

/**
 * What an argument computed per token reads for one token: its body, and the
 * row the token and the result so far `soFar` of a REDUCE are named in.
 */
export const tokenRow = <Token, Value>(
  argument: ExpressionNode,
  token: Token,
  soFar: Value | undefined,
): { body: ExpressionNode; row: TokenRow<Token, Value> } => {
  const lambda = argument.kind === "lambda" ? argument : null;
  return {
    body: lambda ? lambda.body : argument,
    row: {
      token,
      // A REDUCE names the result so far first, then the token.
      name: lambda?.params[soFar === undefined ? 0 : 1]?.name ?? null,
      accumulator:
        soFar === undefined
          ? null
          : { name: lambda?.params[0]?.name ?? accumulatorWord, value: soFar },
    },
  };
};

/** A function's name as a text of the style writes it. */
export const writeFunctionName = (
  name: string,
  dialect: ExpressionDialect,
): string => (dialect === "fluent" ? name.toLowerCase() : name);

/**
 * A function as its hint writes it: `ALWAYS(condition, [from, to])`, and
 * for the form on a list in the fluent style `tokens.sum(value)`.
 */
export const signatureOf = (
  entry: ExpressionFunction,
  overTokens = false,
  dialect: ExpressionDialect = "formula",
): string => {
  const { required, optional, rest } = parametersOf(entry, overTokens);
  const asMethod = overTokens && dialect === "fluent";
  const names = (asMethod ? required.slice(1) : required).map(
    (parameter) => parameter.name,
  );
  if (rest) {
    names.push("…");
  } else if (optional.length > 0) {
    names.push(`[${optional.map((parameter) => parameter.name).join(", ")}]`);
  }
  const written = `${writeFunctionName(entry.name, dialect)}(${names.join(", ")})`;
  return asMethod ? `${tokens.name}.${written}` : written;
};
