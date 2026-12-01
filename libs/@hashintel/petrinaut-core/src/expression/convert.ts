import { accumulatorWord, functionNamed } from "./functions";

import type { ExpressionDialect, ExpressionNode } from "./syntax";

/**
 * The token of one function computing per token around a part: the name a
 * function gives it, or null where it is read as `.name`, and the name the
 * result so far has.
 */
type Row = { token: string | null; accumulator: string | null };

/** A node made by the conversion stands nowhere in a text. */
const nowhere = { from: 0, to: 0 };

/** Said by a part one style cannot write: the conversion gives null. */
class NotWritable extends Error {}

/**
 * The same expression as the other style writes it, as a tree to format.
 * `overTokens` is where the name of each call on a list starts, as the check
 * found them. On the way to a formula a function that names its token is
 * written with `.name` and `acc`. Null where the style has no way to write
 * it: a formula reads the token of the function it is in and no other, so a
 * function that reads the token of one around it has no formula.
 */
export const convertExpression = (
  tree: ExpressionNode,
  overTokens: readonly number[],
  to: ExpressionDialect,
): ExpressionNode | null => {
  const convert = (
    node: ExpressionNode,
    rows: readonly Row[],
  ): ExpressionNode => {
    const sub = (part: ExpressionNode) => convert(part, rows);
    switch (node.kind) {
      case "number":
      case "boolean":
      case "missing":
        return node;
      case "group":
        return { ...node, inner: sub(node.inner) };
      case "unary":
        return { ...node, operand: sub(node.operand) };
      case "binary":
        return { ...node, left: sub(node.left), right: sub(node.right) };
      case "let":
        return { ...node, value: sub(node.value), body: sub(node.body) };
      case "lambda":
        throw new NotWritable();
      case "reference": {
        // The result so far is `acc` in a formula, whatever a function named it.
        const row = rows.toReversed().find((entry) => entry.accumulator);
        if (to === "formula" && row?.accumulator === node.name) {
          return { ...node, name: accumulatorWord };
        }
        if (
          to === "formula" &&
          rows.some(
            (entry) =>
              entry.accumulator === node.name || entry.token === node.name,
          )
        ) {
          throw new NotWritable();
        }
        return node;
      }
      case "path":
        return node;
      case "access": {
        const { target } = node;
        if (
          to === "formula" &&
          target.kind === "reference" &&
          rows.some((entry) => entry.token === target.name)
        ) {
          // A formula reads the token of the function it is in, and no other.
          if (rows.at(-1)?.token !== target.name) {
            throw new NotWritable();
          }
          return {
            kind: "path",
            attribute: node.attribute,
            attributeSpan: nowhere,
            ...nowhere,
          };
        }
        return { ...node, target: sub(target) };
      }
      case "call": {
        const { method: _method, ...call } = node;
        const perToken = functionNamed(node.callee)?.overTokens?.required[0];
        if (!overTokens.includes(node.calleeSpan.from) || !perToken) {
          return { ...call, args: node.args.map(sub) };
        }
        const [list, argument, ...others] = node.args;
        const lambda = argument?.kind === "lambda" ? argument : null;
        const row: Row = lambda
          ? {
              token: lambda.params.at(-1)?.name ?? null,
              accumulator: perToken.accumulator
                ? (lambda.params[0]?.name ?? null)
                : null,
            }
          : {
              token: null,
              accumulator: perToken.accumulator ? accumulatorWord : null,
            };
        // A formula has no functions: what one computes is written in its place.
        const written: ExpressionNode | undefined =
          lambda && to === "fluent"
            ? { ...lambda, body: convert(lambda.body, [...rows, row]) }
            : argument
              ? convert(lambda ? lambda.body : argument, [...rows, row])
              : undefined;
        return {
          ...call,
          args: [
            ...(list ? [sub(list)] : []),
            ...(written ? [written] : []),
            ...others.map(sub),
          ],
          ...(to === "fluent" ? { method: { dot: 0 } } : {}),
        };
      }
    }
  };

  try {
    return convert(tree, []);
  } catch (error) {
    if (error instanceof NotWritable) {
      return null;
    }
    throw error;
  }
};
