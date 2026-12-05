import type { ExpressionDialect, ExpressionNode } from "./syntax";

/**
 * The same expression as the other style writes it, as a tree to format: a
 * call on a list of tokens is a method of the list in the fluent style, and
 * a function that takes the list first in a formula. `overTokens` is where
 * the name of each such call starts, as the check found them.
 */
export const convertExpression = (
  tree: ExpressionNode,
  overTokens: readonly number[],
  to: ExpressionDialect,
): ExpressionNode => {
  const convert = (node: ExpressionNode): ExpressionNode => {
    switch (node.kind) {
      case "number":
      case "boolean":
      case "missing":
      case "reference":
      case "path":
        return node;
      case "group":
        return { ...node, inner: convert(node.inner) };
      case "unary":
        return { ...node, operand: convert(node.operand) };
      case "binary":
        return {
          ...node,
          left: convert(node.left),
          right: convert(node.right),
        };
      case "let":
        return {
          ...node,
          value: convert(node.value),
          body: convert(node.body),
        };
      case "access":
        return { ...node, target: convert(node.target) };
      case "call": {
        const { method: _method, ...call } = node;
        const asMethod =
          to === "fluent" && overTokens.includes(node.calleeSpan.from);
        return {
          ...call,
          args: node.args.map(convert),
          ...(asMethod ? { method: { dot: 0 } } : {}),
        };
      }
    }
  };
  return convert(tree);
};
