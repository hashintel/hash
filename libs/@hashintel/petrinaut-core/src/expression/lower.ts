import { isOverTokens, targetOf, type CheckedTree } from "./check";
import { functionNamed } from "./functions";

import type { BinaryOperator, ExpressionNode } from "./syntax";

/**
 * A list of tokens on the way to one number. The metric surface loops over
 * the tokens of a place and nothing else, so a filter is kept apart from the
 * place and written into each loop over the list.
 */
type Collection = {
  /** The tokens of the place, as TypeScript. */
  source: string;
  /** How many tokens the place holds, as TypeScript. */
  size: string;
  /** The conditions a token passes, written for the token of a loop. */
  where: readonly string[];
  /** What the conditions bind in a loop, before they are read. */
  bindings: readonly string[];
};

/**
 * A function being written, the body or the callback of a loop: what it
 * binds before it returns, and how many times a part written in it read its
 * token.
 */
type Scope = { bindings: string[]; tokenReads: number };

/** Writes one part of a tree as a TypeScript expression. */
type Write = (part: ExpressionNode) => string;

/**
 * The token of a loop and its running result. No name of an expression
 * holds a `$`, and no loop is written inside another.
 */
const token = "$token";
const running = "$acc";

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
 * Writes parts of a checked tree as the body of a function of the metric
 * surface. `compose` is given what writes one part as a TypeScript
 * expression, and answers the expression the body returns. A parameter's
 * name reads its value, and a metric's name the value the surface holds for
 * it. Each function on a list of tokens is a loop over the tokens of its
 * place, and a list where a number is needed is how many tokens it holds.
 * What is read twice is computed once under a name, and so is a loop written
 * inside another. A part must hold no `missing` node, no unknown name and no
 * function that reads a whole run.
 */
