import { isOverTokens, targetOf, type CheckedTree } from "./check";
import { functionNamed } from "./functions";

import type { BinaryOperator, ExpressionNode } from "./syntax";

/**
 * A list of tokens on the way to one number. The metric surface loops over
 * the tokens of a place and nothing else, so a filter is kept apart from the
 * place and written into the one loop of the function that ends the list.
 */
type Collection = {
  /** The tokens of the place, as TypeScript. */
  source: string;
  /** How many tokens the place holds, as TypeScript. */
  size: string;
  /** The conditions a token passes, each written for the name its token has in the loop. */
  where: readonly ((token: string) => string)[];
};

const operators: Record<BinaryOperator, string> = {
  "+": "+",
  "-": "-",
  "*": "*",
  "/": "/",
  "^": "**",
  "<": "<",
  "<=": "<=",
  ">": ">",
  ">=": ">=",
  "=": "===",
  "<>": "!==",
  and: "&&",
  or: "||",
};

/** Whether a part of a checked tree is a list of tokens. */
const isCollection = (checked: CheckedTree, node: ExpressionNode): boolean =>
  checked.types.get(node)?.type === "tokens";

/**
 * Writes a checked tree that reads one instant as a TypeScript expression of
 * the metric surface. A parameter's name reads its value, a metric's name is
 * replaced by the expression `inlineMetric` gives for it, and each function
 * on a list of tokens becomes one loop over the tokens of its place. A list
 * of tokens where a number is needed, the whole tree included, is written
 * as how many tokens it holds. The tree must hold no `missing` node, no
 * unknown name and no function that reads a whole run.
 */
