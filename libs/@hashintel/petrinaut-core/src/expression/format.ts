import { writeName, type BinaryOperator, type ExpressionNode } from "./syntax";

/** The operators a text writes otherwise than the tree names them. */
const spellings: Partial<Record<BinaryOperator, string>> = {
  and: "AND",
  or: "OR",
};

/**
 * An expression as the editor leaves it, on one line: one space around an
 * operator, one after a comma, a time window right after the name of its
 * function, and functions and the words AND, OR, NOT, TRUE, FALSE in
 * capitals. Parentheses and the order of the text stay as written. The tree
 * must hold no `missing` node.
 */
export const formatExpression = (tree: ExpressionNode): string => {
  switch (tree.kind) {
    case "number":
      // A number too large for a double reads as Infinity, which is no number in the text.
      return Number.isFinite(tree.value) ? String(tree.value) : "1e999";
    case "boolean":
      return String(tree.value).toUpperCase();
    case "reference":
      return writeName(tree.name);
    case "group":
      return `(${formatExpression(tree.inner)})`;
    case "path":
      return `.${tree.attribute}`;
    case "access":
      return `${formatExpression(tree.target)}.${tree.attribute}`;
    case "unary":
      return tree.operator === "-"
        ? `-${formatExpression(tree.operand)}`
        : `NOT ${formatExpression(tree.operand)}`;
    case "binary":
      return `${formatExpression(tree.left)} ${spellings[tree.operator] ?? tree.operator} ${formatExpression(tree.right)}`;
    case "call": {
      const window = tree.window
        ? `[${tree.window.bounds.map(formatExpression).join(", ")}]`
        : "";
      return `${tree.callee}${window}(${tree.args.map(formatExpression).join(", ")})`;
    }
    case "missing":
      throw new Error("An expression with a missing operand has no format");
  }
};
