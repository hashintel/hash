import { Pipeable } from "effect";

import type * as JExpr from "../../JExpr/index.js";
import type { Node } from "./Node.js";

/** A primitive value. */
export class Literal
  extends Pipeable.Class
  implements Node.Of<"Literal", JExpr.Literal.Literal<never>, readonly []>
{
  readonly _tag = "Literal" as const;
  /** The `#literal` payload, with a number as its tagged source text. */
  readonly literal: JExpr.Literal.Literal<never>["#literal"];
  readonly children: readonly [] = [];

  constructor(literal: JExpr.Literal.Literal<never>["#literal"]) {
    super();

    this.literal = literal;
  }

  toValue(): JExpr.Literal.Literal<never> {
    return { "#literal": this.literal };
  }
}
