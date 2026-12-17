/**
 * The interface of the expression layer: what other blocks import.
 *
 * A text is read in stages, each in the file of its name: it is tokenized,
 * parsed, checked against the names of a model, then lowered.
 * `analyzeExpression` runs them all.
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
export { isOverTokens } from "./check";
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

// What a text lowers to and computes, and every stage in one call.
export { analyzeExpression, valuesOfModel } from "./analyze";
export type { ExpressionAnalysis, LoweredExpression } from "./analyze";
export type {
  ConstraintAtom,
  ConstraintNode,
  ConstraintProgram,
} from "./constraint-program";
export { evaluateExpression } from "./evaluate";
export type { ExpressionValue } from "./evaluate";

// The expression a metric keeps in its code, and the names of a net.
export {
  isTypeScriptMetric,
  readMetricExpression,
  writeMetricExpression,
} from "./metric-code";
export { staleMetricCodes } from "./metric-updates";
export { expressionModelOfNet } from "./net-model";
export { renameInExpression } from "./rename";
export type { ExpressionRenames } from "./rename";

// Writing an expression from a request in words.
export { assistExpression, canAssist } from "./assist";
export type { AssistReply, AssistRequest, ExpressionModelCall } from "./assist";
