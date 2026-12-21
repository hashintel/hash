/**
 * The interface of the expression layer: what other blocks import.
 *
 * A text is read in stages, each in the file of its name: it is tokenized,
 * parsed, then checked against the names of a model.
 */

// The grammar: the tree of a text.
export { walkExpression, writeName } from "./syntax";
export type {
  CallNode,
  ExpressionDiagnostic,
  ExpressionNode,
  ExpressionToken,
} from "./syntax";

// The check: the names of a model, the functions, and the type of each part.
export type {
  ExpressionType,
  MemberScope,
  ResolvedReference,
  RowScope,
} from "./check";
export {
  expressionFunctions,
  functionNamed,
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