export const lowerToTypeScript = (
  checked: CheckedTree,
  compose: (write: Write) => string,
): string => {
  const { references } = checked;
  /** The body, then the callback of the loop being written. */
  const scopes: Scope[] = [{ bindings: [], tokenReads: 0 }];
  let values = 0;

  /** Gives a value a name in a function being written, and answers the name. */
  const named = (scope: Scope, value: string): string => {
    values += 1;
    scope.bindings.push(`const $value${values} = ${value};`);
    return `$value${values}`;
  };

  /** What `part` writes in the callback of a loop, and what the callback binds, `bindings` first. */
  const inLoop = (part: () => string, bindings: readonly string[] = []) => {
    scopes.push({ bindings: [...bindings], tokenReads: 0 });
    const written = part();
    return { written, bindings: scopes.pop()!.bindings };
  };

  /** A list of tokens, as the place it comes from and the conditions it kept them by. */
  const collect = (node: ExpressionNode, write: Write): Collection => {
    switch (node.kind) {
      case "group":
        return collect(node.inner, write);
      case "reference": {
        const place = `state.places[${JSON.stringify(node.name)}]`;
        return {
          source: `${place}.tokens`,
          size: `${place}.count`,
          where: [],
          bindings: [],
        };
      }
      case "call": {
        const [tokens, condition] = node.args;
        if (node.callee === "FILTER") {
          const collection = collect(tokens!, write);
          const { written, bindings } = inLoop(
            () => write(condition!),
            collection.bindings,
          );
          return {
            ...collection,
            where: [...collection.where, written],
            bindings,
          };
        }
        break;
      }
      case "number":
      case "boolean":
      case "text":
      case "unary":
      case "binary":
      case "access":
      case "path":
      case "missing":
        break;
    }
    throw new Error("Only a list of tokens is collected");
  };

  /**
   * One loop over a collection, where `step` writes the running result after
   * one more token. A loop reads no token but its own, so one written inside
   * another is computed once, at the top of the body. So is one read `twice`.
   */
  const loop = (
    collection: Collection,
    start: string,
    step: () => string,
    twice = false,
  ): string => {
    const { written, bindings } = inLoop(step, collection.bindings);
    const condition = collection.where.join(" && ");
    const result =
      condition === "" ? written : `(${condition} ? ${written} : ${running})`;
    const reduce = `${collection.source}.reduce((${running}, ${token}) => ${
      bindings.length === 0
        ? result
        : `{ ${bindings.join(" ")} return ${result}; }`
    }, ${start})`;
    return twice || scopes.length > 1 ? named(scopes[0]!, reduce) : reduce;
  };

  /** A collection's count as TypeScript: its place's count, or a loop where conditions keep only some. */
  const writeCount = (collection: Collection, twice = false): string =>
    collection.where.length === 0
      ? collection.size
      : loop(collection, "0", () => `${running} + 1`, twice);

  /** What `value` writes for each token of a collection, added up, as TypeScript. */
  const sumOf = (collection: Collection, value: () => string): string =>
    loop(collection, "0", () => `${running} + ${value()}`);

  /** A result that has no meaning for an empty collection, with the value to give then. */
  const unlessEmpty = (
    collection: Collection,
    otherwise: string,
    result: string,
  ): string => `(${writeCount(collection)} === 0 ? ${otherwise} : ${result})`;

  /**
   * Writes a part that is read twice under a name, in the function whose
   * token it reads: the loop being written, or the body where it reads none.
   */
  const bind = (part: ExpressionNode, write: Write): string => {
    const scope = scopes.at(-1)!;
    const before = scope.tokenReads;
    const value = write(part);
    return named(scope.tokenReads > before ? scope : scopes[0]!, value);
  };

  /** One part of the tree as TypeScript: one number, one condition or one text. */
  const write: Write = (node) => {
    // What is written is one number or one condition: a list is its count.
    if (isCollection(checked, node)) {
      return writeCount(collect(node, write));
    }

    switch (node.kind) {
      case "number":
      case "boolean":
        return String(node.value);
      case "text":
        return JSON.stringify(node.value);
      case "group":
        return write(node.inner);
      case "reference": {
        switch (targetOf(references, node)) {
          case "parameter":
            return `parameters.${node.name}`;
          case "metric":
            return `metrics[${JSON.stringify(node.name)}]`;
          case "place":
          case "unknown":
          case undefined:
            break;
        }
        throw new Error(`"${node.name}" is no number`);
      }
      case "path": {
        if (scopes.length === 1) {
          throw new Error("An attribute is read from the token of a loop");
        }
        scopes.at(-1)!.tokenReads += 1;
        return `${token}.${node.attribute}`;
      }
      case "access": {
        if (node.attribute === "count") {
          return writeCount(collect(node.target, write));
        }
        throw new Error(`.${node.attribute} is no number`);
      }
      // Parenthesized, or `- -a` would be written `--a`, and `(-2) ^ 2` a syntax error.
      case "unary":
        return node.operator === "-"
          ? `(-${write(node.operand)})`
          : `!${write(node.operand)}`;
      case "binary":
        return `(${write(node.left)} ${operators[node.operator]} ${write(node.right)})`;
      case "call": {
        const { callee } = node;
        const [first, second, third] = node.args;
        const otherwise = (part: ExpressionNode | undefined) =>
          part ? write(part) : "0";

        if (callee === "RATIO") {
          const whole = bind(second!, write);
          return `(${whole} === 0 ? ${otherwise(third)} : ${write(first!)} / ${whole})`;
        }

        // The form on a list of tokens: a loop over the tokens of its place.
        if (first && second && isOverTokens(checked, node)) {
          const tokens = collect(first, write);
          const value = () => write(second);
          switch (callee) {
            case "SUM":
              return sumOf(tokens, value);
            case "AVERAGE": {
              const count = writeCount(tokens, true);
              return `(${count} === 0 ? ${otherwise(third)} : ${sumOf(tokens, value)} / ${count})`;
            }
            case "MIN":
            case "MAX":
              return unlessEmpty(
                tokens,
                otherwise(third),
                loop(
                  tokens,
                  callee === "MIN" ? "Infinity" : "-Infinity",
                  () =>
                    `Math.${functionNamed(callee)?.math}(${running}, ${value()})`,
                ),
              );
            default:
              throw new Error(`${callee} does not come to one number`);
          }
        }

        const args = node.args.map(write);
        switch (callee) {
          // Each starts at 0, as the value computed outside a run does: the
          // sum of one zero below zero is then the zero above it in both.
          case "SUM":
            return `(0 + ${args.join(" + ")})`;
          case "AVERAGE":
            return `((0 + ${args.join(" + ")}) / ${args.length})`;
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

  const expression = compose(write);
  return [...scopes[0]!.bindings, `return ${expression};`].join(" ");
};
