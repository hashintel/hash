import { fold } from "../../internal/fold.js";

import type * as JExpr from "../../JExpr/index.js";
import type { Pipeable } from "effect";

/**
 * A builder node that compiles to J-Expr value syntax via {@link compile}.
 *
 * Implement {@link Node.Of} to tie `toValue`'s argument tuple to `children`.
 */
export interface Node<Name extends string, Value extends JExpr.Value.Value>
  extends Pipeable.Pipeable {
  readonly _tag: Name;
  readonly children: readonly Node.Any[];
  readonly toValue: (children: never) => Value;
}

export declare namespace Node {
  export type Value<N> =
    N extends Node<infer _Name, infer Value> ? Value : never;
  type ValueOf<N> = Value<N>;

  export interface Any extends Node<string, JExpr.Value.Value> {}

  /** A node whose `toValue` takes one syntax per child, in the order of `children`. */
  export interface Of<
    Name extends string,
    Value extends JExpr.Value.Value,
    Children extends readonly Any[],
  > extends Node<Name, Value> {
    readonly children: Children;
    readonly toValue: (children: {
      readonly [K in keyof Children]: ValueOf<Children[K]>;
    }) => Value;
  }
}

/** Compiles a value node to J-Expr value syntax using an explicit stack. */
export const compile = (node: Node.Any): JExpr.Value.Value =>
  fold(node, {
    children: (node) => node.children,
    combine: (node, syntax: readonly JExpr.Value.Value[]) =>
      // SAFETY: `fold` provides one compiled value per element of `children`, matching `Node.Of`'s `toValue` tuple.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `fold` collects child results into a plain array, so TypeScript cannot verify the tuple length
      node.toValue(syntax as never),
  });
