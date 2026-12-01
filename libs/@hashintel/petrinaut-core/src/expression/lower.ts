import { targetOf, type CheckedTree } from "./check";
import {
  functionNamed,
  tokenRow,
  type PercentileMethod,
  type TokenRow,
} from "./functions";

import type { BinaryOperator, ExpressionNode, LetNode } from "./syntax";

/** The token of one loop as the loop names it, and the result so far as the loop calls it. */
type Row = TokenRow<string, string>;

/**
 * What a value named around a tree is written as: a text to put in its
 * place, or its expression, lowered again wherever the name is read.
 */
type NamedValue =
  | { text: string }
  | { node: ExpressionNode; named: Scope; rows: readonly Row[] };

/** The values named around a part, by their names. */
export type Scope = ReadonlyMap<string, NamedValue>;

/** The scope inside `let`: its name stands for its value, read where the `let` is. */
export const bind = (
  node: LetNode,
  named: Scope,
  rows: readonly Row[],
): Scope => new Map([...named, [node.name, { node: node.value, named, rows }]]);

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

const operators: Record<Exclude<BinaryOperator, "=>">, string> = {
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

/** How each way of choosing a percentile rounds the rank it falls on. */
const rankRounding = { lower: "floor", higher: "ceil", nearest: "round" };

/** Whether a part of a checked tree is a list of tokens. */
const isCollection = (checked: CheckedTree, node: ExpressionNode): boolean =>
  checked.types.get(node)?.type === "tokens";

/**
 * Writes a checked tree that reads one instant as a TypeScript expression of
 * the metric surface. A parameter's name reads its value, a metric's name is
 * replaced by the expression `inlineMetric` gives for it, and each function
 * on a list of tokens becomes one loop over the tokens of its place. The
 * tree must hold no `missing` node, no unknown name and no function that
 * reads a whole run, and must come to one number or one condition.
 */
export const lowerToTypeScript = (
  tree: ExpressionNode,
  checked: CheckedTree,
  inlineMetric: (name: string) => string,
  /** What each value named around the tree is written as. */
  namedAround: Scope = new Map(),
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

  type Write = (
    node: ExpressionNode,
    named: Scope,
    rows: readonly Row[],
  ) => string;

  /**
   * The argument a function computes per token, as what it is written as for
   * one token of a loop: a formula reads the token as `.name`, and a
   * function of the fluent style by the name it gives it.
   */
  const perToken =
    (
      argument: ExpressionNode,
      named: Scope,
      rows: readonly Row[],
      write: Write,
    ) =>
    (token: string, running?: string): string => {
      const { body, row } = tokenRow(argument, token, running);
      return write(body, named, [...rows, row]);
    };

  /** A list of tokens, as the place it comes from and the conditions it kept them by. */
  const collect = (
    node: ExpressionNode,
    named: Scope,
    rows: readonly Row[],
    write: Write,
  ): Collection => {
    switch (node.kind) {
      case "group":
        return collect(node.inner, named, rows, write);
      case "let":
        return collect(node.body, bind(node, named, rows), rows, write);
      case "reference": {
        const value = named.get(node.name);
        if (
          targetOf(references, node) === "local" &&
          value &&
          "node" in value
        ) {
          return collect(value.node, value.named, value.rows, write);
        }
        const place = `state.places[${JSON.stringify(node.name)}]`;
        return { source: `${place}.tokens`, size: `${place}.count`, where: [] };
      }
      case "call": {
        const [tokens, condition] = node.args;
        if (node.callee === "FILTER") {
          const collection = collect(tokens!, named, rows, write);
          return {
            ...collection,
            where: [
              ...collection.where,
              perToken(condition!, named, rows, write),
            ],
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
      case "lambda":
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

  /**
   * The value at one rank of a collection once sorted, the first being 0.
   * It is the value that fewer than `rank + 1` values are below and more
   * than `rank` are at most equal to, found by counting: the surface has
   * no sort.
   */
  const atRank = (
    collection: Collection,
    value: (token: string) => string,
    rank: string,
  ): string =>
    loop(collection, "0", (token, running) => {
      const ranked = (comparison: "<" | "<="): string =>
        loop(
          collection,
          "0",
          (other, count) =>
            `(${value(other)} ${comparison} ${value(token)} ? ${count} + 1 : ${count})`,
        );
      return `(${ranked("<")} <= ${rank} && ${rank} < ${ranked("<=")} ? ${value(token)} : ${running})`;
    });

  /** `share` is from 0 to 1. */
  const percentileOf = (
    collection: Collection,
    value: (token: string) => string,
    share: string,
    method: PercentileMethod,
    otherwise: string,
  ): string => {
    const rank = `(${share} * (${countOf(collection)} - 1))`;
    if (method !== "linear") {
      const rounding = rankRounding[method];
      return unlessEmpty(
        collection,
        otherwise,
        atRank(collection, value, `Math.${rounding}(${rank})`),
      );
    }
    const lower = atRank(collection, value, `Math.floor(${rank})`);
    const higher = atRank(collection, value, `Math.ceil(${rank})`);
    return unlessEmpty(
      collection,
      otherwise,
      `(${lower} + (${higher} - ${lower}) * (${rank} - Math.floor(${rank})))`,
    );
  };

  const write: Write = (node, named, rows) => {
    const sub = (part: ExpressionNode) => write(part, named, rows);
    const collection = (part: ExpressionNode) =>
      collect(part, named, rows, write);

    switch (node.kind) {
      case "number":
      case "boolean":
        return String(node.value);
      case "group":
        return sub(node.inner);
      // A named value is written out wherever its name is read.
      case "let":
        return write(node.body, bind(node, named, rows), rows);
      case "reference": {
        switch (targetOf(references, node)) {
          case "local": {
            const value = named.get(node.name);
            if (!value) {
              return "Number.NaN";
            }
            return "text" in value
              ? value.text
              : `(${write(value.node, value.named, value.rows)})`;
          }
          case "accumulator": {
            const row = rows.findLast(
              (entry) => entry.accumulator?.name === node.name,
            );
            if (row?.accumulator) {
              return row.accumulator.value;
            }
            break;
          }
          case "parameter":
            return `parameters.${node.name}`;
          case "metric":
            return inlineMetric(node.name);
          case "place":
          case "token":
          case "unknown":
          case undefined:
            break;
        }
        throw new Error(`"${node.name}" is no number`);
      }
      case "path": {
        const row = rows.at(-1);
        if (!row) {
          throw new Error("An attribute is read from the token of a loop");
        }
        return `${row.token}.${node.attribute}`;
      }
      case "access": {
        const { target } = node;
        if (
          target.kind === "reference" &&
          targetOf(references, target) === "token"
        ) {
          const row = rows.findLast((entry) => entry.name === target.name);
          if (row) {
            return `${row.token}.${node.attribute}`;
          }
        }
        if (node.attribute === "count") {
          return countOf(collection(target));
        }
        throw new Error(`.${node.attribute} is no number`);
      }
      // Parenthesized, or `- -a` would be written `--a`, and `(-2) ^ 2` a syntax error.
      case "unary":
        return node.operator === "-"
          ? `(-${sub(node.operand)})`
          : `!${sub(node.operand)}`;
      case "binary":
        return node.operator === "=>"
          ? `(!${sub(node.left)} || ${sub(node.right)})`
          : `(${sub(node.left)} ${operators[node.operator]} ${sub(node.right)})`;
      case "call": {
        const { callee } = node;
        const [first, second, third, fourth, fifth] = node.args;
        const otherwise = (part: ExpressionNode | undefined) =>
          part ? sub(part) : "0";

        if (callee === "RATIO") {
          return `(${sub(second!)} === 0 ? ${otherwise(third)} : ${sub(first!)} / ${sub(second!)})`;
        }

        // The form on a list of tokens: one loop over the tokens of its place.
        if (first && second && isCollection(checked, first)) {
          const tokens = collection(first);
          const value = perToken(second, named, rows, write);
          switch (callee) {
            case "REDUCE":
              return loop(
                tokens,
                sub(third!),
                perToken(second, named, rows, write),
              );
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
            case "MEDIAN":
              return percentileOf(
                tokens,
                value,
                "0.5",
                "linear",
                otherwise(third),
              );
            case "PERCENTILE":
              return percentileOf(
                tokens,
                value,
                // A share written as a number is from 0 to 1: the check has passed.
                third!.kind === "number"
                  ? sub(third!)
                  : `Math.min(Math.max(${sub(third!)}, 0), 1)`,
                fourth?.kind === "reference"
                  ? (fourth.name.toLowerCase() as PercentileMethod)
                  : "linear",
                otherwise(fifth),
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
          case "AND":
            return `(${args.join(" && ")})`;
          case "OR":
            return `(${args.join(" || ")})`;
          default: {
            const math = functionNamed(callee)?.math;
            if (!math) {
              throw new Error(`${callee} does not come to one number`);
            }
            return `Math.${math}(${args.join(", ")})`;
          }
        }
      }
      case "lambda":
        throw new Error("A function of a token is no number");
      case "missing":
        throw new Error("An expression with a missing operand has no body");
    }
  };

  return write(tree, namedAround, []);
};

/** Names a constant of a metric body cannot take: they mean something there already. */
const takenNames = new Set([
  "state",
  "parameters",
  "Math",
  "Number",
  ..."break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await undefined NaN Infinity".split(
    " ",
  ),
]);

/**
 * The body of the metric function a checked tree stands for. The `let`s the
 * expression opens with become constants of the body, so a named number is
 * computed once. Named tokens and lists of numbers are no constants: they
 * are written into the loop of the function that ends them. Where a name
 * cannot be a constant, or is given twice, every named value is written out
 * where it is read.
 */
export const lowerMetricBody = (
  tree: ExpressionNode,
  checked: CheckedTree,
  inlineMetric: (name: string) => string,
  /** The tree as `lowerToTypeScript` writes it. */
  expression: string,
): string => {
  const bindings: LetNode[] = [];
  let result = tree;
  while (result.kind === "let") {
    bindings.push(result);
    result = result.body;
  }
  const names = bindings.map((binding) => binding.name);
  if (
    bindings.length === 0 ||
    new Set(names).size !== names.length ||
    names.some((name) => takenNames.has(name))
  ) {
    return `return ${expression};`;
  }
  const named = new Map<string, NamedValue>();
  const lines: string[] = [];
  for (const binding of bindings) {
    if (isCollection(checked, binding.value)) {
      named.set(binding.name, {
        node: binding.value,
        named: new Map(named),
        rows: [],
      });
    } else {
      lines.push(
        `const ${binding.name} = ${lowerToTypeScript(binding.value, checked, inlineMetric, named)};`,
      );
      named.set(binding.name, { text: binding.name });
    }
  }
  return [
    ...lines,
    `return ${lowerToTypeScript(result, checked, inlineMetric, named)};`,
  ].join("\n");
};
