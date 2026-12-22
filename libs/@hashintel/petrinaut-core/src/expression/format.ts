import { writeName, writeText, type ExpressionNode } from "./syntax";

/**
 * `text`, which writes `operand`, as an operand of `-` or of an operator that
 * binds more tightly than AND and OR. `NOT` takes the whole comparison after
 * it where `!` takes one operand, so a NOT in that place is written in
 * parentheses: the text then reads back as the tree it was written from.
 */
const asOperand = (operand: ExpressionNode, text: string): string =>
  operand.kind === "unary" && operand.operator === "not" ? `(${text})` : text;

/**
 * An expression as it is written out, on one line: one space around an
 * operator, one after a comma, a time window right after the name of its
 * function, and functions and the words AND, OR, NOT, TRUE, FALSE in
 * capitals. The order of the text stays as written, and so do its
 * parentheses, with one pair more around a `!` that `NOT` would read
 * otherwise. The tree must hold no `missing` node.
 */
export const formatExpression = (tree: ExpressionNode): string => {
  switch (tree.kind) {
    case "number":
      return String(tree.value);
    case "boolean":
      return String(tree.value).toUpperCase();
    case "text":
      return writeText(tree.value);
    case "reference":
      return writeName(tree.name);
    case "group":
      return `(${formatExpression(tree.inner)})`;
    case "path":
      return `.${tree.attribute}`;
    case "access":
      return `${formatExpression(tree.target)}.${tree.attribute}`;
    case "unary": {
      const operand = formatExpression(tree.operand);
      return tree.operator === "-"
        ? `-${asOperand(tree.operand, operand)}`
        : `NOT ${operand}`;
    }
    case "binary": {
      const left = formatExpression(tree.left);
      const right = formatExpression(tree.right);
      // In capitals, which changes the words `and` and `or` alone.
      const operator = tree.operator.toUpperCase();
      return tree.operator === "and" || tree.operator === "or"
        ? `${left} ${operator} ${right}`
        : `${asOperand(tree.left, left)} ${operator} ${asOperand(tree.right, right)}`;
    }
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
