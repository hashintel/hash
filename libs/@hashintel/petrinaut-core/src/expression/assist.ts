/**
 * Writing an expression from a request in words. A language model writes
 * the text, the check of the editor judges it, and what the check says goes
 * back to the model until the text passes: nothing reaches the field that
 * the field would mark.
 *
 * This file holds no model and no key. Whoever calls gives the function
 * that reaches a model.
 */
import { analyzeExpression } from "./expression";
import {
  accumulatorWord,
  expressionFunctions,
  isListOnly,
  signatureOf,
  type ExpressionFunction,
} from "./functions";
import {
  writeName,
  type ExpressionDiagnostic,
  type ExpressionDialect,
} from "./syntax";

import type { AbortSignalLike } from "../environment/environment";
import type { ExpressionModel, ExpressionTarget } from "./model";

/** One turn of the exchange with the model. */
export type AssistMessage = { role: "user" | "assistant"; content: string };

/**
 * What the model answers: the whole expression, or null where what is asked
 * cannot be said in the language with the names of the net, and one
 * sentence on what it wrote or why it wrote nothing.
 */
export type AssistReply = { expression: string | null; note: string };

/**
 * Reaches a model with the instructions and the exchange so far, and gives
 * its answer. It throws where the model cannot be reached. `Signal` is the
 * signal of whoever asks: the one a browser has, where the call is made
 * from a page.
 */
export type ExpressionModelCall<
  Signal extends AbortSignalLike = AbortSignalLike,
> = (request: {
  system: string;
  messages: readonly AssistMessage[];
  signal?: Signal;
}) => Promise<AssistReply>;

/** One expression the model wrote, with what the check said of it. */
export type AssistAttempt = {
  expression: string;
  /** None where the expression checks. */
  diagnostics: ExpressionDiagnostic[];
};

export type AssistResult =
  /** An expression that checks, formatted as the editor leaves one. */
  | {
      kind: "written";
      expression: string;
      note: string;
      attempts: AssistAttempt[];
    }
  /** The model says the request cannot be written. */
  | { kind: "declined"; note: string; attempts: AssistAttempt[] }
  /** Every attempt allowed was made and the last one still does not check. */
  | { kind: "unchecked"; attempts: AssistAttempt[] };

const styleRules: Record<ExpressionDialect, string[]> = {
  formula: [
    "A function is written before its arguments, in capitals: `ROUND(RATIO(Infected, Population) * 100)`.",
    "Comparisons are `<`, `<=`, `>`, `>=`, `=` and `<>`. Conditions combine with `AND`, `OR`, `NOT` and `=>` (implies).",
    "What works on a list of tokens takes the list first, then what it computes for each token: `SUM(Queue, .wait * .priority)`, `FILTER(Queue, .urgent)`.",
    "`SUM`, `AVERAGE`, `MIN` and `MAX` are over the tokens of a list only where the argument after the list reads the token: `MAX(Queue, .wait)`. Where it reads none, every argument is a number: `MAX(Queue, Served)` is the larger of two counts.",
    `\`REDUCE(list, step, initial)\` builds a number token by token. In \`step\`, \`${accumulatorWord}\` is the result so far: \`REDUCE(Queue, MAX(${accumulatorWord}, .wait), 0)\`.`,
  ],
  fluent: [
    "A function is written in lower case: `round(ratio(Infected, Population) * 100)`.",
    "Comparisons are `<`, `<=`, `>`, `>=`, `==` and `!=`. Conditions combine with `&&`, `||`, `!` and `=>` (implies).",
    "What works on a list of tokens is a method of the list, and takes what it computes for each token: `Queue.sum(.wait * .priority)`, `Queue.filter(.urgent)`. It is never written as a function with the list as its first argument.",
    "`sum`, `average`, `min` and `max` as functions take numbers: `max(Queue, Served)` is the larger of two counts. As methods they read the token: `Queue.max(.wait)`.",
    `\`list.reduce(step, initial)\` builds a number token by token. In \`step\`, \`${accumulatorWord}\` is the result so far: \`Queue.reduce(max(${accumulatorWord}, .wait), 0)\`.`,
    "No arrow function is written: the per-token argument is the expression itself, with `.name` for the attributes of the token.",
  ],
};

