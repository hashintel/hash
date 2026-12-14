import { Pipeable } from "effect";

import type * as JExpr from "../../JExpr/index.js";
import type { Node } from "./Node.js";

/** A list, as its member nodes. */
export class List
  extends Pipeable.Class
  implements
    Node.Of<
      "List",
      JExpr.List.List<JExpr.Value.Value, never>,
      readonly Node.Any[]
    >
{
  readonly _tag = "List" as const;
  readonly children: readonly Node.Any[];

  constructor(members: readonly Node.Any[]) {
    super();

    this.children = members;
  }

  // oxlint-disable-next-line eslint/class-methods-use-this -- `Node.Of` requires the method, and a list needs only its members' syntax
  toValue(
    members: readonly JExpr.Value.Value[],
  ): JExpr.List.List<JExpr.Value.Value, never> {
    return { "#list": members };
  }
}
