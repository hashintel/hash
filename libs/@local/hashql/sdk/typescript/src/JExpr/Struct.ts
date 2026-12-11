/**
 * Struct constructors, written `{ "#struct": { name: value } }`.
 *
 * {@link @local/hashql#JExpr.struct | `JExpr.struct`} assembles one without checking it. {@link make} takes a {@link @local/hashql#JExpr.Grammar | `JExpr.Grammar`} and returns a checker for it. {@link makeEffect} fails with the {@link SchemaIssue.Issue} instead of throwing. {@link makeOption} returns `None` instead.
 *
 * @since 0.1.0
 * @module
 */

import * as Overflow from "../internal/overflow.js";
import * as Defs from "./schema.js";

import type { Schema as $Schema, Effect, Option, SchemaIssue } from "effect";

/**
 * Schema constructor for {@link Struct} values in a {@link @local/hashql#JExpr.Grammar | `JExpr.Grammar`}.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const Schema: typeof Defs.Struct = Defs.Struct;

/**
 * A data constructor with identifier-named fields.
 *
 * Each field contains a `T`, an expression by default, and `#type` holds an `A`, annotation text by default. The schema checks the field names as well as their values.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Struct<
  T = Defs.ExpressionType,
  A = Defs.IdentifierType,
> extends Defs.StructType<T, A> {}

export declare namespace Struct {
  /** The schema-encoded representation of {@link Struct}, with each field encoded as `E` and `#type` as `A`. */
  export interface Encoded<
    E = Defs.ExpressionEncoded,
    A = Defs.IdentifierEncoded,
  > extends Defs.StructEncoded<E, A> {}
}

/** The schema {@link Schema} builds for grammar `G`. */
type StructSchema<G extends Defs.Grammar> = ReturnType<typeof Schema<G>>;

/**
 * Returns a checker for structs in `grammar`.
 *
 * Field names must be identifiers, such as `name` or <code>\`+\`</code>. The checker returns a new struct. Unknown keys outside the struct constructor fail unless `options.parseOptions` sets `onExcessProperty`. `options.disableChecks` skips the field-name check and the checks inside nested values. Use {@link makeOption} to test validity or {@link makeEffect} to retain the validation issue.
 *
 * @throws `Error` If validation fails. The error's `cause` is a {@link SchemaIssue.Issue}.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const make = <G extends Defs.Grammar>(
  grammar: G,
): ((
  input: StructSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => StructSchema<G>["Type"]) => Overflow.make(Schema(grammar));

/**
 * Returns a checker like {@link make}, failing the synchronous effect with the issue instead of throwing.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const makeEffect = <G extends Defs.Grammar>(
  grammar: G,
): ((
  input: StructSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => Effect.Effect<StructSchema<G>["Type"], SchemaIssue.Issue>) =>
  Overflow.makeEffect(Schema(grammar));

/**
 * Returns a checker like {@link make}, returning `None` instead of throwing for a schema failure.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const makeOption = <G extends Defs.Grammar>(
  grammar: G,
): ((
  input: StructSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => Option.Option<StructSchema<G>["Type"]>) =>
  Overflow.makeOption(Schema(grammar));
