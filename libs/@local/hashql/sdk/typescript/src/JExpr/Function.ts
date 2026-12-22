import { Record } from "effect";
import { pipe } from "effect/Function";

import { isReadonlyArray } from "../internal/array.js";
import * as Type from "./Type/index.js";

import type * as Defs from "./schema.js";

/**
 * The `_` placeholder, which asks the HashQL compiler to infer a type in a {@link fn} signature.
 *
 * @category Closures
 * @since 0.1.0
 */
const inferred = "_" as const;

export { inferred as infer };

/**
 * An explicit type or {@link inferred | infer}, accepted by {@link fn} for parameter and return types.
 *
 * @category Closures
 * @since 0.1.0
 */
export type TypeArgument = Type.Type | typeof inferred;

const compileType = (type: TypeArgument): Defs.ExpressionType => {
  if (type === inferred) {
    return inferred;
  }

  return Type.toExpression(type);
};

/**
 * A closure's signature and body, accepted by {@link fn}.
 *
 * @category Closures
 * @since 0.1.0
 */
export interface FnOptions {
  /**
   * Type parameter names, or a record mapping each name to its bound.
   *
   * An array becomes a `#tuple` of unbounded names. In a record, use {@link inferred | infer} for an unbounded parameter. Defaults to no generic parameters.
   */
  readonly generics?:
    | readonly string[]
    | Record.ReadonlyRecord<string, TypeArgument>;
  /** Parameter names and types, in argument order. Names must be identifiers. Use {@link inferred | infer} for an inferred type. */
  readonly params: Record.ReadonlyRecord<string, TypeArgument>;
  /** The return type. Defaults to {@link inferred | infer}. */
  readonly returns?: TypeArgument;
  /** The expression that computes the closure's result. */
  readonly body: Defs.ExpressionType;
}

const compileTypes = (
  types: Record.ReadonlyRecord<string, TypeArgument>,
): Defs.StructType<Defs.ExpressionType, Defs.IdentifierType> => ({
  "#struct": pipe(types, Record.map(compileType)),
});

const compileGenerics = (
  generics: FnOptions["generics"],
):
  | Defs.TupleType<Defs.ExpressionType, Defs.IdentifierType>
  | Defs.StructType<Defs.ExpressionType, Defs.IdentifierType> => {
  if (generics === undefined) {
    return { "#tuple": [] };
  }

  if (isReadonlyArray(generics)) {
    return { "#tuple": generics };
  }

  return compileTypes(generics);
};

/**
 * Defines a closure with named parameters.
 *
 * The result is the call `["::kernel::special_form::fn", generics, params, returns, body]`. Parameter names are in scope in the body, and their record order determines the argument order. The return type defaults to {@link inferred | infer}. Types use constructor syntax, as in {@link JExpr.as}. The builder checks neither the body nor its use of the parameters. Call the closure with {@link JExpr.call} or bind it with {@link JExpr.let}.
 *
 * @example <caption>Define a predicate with an inferred parameter type.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { JExpr } from "@local/hashql";
 *
 * const isDraft = JExpr.fn({
 *   params: { entity: JExpr.infer },
 *   body: JExpr.call("==", "entity.draft_id", JExpr.literal(null)),
 * });
 * assert.equal(
 *   JExpr.compile(isDraft),
 *   '["::kernel::special_form::fn",{"#tuple":[]},{"#struct":{"entity":"_"}},"_",["==","entity.draft_id",{"#literal":null}]]',
 * );
 * ```
 *
 * @category Closures
 * @since 0.1.0
 */
export const fn = (options: FnOptions): Defs.CallType => [
  "::kernel::special_form::fn",
  compileGenerics(options.generics),
  compileTypes(options.params),
  compileType(options.returns ?? inferred),
  options.body,
];
