/**
 * Values, the data constructors HashQL's value grammar accepts, such as a program's input values.
 *
 * A value is a `#literal`, `#struct`, `#tuple`, `#list` or `#dict` object whose items are values in turn, and none of them carries `#type`. {@link make} checks a value against {@link Schema}. {@link makeEffect} fails with the {@link SchemaIssue.Issue} instead of throwing. {@link makeOption} returns `None` instead.
 *
 * @since 0.1.0
 * @module
 */

import * as Overflow from "../internal/overflow.js";
import * as Defs from "./schema.js";

import type { Schema as $Schema, Effect, Option, SchemaIssue } from "effect";

/**
 * Schema for {@link Value} trees.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const Schema: typeof Defs.Value = Defs.Value;

/**
 * A data constructor whose items are values, without a type annotation.
 *
 * Every value is also an {@link @local/hashql#JExpr.Expression | `Expression`}, so {@link @local/hashql#JExpr.compile | `JExpr.compile`} writes it as J-Expr JSON text.
 *
 * @category Models
 * @since 0.1.0
 */
export type Value = Defs.ValueType;

export declare namespace Value {
  /** The schema-encoded representation of {@link Value}. */
  export type Encoded = Defs.ValueEncoded;
}

/** Input accepted by {@link make} before validation. */
type MakeIn = (typeof Schema)["~type.make.in"];

/**
 * Checks a value tree and returns the checked tree.
 *
 * Every item must be a data constructor object, so a string or a call array fails. `#type` fails at any depth. Struct field names must be identifiers. Numeric literal objects may omit `_tag`, which the result supplies. Unknown keys fail unless `options.parseOptions` sets `onExcessProperty`. `options.disableChecks` skips the identifier and numeric-spelling checks but still requires the tree's structure. Use {@link makeOption} to test validity or {@link makeEffect} to retain the validation issue.
 *
 * @throws `Error` If validation fails. The error's `cause` is a {@link SchemaIssue.Issue}.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const make: (input: MakeIn, options?: $Schema.MakeOptions) => Value =
  Overflow.make(Schema);

/**
 * Checks a value like {@link make}, failing the synchronous effect with the issue instead of throwing.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const makeEffect: (
  input: MakeIn,
  options?: $Schema.MakeOptions,
) => Effect.Effect<Value, SchemaIssue.Issue> = Overflow.makeEffect(Schema);

/**
 * Checks a value like {@link make}, returning `None` instead of throwing for a schema failure.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const makeOption: (
  input: MakeIn,
  options?: $Schema.MakeOptions,
) => Option.Option<Value> = Overflow.makeOption(Schema);
