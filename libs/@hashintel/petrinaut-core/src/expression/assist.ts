/**
 * Writing an expression from a request in words. A language model writes
 * the text, the check of the editor judges it, and the model is asked again
 * with what the check said until the text passes: nothing reaches the field
 * that the field would mark.
 *
 * This file holds no model and no key. Whoever calls gives the function
 * that reaches a model.
 */
import { analyzeExpression } from "./analyze";
import {
  expressionFunctions,
  isListOnly,
  signatureOf,
  type ExpressionFunction,
} from "./functions";
import { writeName, type ExpressionDiagnostic } from "./syntax";

import type { AbortSignalLike } from "../environment/environment";
import type { ExpressionModel, ExpressionTarget } from "./model";

/**
 * An expression with what the editor's check says of it, one problem each,
 * in words the model can act on. No problem where it checks.
 */
export type CheckedExpression = { expression: string; problems: string[] };

/** What whoever writes the expression is given, the same at each attempt but for `previous`. */
export type AssistRequest<Signal extends AbortSignalLike = AbortSignalLike> = {
  /** The language, what the expression is for, and the names of the net. */
  instructions: string;
  /** What is asked for, in words. */
  request: string;
  /** The expression the field holds. Empty where the field is. */
  current: CheckedExpression;
  /** The expressions written for this request so far, oldest first. None passed the check. */
  previous: CheckedExpression[];
  signal?: Signal;
};

/**
 * What the model answers: the whole expression, or null where what is asked
 * cannot be said in the language with the names of the net, and one
 * sentence on what it wrote or why it wrote nothing.
 */
export type AssistReply = { expression: string | null; note: string };

/**
 * Reaches a model with a request and gives its answer. It throws where the
 * model cannot be reached. `Signal` is the signal of whoever asks: the one a
 * browser has, where the call is made from a page.
 */
export type ExpressionModelCall<
  Signal extends AbortSignalLike = AbortSignalLike,
> = (request: AssistRequest<Signal>) => Promise<AssistReply>;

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

const rules = [
  "Values are numbers, conditions (`true`, `false`) and lists of tokens. There are no strings, no arrays, no objects and no statements.",
  "Arithmetic is `+`, `-`, `*`, `/` and `^`. Parentheses group.",
  "A place is the list of its tokens. Written where a number is needed, a list is how many tokens it holds: `Infected / Population`, `Queue > 10`. `Place.count` says the same and is never needed. `count` is the only thing written after a dot on a list, and no token is reached by its position.",
  "In the argument a function computes for each token, an attribute of that token is a name after a dot: `.wait`. An attribute is never read from a place itself.",
  "A place whose tokens carry no attributes is its count only: no function on a list works on it.",
  "A parameter stands for its value, and so does a metric. A metric cannot read itself.",
  'A name that is not one plain word is written between double quotes: `"Served today"`.',
  "Where a function has nothing to compute from, it gives 0, or its last argument where it takes an `otherwise`.",
  "A function is written before its arguments, in capitals: `ROUND(RATIO(Infected, Population) * 100)`.",
  "Comparisons are `<`, `<=`, `>`, `>=`, `=` and `<>`. Conditions combine with `AND`, `OR` and `NOT`.",
  "What works on a list of tokens takes the list first, then what it computes for each token: `SUM(Queue, .wait * .priority)`, `FILTER(Queue, .urgent)`.",
  "`SUM`, `AVERAGE`, `MIN` and `MAX` are over the tokens of a list only where the argument after the list reads the token: `MAX(Queue, .wait)`. Where it reads none, every argument is a number: `MAX(Queue, Served)` is the larger of two counts.",
];

