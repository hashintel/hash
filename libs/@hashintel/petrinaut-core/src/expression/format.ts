import { writeFunctionName } from "./functions";
import {
  writeName,
  type BinaryOperator,
  type ExpressionDialect,
  type ExpressionNode,
} from "./syntax";

const writeNumber = (value: number): string => String(value);

/** The operators the fluent style writes as TypeScript does. */
const fluentOperators: Partial<Record<BinaryOperator, string>> = {
  and: "&&",
  or: "||",
  "=": "==",
  "<>": "!=",
};

/**
 * An expression on one line: one space around an operator, one after a
 * comma. A formula writes functions and the words AND, OR, NOT, TRUE, FALSE
 * in capitals. The fluent style writes them in lower case, with the
 * operators of TypeScript. Parentheses and the order of the text stay as
 * written. The tree must hold no `missing` node.
 */
const formatInline = (
  tree: ExpressionNode,
  dialect: ExpressionDialect,
): string => {
  const fluent = dialect === "fluent";
  const format = (node: ExpressionNode) => formatInline(node, dialect);
  switch (tree.kind) {
    case "number":
      return writeNumber(tree.value);
    case "boolean":
      return fluent ? String(tree.value) : tree.value ? "TRUE" : "FALSE";
    case "reference":
      return writeName(tree.name);
    case "group":
      return `(${format(tree.inner)})`;
    case "path":
      return `.${tree.attribute}`;
    case "access":
      return `${format(tree.target)}.${tree.attribute}`;
    case "lambda": {
      const names = tree.params.map((param) => param.name);
      return `${names.length === 1 ? names[0] : `(${names.join(", ")})`} => ${format(tree.body)}`;
    }
    case "let":
      return `let ${tree.name} = ${format(tree.value)} in ${format(tree.body)}`;
    case "unary": {
      if (tree.operator === "-") {
        return `-${format(tree.operand)}`;
      }
      if (!fluent) {
        return `NOT ${format(tree.operand)}`;
      }
      // `!` takes one operand: anything longer goes in parentheses.
      const { operand } = tree;
      return operand.kind === "binary" || operand.kind === "let"
        ? `!(${format(operand)})`
        : `!${format(operand)}`;
    }
    case "binary": {
      const { operator } = tree;
      const written = fluent
        ? (fluentOperators[operator] ?? operator)
        : operator === "and" || operator === "or"
          ? operator.toUpperCase()
          : operator;
      return `${format(tree.left)} ${written} ${format(tree.right)}`;
    }
    case "call": {
      const name = writeFunctionName(tree.callee, dialect);
      const [receiver, ...rest] = tree.args;
      return tree.method && receiver
        ? `${format(receiver)}.${name}(${rest.map(format).join(", ")})`
        : `${name}(${tree.args.map(format).join(", ")})`;
    }
    case "missing":
      throw new Error("An expression with a missing operand has no format");
  }
};

/**
 * An expression as the editor leaves it. Each `let` it opens with takes a
 * line of its own, and the expression that uses them the last one.
 */
export const formatExpression = (
  tree: ExpressionNode,
  dialect: ExpressionDialect = "formula",
): string =>
  tree.kind === "let"
    ? `let ${tree.name} = ${formatInline(tree.value, dialect)} in\n${formatExpression(tree.body, dialect)}`
    : formatInline(tree, dialect);
