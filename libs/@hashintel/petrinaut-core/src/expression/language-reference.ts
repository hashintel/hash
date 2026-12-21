/**
 * The expression language as a language model is told of it: its rules and
 * its functions, from the table the editor checks against. Nothing here
 * reads a net, so a prompt can carry it before any net is known.
 */
import {
  expressionFunctions,
  isListOnly,
  signatureOf,
  type ExpressionFunction,
} from "./functions";

import type { ExpressionTarget } from "./model";

/** What an expression can be made of, one rule to a line. */
export const expressionLanguageRules: readonly string[] = [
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
export const describeExpressionFunctions = (
  kind: ExpressionTarget["kind"],
): string[] =>
  expressionFunctions
    .filter((entry) => kind === "constraint" || !entry.temporal)
    .flatMap(describeFunction);

/**
 * The whole language as one text for a model that writes metrics and
 * constraints: what an expression is, the rules, then every function.
 */
export const expressionLanguageReference: string = [
  "A metric and a constraint are each one formula over the names of the root net, in a small language of its own. It is not TypeScript, a spreadsheet formula or SQL: only what is listed here exists, and the editor rejects anything else. A metric gives one number at one instant of a run: `RATIO(Infected, Susceptible + Infected + Recovered)`. A constraint gives a condition: `Queue <= 10`. Write metrics this way always; do not ask the user which language to use.",
  ...expressionLanguageRules.map((rule) => `- ${rule}`),
  "Functions. These are all the functions there are. An argument followed by a question mark can be left out, and so can a time window. `ALWAYS` and `EVENTUALLY` read a whole run and are written in a constraint only.",
  ...describeExpressionFunctions("constraint"),
].join("\n");