/** The lines that tell the model of one function: one for each form it has. */
const describeFunction = (entry: ExpressionFunction): string[] => [
  ...(isListOnly(entry)
    ? []
    : [`- \`${signatureOf(entry)}\`: ${entry.description}`]),
  ...(entry.overTokens
    ? [
        `- \`${signatureOf(entry, true)}\`: ${entry.overTokensDescription ?? entry.description}`,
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

/**
 * The names of the net as the model is told of them: places with the
 * attributes of their tokens, parameters, and the metrics an expression can
 * read, which is every metric but the one being written. One written in
 * TypeScript is read by its name as any other is.
 */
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
    .filter((parameter) => isWritable(parameter.name))
    .map(
      (parameter) =>
        `- \`${writeName(parameter.name)}\`${parameter.type === "boolean" ? " (a condition)" : ""}`,
    );
  const metrics = model.metrics
    .filter((metric) => metric.name !== self && isWritable(metric.name))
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
 * What the model is told before the exchange: the language, its functions
 * from the table the editor checks against, what the expression is for, and
 * the names of the net.
 */
export const assistInstructions = (
  model: ExpressionModel,
  target: ExpressionTarget,
): string => {
  const functions = expressionFunctions
    .filter((entry) => target.kind === "constraint" || !entry.temporal)
    .flatMap(describeFunction);
  const purpose =
    target.kind === "metric"
      ? "The expression is a metric: it must give one number, computed at one instant of a run. A list of tokens is only a step on the way: a function has to make one number of it."
      : "The expression is a constraint: it must give a condition. It is judged at one instant, or over a whole run where it uses a function that reads a run. Such a function takes a time window in square brackets between its name and its parenthesis: `ALWAYS[0, 50](Infected < 500)`. `from` and `to` are two numbers written out, times counted from the instant the condition is judged at. Without the window the function reads the rest of the run: `ALWAYS(Infected < 500)`. A window is never written as two more arguments.";
  return [
    "You write expressions for Petrinaut, an editor of Petri nets. An expression is one formula over the names of a net, in a small language of its own. It is not TypeScript, a spreadsheet formula or SQL: only what is described below exists, and the editor rejects anything else.",
    `## What the expression is for\n\n${purpose}`,
    `## The language\n\n${rules.map((rule) => `- ${rule}`).join("\n")}`,
    `## Functions\n\nThese are all the functions there are. An argument followed by a question mark can be left out, and so can a time window. Square brackets are written for a time window and for nothing else.\n\n${functions.join("\n")}`,
    `## The net\n\nOnly these names exist. Write each one exactly as it is given.\n\n${describeNet(model, target)}`,
    "## Your answer\n\nAnswer with the whole expression and nothing around it, and a note of one short sentence on what it computes. Each expression you write is run through the editor's check, and you are told what the check says until it passes. Where the request cannot be written in this language with these names, write no expression and say why in the note: do not write something else than what was asked. Keep to the request: where an expression is already there and the request changes one thing, change that thing only.",
  ].join("\n\n");
};

/** A diagnostic as the model is told of it: the text it is on, what is wrong, and the fix the editor offers. */
const describeDiagnostic = (
  expression: string,
  diagnostic: ExpressionDiagnostic,
): string => {
  const on = expression.slice(diagnostic.from, diagnostic.to);
  return `${on === "" ? `at character ${diagnostic.from + 1}` : `on \`${on}\``}: ${diagnostic.message}${
    diagnostic.fix
      ? ` The editor suggests \`${diagnostic.fix.replacement}\`.`
      : ""
  }`;
};

/** An expression with every diagnostic of it as the model is told of them. */
const checked = (
  expression: string,
  diagnostics: readonly ExpressionDiagnostic[],
): CheckedExpression => ({
  expression,
  problems: diagnostics.map((diagnostic) =>
    describeDiagnostic(expression, diagnostic),
  ),
});

/** What the check says of an empty expression, which has no diagnostic of its own. */
const emptyExpression: ExpressionDiagnostic = {
  severity: "error",
  message: "The expression is empty.",
  from: 0,
  to: 0,
};

/** What an empty request asks for. */
const fixRequest =
  "Fix the expression so that it checks. Keep what it computes.";

/** Whether a request is one the model can be asked: words, or an expression with something to fix. */
export const canAssist = (
  request: string,
  current: string,
  model: ExpressionModel,
  target: ExpressionTarget,
): boolean =>
  request.trim() !== "" ||
  (current.trim() !== "" &&
    analyzeExpression(current, model, target).lowered === null);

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
  call: ExpressionModelCall<Signal>;
  maxAttempts?: number;
  /** Told of each expression the model wrote, once it is checked. */
  onAttempt?: (attempt: AssistAttempt, attempts: number) => void;
  /** Stops the exchange: no further call is made, and nothing is answered. */
  signal?: Signal;
}): Promise<AssistResult> => {
  const asked = {
    instructions: assistInstructions(model, target),
    request: request.trim() === "" ? fixRequest : request.trim(),
    current: checked(
      current,
      analyzeExpression(current, model, target).diagnostics,
    ),
  };
  const attempts: AssistAttempt[] = [];

  const stopIfAborted = () => {
    if (signal?.aborted) {
      throw new Error("The request was stopped.");
    }
  };

  while (attempts.length < maxAttempts) {
    stopIfAborted();
    // One call is made at a time: each one answers what the check said of the last.
    const reply = await call({
      ...asked,
      previous: attempts.map((attempt) =>
        checked(attempt.expression, attempt.diagnostics),
      ),
      signal,
    });
    stopIfAborted();
    if (reply.expression === null) {
      return { kind: "declined", note: reply.note, attempts };
    }
    const expression = reply.expression.trim();
    const { diagnostics, formatted, lowered } = analyzeExpression(
      expression,
      model,
      target,
    );
    const checks = lowered !== null;
    let problems: ExpressionDiagnostic[] = [];
    if (!checks) {
      problems = diagnostics.length > 0 ? diagnostics : [emptyExpression];
    }
    const attempt = { expression, diagnostics: problems };
    attempts.push(attempt);
    onAttempt?.(attempt, attempts.length);
    // Whoever is told of the attempt may stop the exchange.
    stopIfAborted();
    if (checks) {
      return {
        kind: "written",
        expression: formatted!,
        note: reply.note,
        attempts,
      };
    }
  }
  return { kind: "unchecked", attempts };
};
