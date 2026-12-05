import { writeFunctionName } from "./functions";
import {
  writeName,
  type BinaryOperator,
  type ExpressionDialect,
  type ExpressionNode,
} from "./syntax";

/** The operators each style writes otherwise than the tree names them. */
const spellings: Record<
  ExpressionDialect,
  Partial<Record<BinaryOperator, string>>
> = {
  formula: { and: "AND", or: "OR" },
  fluent: { and: "&&", or: "||", "=": "==", "<>": "!=" },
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
      // A number too large for a double reads as Infinity, which is no number in the text.
      return Number.isFinite(tree.value) ? String(tree.value) : "1e999";
    case "boolean":
      return fluent ? String(tree.value) : String(tree.value).toUpperCase();
    case "reference":
      return writeName(tree.name);
    case "group":
      return `(${format(tree.inner)})`;
    case "path":
      return `.${tree.attribute}`;
    case "access":
      return `${format(tree.target)}.${tree.attribute}`;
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
      const written = spellings[dialect][tree.operator] ?? tree.operator;
      return `${format(tree.left)} ${written} ${format(tree.right)}`;
    }
    case "call": {
      const name = writeFunctionName(tree.callee, dialect);
      const [receiver, ...rest] = tree.args;
      if (!tree.method || !receiver) {
        return `${name}(${tree.args.map(format).join(", ")})`;
      }
      // A receiver an operator or a `let` ends nowhere before the dot: it is parenthesized.
      const bare = !["let", "binary", "unary"].includes(receiver.kind);
      const list = bare ? format(receiver) : `(${format(receiver)})`;
      return `${list}.${name}(${rest.map(format).join(", ")})`;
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

const indentUnit = "  ";

const logicalOperators: readonly BinaryOperator[] = ["and", "or", "=>"];

/** How long an operand may be to stay on the line a call before it closes on. */
const shortOperand = 16;

/**
 * An expression laid out over lines no longer than `columns` characters,
 * where it can be: a call that does not fit takes one line per argument, a
 * step in from its name, and an operation that does not fit breaks after
 * its operator. What fits stays on one line, written as `formatExpression`
 * writes it. Reading the result gives the same tree. `extraOf` is what a
 * node takes on its line beyond its characters where it is drawn, in
 * characters: nothing for plain text.
 */
export const layoutExpression = (
  tree: ExpressionNode,
  dialect: ExpressionDialect,
  columns: number,
  extraOf: (node: ExpressionNode) => number = () => 0,
): string => {
  /**
   * `column` is where the node starts on its line and `indent` how many
   * steps in that line is. `broken` lays the node out over lines even where
   * it fits on one.
   */
  const write = (
    node: ExpressionNode,
    indent: number,
    column: number,
    broken = false,
  ): string => {
    const inline = formatInline(node, dialect);
    if (!broken && column + inline.length + extraOf(node) <= columns) {
      return inline;
    }
    const pad = indentUnit.repeat(indent);
    const inner = indentUnit.repeat(indent + 1);
    switch (node.kind) {
      case "call": {
        const name = writeFunctionName(node.callee, dialect);
        const [receiver, ...rest] = node.args;
        const asMethod = node.method !== undefined && receiver !== undefined;
        const written = asMethod ? rest : node.args;
        let head = name;
        if (asMethod) {
          const bare = !["let", "binary", "unary"].includes(receiver.kind);
          const list = write(receiver, indent, column + (bare ? 0 : 1));
          head = `${bare ? list : `(${list})`}.${name}`;
        }
        if (written.length === 0) {
          return `${head}()`;
        }
        const lines = written.map(
          (argument) => `${inner}${write(argument, indent + 1, inner.length)}`,
        );
        return `${head}(\n${lines.join(",\n")}\n${pad})`;
      }
      case "binary": {
        const operator = spellings[dialect][node.operator] ?? node.operator;
        const closes = node.left.kind === "call" || node.left.kind === "group";
        const right = formatInline(node.right, dialect);
        // A short operand after a long call stays on the line the call
        // closes on: `SUM(…) > 100` ends with `) > 100`.
        if (
          closes &&
          !logicalOperators.includes(node.operator) &&
          right.length <= shortOperand
        ) {
          return `${write(node.left, indent, column, true)} ${operator} ${right}`;
        }
        // What an implication leads to is a step in: it reads as its body.
        const step = node.operator === "=>" ? indent + 1 : indent;
        const start = indentUnit.repeat(step);
        return `${write(node.left, indent, column)} ${operator}\n${start}${write(node.right, step, start.length)}`;
      }
      case "group":
        return `(\n${inner}${write(node.inner, indent + 1, inner.length)}\n${pad})`;
      case "unary": {
        const operand = formatInline(node.operand, dialect);
        // `!(…)` closes after its operand: it stays on one line.
        if (!inline.endsWith(operand)) {
          return inline;
        }
        const prefix = inline.slice(0, inline.length - operand.length);
        return `${prefix}${write(node.operand, indent, column + prefix.length)}`;
      }
      case "access":
        return `${write(node.target, indent, column, broken)}.${node.attribute}`;
      case "let": {
        const opening = `let ${node.name} = `;
        return `${opening}${write(node.value, indent, column + opening.length)} in\n${pad}${write(node.body, indent, pad.length)}`;
      }
      case "number":
      case "boolean":
      case "reference":
      case "path":
      case "missing":
        return inline;
    }
  };
  if (tree.kind === "let") {
    const opening = `let ${tree.name} = `;
    return `${opening}${write(tree.value, 0, opening.length)} in\n${layoutExpression(tree.body, dialect, columns, extraOf)}`;
  }
  return write(tree, 0, 0);
};
