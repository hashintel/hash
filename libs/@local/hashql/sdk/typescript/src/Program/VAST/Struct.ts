import { Array, Pipeable, Record } from "effect";

import * as JExpr from "../../JExpr/index.js";

import type { Node } from "./Node.js";

/** A struct, as its field names and their value nodes. */
export class Struct
  extends Pipeable.Class
  implements
    Node.Of<
      "Struct",
      JExpr.Struct.Struct<JExpr.Value.Value, never>,
      readonly Node.Any[]
    >
{
  readonly _tag = "Struct" as const;
  /** The field names, in the order of `children`. */
  readonly names: readonly JExpr.Ident.Ident[];
  readonly children: readonly Node.Any[];

  constructor(
    fields: readonly (readonly [name: JExpr.Ident.Ident, value: Node.Any])[],
  ) {
    super();

    const [names, children] = Array.unzip(fields);

    this.names = names;
    this.children = children;
  }

  toValue(
    values: readonly JExpr.Value.Value[],
  ): JExpr.Struct.Struct<JExpr.Value.Value, never> {
    return {
      "#struct": Record.fromEntries(
        Array.zip(Array.map(this.names, JExpr.Ident.compile), values),
      ),
    };
  }
}