export const lowerToTypeScript = (
  tree: ExpressionNode,
  checked: CheckedTree,
  inlineMetric: (name: string) => string,
): string => {
  const { references } = checked;
  let loops = 0;
  /**
   * The names of one loop: its token and its running result, unlike those
   * of every loop around it. No name of an expression holds a `$`.
   */
  const loopNames = (): { token: string; running: string } => {
    loops += 1;
    return { token: `$token${loops}`, running: `$acc${loops}` };
  };

  /** `rows` is the name the token of each loop around the part has, outermost first. */
  type Write = (node: ExpressionNode, rows: readonly string[]) => string;

  /** The argument a function computes per token, as what it is written as for one token of a loop. */
  const perToken =
    (argument: ExpressionNode, rows: readonly string[], write: Write) =>
    (token: string): string =>
      write(argument, [...rows, token]);

  /** A list of tokens, as the place it comes from and the conditions it kept them by. */
  const collect = (
    node: ExpressionNode,
    rows: readonly string[],
    write: Write,
  ): Collection => {
    switch (node.kind) {
      case "group":
        return collect(node.inner, rows, write);
      case "reference": {
        const place = `state.places[${JSON.stringify(node.name)}]`;
        return { source: `${place}.tokens`, size: `${place}.count`, where: [] };
      }
      case "call": {
        const [tokens, condition] = node.args;
        if (node.callee === "FILTER") {
          const collection = collect(tokens!, rows, write);
          return {
            ...collection,
            where: [...collection.where, perToken(condition!, rows, write)],
          };
        }
        break;
      }
      case "number":
      case "boolean":
      case "unary":
      case "binary":
      case "access":
      case "path":
      case "missing":
        break;
    }
    throw new Error("Only a list of tokens is collected");
  };

  /** The conditions a token of a collection passes, joined: empty where it passes them all. */
  const passes = (collection: Collection, token: string): string =>
    collection.where.map((condition) => condition(token)).join(" && ");

  /** One loop over a collection, where `step` writes the running result after one more token. */
  const loop = (
    collection: Collection,
    start: string,
    step: (token: string, running: string) => string,
  ): string => {
    const { token, running } = loopNames();
    const condition = passes(collection, token);
    return `${collection.source}.reduce((${running}, ${token}) => ${
      condition === ""
        ? step(token, running)
        : `(${condition} ? ${step(token, running)} : ${running})`
    }, ${start})`;
  };

  const countOf = (collection: Collection): string =>
    collection.where.length === 0
      ? collection.size
      : loop(collection, "0", (_token, running) => `${running} + 1`);

  const sumOf = (
    collection: Collection,
    value: (token: string) => string,
  ): string =>
    loop(collection, "0", (token, running) => `${running} + ${value(token)}`);

  /** A result that has no meaning for an empty collection, with the value to give then. */
  const unlessEmpty = (
    collection: Collection,
    otherwise: string,
    result: string,
  ): string => `(${countOf(collection)} === 0 ? ${otherwise} : ${result})`;

  const write: Write = (node, rows) => {
    const sub = (part: ExpressionNode) => write(part, rows);
    const collection = (part: ExpressionNode) => collect(part, rows, write);

    // What is written is one number or one condition: a list is its count.
    if (isCollection(checked, node)) {
      return countOf(collection(node));
    }

    switch (node.kind) {
      case "number":
      case "boolean":
        return String(node.value);
      case "group":
        return sub(node.inner);
      case "reference": {
        switch (targetOf(references, node)) {
          case "parameter":
            return `parameters.${node.name}`;
          case "metric":
            return inlineMetric(node.name);
          case "place":
          case "unknown":
          case undefined:
            break;
        }
        throw new Error(`"${node.name}" is no number`);
      }
      case "path": {
        const token = rows.at(-1);
        if (token === undefined) {
          throw new Error("An attribute is read from the token of a loop");
        }
        return `${token}.${node.attribute}`;
      }
      case "access": {
        if (node.attribute === "count") {
          return countOf(collection(node.target));
        }
        throw new Error(`.${node.attribute} is no number`);
      }
      // Parenthesized, or `- -a` would be written `--a`, and `(-2) ^ 2` a syntax error.
      case "unary":
        return node.operator === "-"
          ? `(-${sub(node.operand)})`
          : `!${sub(node.operand)}`;
      case "binary":
        return `(${sub(node.left)} ${operators[node.operator]} ${sub(node.right)})`;
      case "call": {
        const { callee } = node;
        const [first, second, third] = node.args;
        const otherwise = (part: ExpressionNode | undefined) =>
          part ? sub(part) : "0";

        if (callee === "RATIO") {
          return `(${sub(second!)} === 0 ? ${otherwise(third)} : ${sub(first!)} / ${sub(second!)})`;
        }

        // The form on a list of tokens: one loop over the tokens of its place.
        if (first && second && isOverTokens(checked, node)) {
          const tokens = collection(first);
          const value = perToken(second, rows, write);
          switch (callee) {
            case "SUM":
              return sumOf(tokens, value);
            case "AVERAGE":
              return unlessEmpty(
                tokens,
                otherwise(third),
                `${sumOf(tokens, value)} / ${countOf(tokens)}`,
              );
            case "MIN":
            case "MAX":
              return unlessEmpty(
                tokens,
                otherwise(third),
                loop(
                  tokens,
                  callee === "MIN" ? "Infinity" : "-Infinity",
                  (token, running) =>
                    `Math.${functionNamed(callee)?.math}(${running}, ${value(token)})`,
                ),
              );
            default:
              throw new Error(`${callee} does not come to one number`);
          }
        }

        const args = node.args.map(sub);
        switch (callee) {
          case "SUM":
            return `(${args.join(" + ")})`;
          case "AVERAGE":
            return `((${args.join(" + ")}) / ${args.length})`;
          case "IF":
            return `(${args[0]} ? ${args[1]} : ${args[2]})`;
          default: {
            const math = functionNamed(callee)?.math;
            if (!math) {
              throw new Error(`${callee} does not come to one number`);
            }
            return `Math.${math}(${args.join(", ")})`;
          }
        }
      }
      case "missing":
        throw new Error("An expression with a missing operand has no body");
    }
  };

  return write(tree, []);
};