const sharedRules = [
  "Values are numbers, conditions (`true`, `false`) and lists of tokens. There are no strings, no arrays, no objects and no statements.",
  "Arithmetic is `+`, `-`, `*`, `/` and `^`. Parentheses group.",
  "A place is the list of its tokens. Written where a number is needed, a list is how many tokens it holds: `Infected / Population`, `Queue > 10`. `Place.count` says the same and is never needed. `count` is the only thing written after a dot on a list, and no token is reached by its position.",
  "In the argument a function computes for each token, an attribute of that token is a name after a dot: `.wait`. An attribute is never read from a place itself.",
  "A place whose tokens carry no attributes is its count only: no function on a list works on it.",
  "A parameter stands for its value, and so does a metric. A metric cannot read itself.",
  'A name that is not one plain word is written between double quotes: `"Served today"`.',
  "`let name = value in body` gives a value a name for the rest of the expression. Several follow one another without parentheses, each on a line of its own.",
  "Where a function has nothing to compute from, it gives 0, or its last argument where it takes an `otherwise`.",
];

const describeFunction = (
  entry: ExpressionFunction,
  dialect: ExpressionDialect,
): string[] => [
  ...(isListOnly(entry)
    ? []
    : [`- \`${signatureOf(entry, false, dialect)}\`: ${entry.description}`]),
  ...(entry.overTokens
    ? [
        `- \`${signatureOf(entry, true, dialect)}\`: ${entry.overTokensDescription ?? entry.description}`,
      ]
    : []),
];

/**
 * Whether a name can go in the instructions. One with a backtick, a quote or
 * a line break cannot be written in an expression, and could break out of
 * the backticks it is shown in.
 */
const isWritable = (name: string): boolean =>
  !/[`"\n\r\u2028\u2029]/u.test(name);

const describeNet = (
  model: ExpressionModel,
  target: ExpressionTarget,
): string => {
  const self = target.kind === "metric" ? target.self : undefined;
  const places = model.places
    .filter((place) => isWritable(place.name))
    .map((place) => {
      const attributes = (place.attributes ?? []).filter((attribute) =>
        isWritable(attribute.name),
      );
      return `- \`${writeName(place.name)}\`: ${
        attributes.length === 0
          ? "tokens with no attributes"
          : `tokens with ${attributes
              .map(
                (attribute) =>
                  `\`.${attribute.name}\` (${attribute.type === "number" ? "a number" : "a condition"})`,
              )
              .join(", ")}`
      }`;
    });
  const parameters = model.parameters
    .filter((parameter) => isWritable(parameter.variableName))
    .map((parameter) => `- \`${writeName(parameter.variableName)}\``);
  const metrics = model.metrics
    .filter(
      (metric) =>
        metric.expression !== null &&
        metric.name !== self &&
        isWritable(metric.name),
    )
    .map((metric) => `- \`${writeName(metric.name)}\``);
  const section = (title: string, lines: string[]): string =>
    `${title}\n${lines.length > 0 ? lines.join("\n") : "- none"}`;
  return [
    section("Places:", places),
    section("Parameters:", parameters),
    section("Metrics an expression can read:", metrics),
  ].join("\n\n");
};

/**
 * What the model is told before the exchange: the language in the style
 * asked for, its functions from the table the editor checks against, what
 * the expression is for, and the names of the net.
 */
export const assistInstructions = (
  model: ExpressionModel,
  target: ExpressionTarget,
  dialect: ExpressionDialect,
): string => {
  const functions = expressionFunctions
    .filter((entry) => target.kind === "constraint" || !entry.temporal)
    .flatMap((entry) => describeFunction(entry, dialect));
  const purpose =
    target.kind === "metric"
      ? "The expression is a metric: it must give one number, computed at one instant of a run. A list of tokens is only a step on the way: a function has to make one number of it."
      : "The expression is a constraint: it must give a condition. It is judged at one instant, or over a whole run where it uses a function that reads a run. In those functions `from` and `to` are times counted from the instant the condition is judged at.";
  return [
    "You write expressions for Petrinaut, an editor of Petri nets. An expression is one formula over the names of a net, in a small language of its own. It is not TypeScript, a spreadsheet formula or SQL: only what is described below exists, and the editor rejects anything else.",
    `## What the expression is for\n\n${purpose}`,
    `## The language\n\n${[...sharedRules, ...styleRules[dialect]]
      .map((rule) => `- ${rule}`)
      .join("\n")}`,
    `## Functions\n\nThese are all the functions there are. An argument in square brackets can be left out.\n\n${functions.join("\n")}`,
    `## The net\n\nOnly these names exist. Write each one exactly as it is given.\n\n${describeNet(model, target)}`,
    "## Your answer\n\nAnswer with `expression`, the whole expression and nothing around it, and `note`, one short sentence on what it computes. Each expression you write is run through the editor's check, and you are told what the check says until it passes. Where the request cannot be written in this language with these names, answer with `expression` null and say why in `note`: do not write something else than what was asked. Keep to the request: where an expression is already there and the request changes one thing, change that thing only.",
  ].join("\n\n");
};

