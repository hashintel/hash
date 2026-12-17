/**
 * The interface of the expression layer: what other blocks import.
 *
 * A text is read in stages, each in the file of its name: it is tokenized,
 * parsed, then checked against the names of a model.
 */

// The grammar: a text to a tree, and a tree back to a text.
export { formatExpression } from "./format";
export { parseExpression } from "./parse";
export { walkExpression, writeName } from "./syntax";
export type {
  CallNode,
  ExpressionDiagnostic,
  ExpressionNode,
  ExpressionToken,
} from "./syntax";
export { tokenizeExpression } from "./tokenize";

// The check: the names of a model, the functions, and the type of each part.
export { checkExpression } from "./check";
export type {
  ExpressionType,
  MemberScope,
  ResolvedReference,
  RowScope,
} from "./check";
export {
  expressionFunctions,
  functionNamed,
  parameterAt,
  parametersOf,
  signatureOf,
  windowBounds,
} from "./functions";
export type { ExpressionFunction } from "./functions";
export type {
  ExpressionModel,
  ExpressionTarget,
  ReferenceTarget,
} from "./model";
