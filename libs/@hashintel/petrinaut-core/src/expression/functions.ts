/**
 * The functions of the expression language, as one table: checking,
 * completion, the argument hint and lowering all read it.
 */
/**
 * What an expression is at one instant: one number, one condition, or a
 * list of tokens. A place is the list of its tokens.
 */
export type ValueType = "number" | "boolean" | "tokens";

export type FunctionParameter = {
  name: string;
  type: ValueType;
  /**
   * A number written in the text, not computed: the bounds of a time window,
   * which are known before a run starts.
   */
  literal?: boolean;
  /**
   * Computed once per token of the list before it, where an attribute of
   * that token is read as `.name`.
   */
  perToken?: boolean;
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
  /** After the required ones: all given or none. */
  optional?: readonly FunctionParameter[];
  /** After the required ones, any number of times. */
  rest?: FunctionParameter;
  /** The form that works on a list of tokens: what follows the list. */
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

/** A function that reads a whole run: a condition, with its window. */
const temporal = (name: string, description: string): ExpressionFunction => ({
  name,
  group: "time",
  required: [condition],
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
  temporal(
    "ALWAYS",
    "Holds where the condition holds at every instant: of the rest of the run, or of the window from..to counted from now.",
  ),
  temporal(
    "EVENTUALLY",
    "Holds where the condition holds at some instant: of the rest of the run, or of the window from..to counted from now.",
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

/** A function as its hint writes it: `ALWAYS(condition, [from, to])`. */
export const signatureOf = (
  entry: ExpressionFunction,
  overTokens = false,
): string => {
  const { required, optional, rest } = parametersOf(entry, overTokens);
  const names = required.map((parameter) => parameter.name);
  if (rest) {
    names.push("…");
  } else if (optional.length > 0) {
    names.push(`[${optional.map((parameter) => parameter.name).join(", ")}]`);
  }
  return `${entry.name}(${names.join(", ")})`;
};
