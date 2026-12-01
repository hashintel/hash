/**
 * The functions of the expression language, as one table: checking,
 * completion, the argument hint and lowering all read it.
 */
import type { ExpressionDialect } from "./syntax";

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
};

const value: FunctionParameter = { name: "value", type: "number" };
const condition: FunctionParameter = { name: "condition", type: "boolean" };
const tokens: FunctionParameter = { name: "tokens", type: "tokens" };
const otherwise: FunctionParameter = { name: "otherwise", type: "number" };
const valuePerToken: FunctionParameter = { ...value, perToken: true };

/** How a percentile that falls between two numbers is chosen. */
export const percentileMethods = [
  "linear",
  "lower",
  "higher",
  "nearest",
] as const;

export type PercentileMethod = (typeof percentileMethods)[number];

const window: FunctionParameter[] = [
  { name: "from", type: "number", literal: true },
  { name: "to", type: "number", literal: true },
];

export const expressionFunctions: readonly ExpressionFunction[] = [
  {
    name: "MIN",
    group: "math",
    required: [value],
    rest: value,
    overTokens: {
      required: [valuePerToken],
      optional: [otherwise],
      result: "number",
    },
    result: "number",
    description: "The smallest of the values.",
    overTokensDescription:
      "The smallest value among the tokens. For none it gives the last argument, or 0 without one.",
  },
  {
    name: "MAX",
    group: "math",
    required: [value],
    rest: value,
    overTokens: {
      required: [valuePerToken],
      optional: [otherwise],
      result: "number",
    },
    result: "number",
    description: "The largest of the values.",
    overTokensDescription:
      "The largest value among the tokens. For none it gives the last argument, or 0 without one.",
  },
  {
    name: "SUM",
    group: "math",
    required: [value],
    rest: value,
    overTokens: { required: [valuePerToken], result: "number" },
    result: "number",
    description: "The values added up.",
    overTokensDescription:
      "The value of each token, added up. No token adds up to 0.",
  },
  {
    name: "AVERAGE",
    group: "math",
    required: [value],
    rest: value,
    overTokens: {
      required: [valuePerToken],
      optional: [otherwise],
      result: "number",
    },
    result: "number",
    description: "The mean of the values.",
    overTokensDescription:
      "The mean value of the tokens. For none it gives the last argument, or 0 without one.",
  },
  {
    name: "ABS",
    group: "math",
    required: [value],
    result: "number",
    description: "The value without its sign.",
  },
  {
    name: "SQRT",
    group: "math",
    required: [value],
    result: "number",
    description: "The square root.",
  },
  {
    name: "EXP",
    group: "math",
    required: [value],
    result: "number",
    description: "e raised to the value.",
  },
  {
    name: "LN",
    group: "math",
    required: [value],
    result: "number",
    description: "The natural logarithm.",
  },
  {
    name: "LOG10",
    group: "math",
    required: [value],
    result: "number",
    description: "The logarithm in base 10.",
  },
  {
    name: "ROUND",
    group: "math",
    required: [value],
    result: "number",
    description: "The nearest whole number.",
  },
  {
    name: "FLOOR",
    group: "math",
    required: [value],
    result: "number",
    description: "The whole number at or below the value.",
  },
  {
    name: "CEILING",
    group: "math",
    required: [value],
    result: "number",
    description: "The whole number at or above the value.",
  },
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
  {
    name: "ALWAYS",
    group: "time",
    required: [condition],
    optional: window,
    result: "boolean",
    temporal: true,
    description:
      "Holds where the condition holds at every instant: of the rest of the run, or of the window from..to counted from now.",
  },
  {
    name: "EVENTUALLY",
    group: "time",
    required: [condition],
    optional: window,
    result: "boolean",
    temporal: true,
    description:
      "Holds where the condition holds at some instant: of the rest of the run, or of the window from..to counted from now.",
  },
  {
    name: "UNTIL",
    group: "time",
    required: [condition, { name: "release", type: "boolean" }],
    optional: window,
    result: "boolean",
    temporal: true,
    description:
      "Holds where the release condition comes true, in the window if one is given, and the first condition holds at every instant before.",
  },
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

/** The name of the token in the messages that show a function of it. */
export const tokenWord = "token";
/** The name of the result so far, where no function gives it another. */
export const accumulatorWord = "acc";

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
  const tail = rest
    ? ["…"]
    : optional.length > 0
      ? [`[${optional.map((parameter) => parameter.name).join(", ")}]`]
      : [];
  const written = `${writeFunctionName(entry.name, dialect)}(${[...names, ...tail].join(", ")})`;
  return asMethod ? `${tokens.name}.${written}` : written;
};
