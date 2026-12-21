/**
 * The interface of the expression layer: what other blocks import.
 *
 * A text is read in stages, each in the file of its name: it is tokenized,
 * then parsed.
 */

// The grammar: the tree of a text.
export { walkExpression, writeName } from "./syntax";
export type {
  CallNode,
  ExpressionDiagnostic,
  ExpressionNode,
  ExpressionToken,
} from "./syntax";