/** A diagnostic as the model is told of it: the text it is on, what is wrong, and the fix the editor offers. */
const describeDiagnostic = (
  expression: string,
  diagnostic: ExpressionDiagnostic,
): string => {
  const on = expression.slice(diagnostic.from, diagnostic.to);
  return `- ${on === "" ? `at character ${diagnostic.from + 1}` : `on \`${on}\``}: ${diagnostic.message}${
    diagnostic.fix
      ? ` The editor suggests \`${diagnostic.fix.replacement}\`.`
      : ""
  }`;
};

const describeProblems = (
  expression: string,
  diagnostics: readonly ExpressionDiagnostic[],
): string =>
  diagnostics
    .map((diagnostic) => describeDiagnostic(expression, diagnostic))
    .join("\n");

/** What the check says of an empty expression, which has no diagnostic of its own. */
const emptyExpression: ExpressionDiagnostic = {
  severity: "error",
  message: "The expression is empty.",
  from: 0,
  to: 0,
};

const fixRequest =
  "Fix the expression so that it checks. Keep what it computes.";

/**
 * The request as the model first reads it, with the expression the field
 * holds and what the check says of it.
 */
const openingMessage = (
  request: string,
  current: string,
  diagnostics: readonly ExpressionDiagnostic[],
): string => {
  const words = request.trim();
  const asked = `<request>\n${words === "" ? fixRequest : words}\n</request>`;
  if (current.trim() === "") {
    return `${asked}\n\nThe field is empty.`;
  }
  return [
    asked,
    `<current_expression>\n${current}\n</current_expression>`,
    ...(diagnostics.length > 0
      ? [
          `The editor's check says of the current expression:\n${describeProblems(current, diagnostics)}`,
        ]
      : []),
  ].join("\n\n");
};

/** Whether a request is one the model can be asked: words, or an expression with something to fix. */
export const canAssist = (
  request: string,
  current: string,
  model: ExpressionModel,
  target: ExpressionTarget,
  dialect: ExpressionDialect,
): boolean =>
  request.trim() !== "" ||
  (current.trim() !== "" &&
    analyzeExpression(current, model, target, dialect).lowered === null);

/**
 * Asks the model for an expression and has it checked, as many times as it
 * takes for one to pass, up to `maxAttempts`. An empty request asks for the
 * current expression to be fixed.
 */
export const assistExpression = async <Signal extends AbortSignalLike>({
  request,
  current,
  model,
  target,
  dialect,
  call,
  maxAttempts = 4,
  onAttempt,
  signal,
}: {
  /** What is asked for, in words. */
  request: string;
  /** The expression the field holds now. */
  current: string;
  model: ExpressionModel;
  target: ExpressionTarget;
  dialect: ExpressionDialect;
  call: ExpressionModelCall<Signal>;
  maxAttempts?: number;
  /** Told of each expression the model wrote, once it is checked. */
  onAttempt?: (attempt: AssistAttempt, attempts: number) => void;
  /** Stops the exchange: no further call is made, and nothing is answered. */
  signal?: Signal;
}): Promise<AssistResult> => {
  const system = assistInstructions(model, target, dialect);
  const messages: AssistMessage[] = [
    {
      role: "user",
      content: openingMessage(
        request,
        current,
        analyzeExpression(current, model, target, dialect).diagnostics,
      ),
    },
  ];
  const attempts: AssistAttempt[] = [];

  const stopIfAborted = () => {
    if (signal?.aborted) {
      throw new Error("The request was stopped.");
    }
  };

  while (attempts.length < maxAttempts) {
    stopIfAborted();
    // One call is made at a time: each one answers what the check said of the last.
    const reply = await call({ system, messages, signal });
    stopIfAborted();
    if (reply.expression === null) {
      return { kind: "declined", note: reply.note, attempts };
    }
    const expression = reply.expression.trim();
    const { diagnostics, formatted, lowered } = analyzeExpression(
      expression,
      model,
      target,
      dialect,
    );
    const checks = lowered !== null;
    let problems: ExpressionDiagnostic[] = [];
    if (!checks) {
      problems = diagnostics.length > 0 ? diagnostics : [emptyExpression];
    }
    const attempt = { expression, diagnostics: problems };
    attempts.push(attempt);
    onAttempt?.(attempt, attempts.length);
    if (checks) {
      return {
        kind: "written",
        expression: formatted ?? expression,
        note: reply.note,
        attempts,
      };
    }
    messages.push(
      { role: "assistant", content: JSON.stringify(reply) },
      {
        role: "user",
        content: `The editor's check does not pass this expression:\n${describeProblems(expression, problems)}\n\nWrite the whole expression again so that it checks.`,
      },
    );
  }
  return { kind: "unchecked", attempts };
};
