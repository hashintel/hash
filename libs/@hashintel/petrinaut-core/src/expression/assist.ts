/**
 * What a language model needs to write an expression from a request in
 * words: the instructions that say the language, what the expression is for
 * and the names of the net, and what the check of the editor says of an
 * expression, in words a model can act on.
 *
 * This file holds no model and no key, and asks nothing: whoever reaches a
 * model is given these.
 */
import { analyzeExpression } from "./analyze";
import {
  expressionFunctions,
  isListOnly,
  signatureOf,
  type ExpressionFunction,
} from "./functions";
import { writeName, type ExpressionDiagnostic } from "./syntax";

import type { ExpressionModel, ExpressionTarget } from "./model";

/** What an expression can be made of, one rule to a line. */
const expressionLanguageRules: readonly string[] = [
  "Values are numbers, conditions (`true`, `false`), texts and lists of tokens. There are no arrays, no objects and no statements.",
  "Arithmetic is `+`, `-`, `*`, `/` and `^`. Parentheses group.",
  "A place is the list of its tokens. Written where a number is needed, a list is how many tokens it holds: `Infected / Population`, `Queue > 10`. `Place.count` says the same and is never needed. `count` is the only thing written after a dot on a list, and no token is reached by its position.",
  "In the argument a function computes for each token, an attribute of that token is a name after a dot: `.wait`. An attribute is never read from a place itself.",
  "A place whose tokens carry no attributes is its count only: no function on a list works on it.",
  "A parameter stands for its value, and so does a metric. A metric cannot read itself.",
  'A name that is not one plain word is written between double quotes: `"Served today"`.',
  "A text is written between single quotes, with a quote inside it written twice: `'contract'`, `'driver''s seat'`. An attribute of a token can be a text, and a text is compared with `=` or `<>` to another text and nothing else: `FILTER(Orders, .kind = 'contract')`. No function takes or gives a text, and neither a parameter nor a metric is one.",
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
 * One line for each form of each function an expression of `kind` can use.
 * A metric uses none of the functions that read a whole run.
 */
const describeExpressionFunctions = (
  kind: ExpressionTarget["kind"],
): string[] =>
  expressionFunctions
    .filter((entry) => kind === "constraint" || !entry.temporal)
    .flatMap(describeFunction);

/**
 * Whether a name can go in the instructions. One with a backtick, a quote or
 * a line break cannot be written in an expression, and could break out of
 * the backticks it is shown in.
 */
const isWritable = (name: string): boolean =>
  !/[`"\n\r\u2028\u2029]/u.test(name);

/** What an attribute of a token is, as a model is told of it. */
const attributeWords = {
  number: "a number",
  boolean: "a condition",
  text: "a text",
} as const;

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
                  `\`.${attribute.name}\` (${attributeWords[attribute.type]})`,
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
  const functions = describeExpressionFunctions(target.kind);
  const purpose =
    target.kind === "metric"
      ? "The expression is a metric: it must give one number, computed at one instant of a run. A list of tokens is only a step on the way: a function has to make one number of it."
      : "The expression is a constraint: it must give a condition. It is judged at one instant, or over a whole run where it uses a function that reads a run. Such a function takes a time window in square brackets between its name and its parenthesis: `ALWAYS[0, 50](Infected < 500)`. `from` and `to` are two numbers written out, times counted from the instant the condition is judged at. Without the window the function reads the rest of the run: `ALWAYS(Infected < 500)`. A window is never written as two more arguments.";
  return [
    "You write expressions for Petrinaut, an editor of Petri nets. An expression is one formula over the names of a net, in a small language of its own. It is not TypeScript, a spreadsheet formula or SQL: only what is described below exists, and the editor rejects anything else.",
    `## What the expression is for\n\n${purpose}`,
    `## The language\n\n${expressionLanguageRules.map((rule) => `- ${rule}`).join("\n")}`,
    `## Functions\n\nThese are all the functions there are. An argument followed by a question mark can be left out, and so can a time window. Square brackets are written for a time window and for nothing else.\n\n${functions.join("\n")}`,
    `## The net\n\nOnly these names exist. Write each one exactly as it is given.\n\n${describeNet(model, target)}`,
    "## Your answer\n\nAnswer with the whole expression and nothing around it, and a note of one short sentence on what it computes. The editor checks the expression you write. Where the request cannot be written in this language with these names, write no expression and say why in the note: do not write something else than what was asked. Keep to the request: where an expression is already there and the request changes one thing, change that thing only.",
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

/** What the check says of an empty expression, which has no diagnostic of its own. */
const emptyExpression: ExpressionDiagnostic = {
  severity: "error",
  message: "The expression is empty.",
  from: 0,
  to: 0,
};

/**
 * What the check of the editor says of `expression`, one problem each, in
 * words a model can act on: the text a problem is on, what is wrong, and
 * the fix the editor offers. None where the expression checks.
 */
export const expressionProblems = (
  expression: string,
  model: ExpressionModel,
  target: ExpressionTarget,
): string[] => {
  const { diagnostics, lowered } = analyzeExpression(expression, model, target);
  if (lowered !== null) {
    return [];
  }
  return (diagnostics.length > 0 ? diagnostics : [emptyExpression]).map(
    (diagnostic) => describeDiagnostic(expression, diagnostic),
  );
};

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
