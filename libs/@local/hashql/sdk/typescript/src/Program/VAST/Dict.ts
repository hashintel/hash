import { Array, Pipeable } from "effect";

import type * as JExpr from "../../JExpr/index.js";
import type { Node } from "./Node.js";

/** A dictionary, as its key and value nodes. */
export class Dict
  extends Pipeable.Class
  implements
    Node.Of<
      "Dict",
      JExpr.Dict.Dict<JExpr.Value.Value, never>,
      readonly Node.Any[]
    >
{
  readonly _tag = "Dict" as const;
  readonly entries: readonly (readonly [key: Node.Any, value: Node.Any])[];

  constructor(entries: readonly (readonly [key: Node.Any, value: Node.Any])[]) {
    super();

    this.entries = entries;
  }

  /** Every key, then every value, so `toValue` pairs them back up by position. */
  get children(): readonly Node.Any[] {
    return [
      ...Array.map(this.entries, ([key]) => key),
      ...Array.map(this.entries, ([, value]) => value),
    ];
  }

  toValue(
    children: readonly JExpr.Value.Value[],
  ): JExpr.Dict.Dict<JExpr.Value.Value, never> {
    const [keys, values] = Array.splitAt(children, this.entries.length);

    return { "#dict": Array.zip(keys, values) };
  }
}
