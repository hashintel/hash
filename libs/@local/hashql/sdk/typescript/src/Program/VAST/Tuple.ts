import { Pipeable } from "effect";

import type * as JExpr from "../../JExpr/index.js";
import type { Node } from "./Node.js";

/** A tuple, as its member nodes. */
export class Tuple
  extends Pipeable.Class
  implements
    Node.Of<
      "Tuple",
      JExpr.Tuple.Tuple<JExpr.Value.Value, never>,
      readonly Node.Any[]
    >
{
  readonly _tag = "Tuple" as const;
  readonly children: readonly Node.Any[];

  constructor(members: readonly Node.Any[]) {
    super();

    this.children = members;
  }

  // oxlint-disable-next-line eslint/class-methods-use-this -- `Node.Of` requires the method, and a tuple needs only its members' syntax
  toValue(
    members: readonly JExpr.Value.Value[],
  ): JExpr.Tuple.Tuple<JExpr.Value.Value, never> {
    return { "#tuple": members };
  }
}
