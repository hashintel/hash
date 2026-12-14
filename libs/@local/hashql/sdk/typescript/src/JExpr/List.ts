/**
 * List constructors, written `{ "#list": [a, b] }`.
 *
 * {@link @local/hashql#JExpr.list | `JExpr.list`} assembles one without checking it. {@link make} takes a {@link @local/hashql#JExpr.Grammar | `JExpr.Grammar`} and returns a checker for it. {@link makeEffect} fails with the {@link SchemaIssue.Issue} instead of throwing. {@link makeOption} returns `None` instead.
 *
 * @since 0.1.0
 * @module
 */

import * as Overflow from "../internal/overflow.js";
import * as Defs from "./schema.js";

import type { Schema as $Schema, Effect, Option, SchemaIssue } from "effect";

/**
 * Schema constructor for {@link List} values in a {@link @local/hashql#JExpr.Grammar | `JExpr.Grammar`}.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const Schema: typeof Defs.List = Defs.List;

/**
 * A list constructor whose elements are `T`, an expression by default.
 *
 * `#type` holds an `A`, annotation text by default. The schema checks each element. HashQL determines their common element type.
 *
 * @category Models
 * @since 0.1.0
 */
export interface List<
  T = Defs.ExpressionType,
  A = Defs.IdentifierType,
> extends Defs.ListType<T, A> {}

export declare namespace List {
  /** The schema-encoded representation of {@link List}, with each element encoded as `E` and `#type` as `A`. */
  export interface Encoded<
    E = Defs.ExpressionEncoded,
    A = Defs.IdentifierEncoded,
  > extends Defs.ListEncoded<E, A> {}
}

/** The schema {@link Schema} builds for grammar `G`. */
type ListSchema<G extends Defs.Grammar> = ReturnType<typeof Schema<G>>;

/**
 * Returns a checker for lists in `grammar`.
 *
 * The checker returns a new list. Unknown keys fail unless `options.parseOptions` sets `onExcessProperty`. `options.disableChecks` skips the checks inside nested values but keeps the structural requirements. Use {@link makeOption} to test validity or {@link makeEffect} to retain the validation issue.
 *
 * @throws `Error` If validation fails. The error's `cause` is a {@link SchemaIssue.Issue}.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const make = <G extends Defs.Grammar>(
  grammar: G,
): ((
  input: ListSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => ListSchema<G>["Type"]) => Overflow.make(Schema(grammar));

/**
 * Returns a checker like {@link make}, failing the synchronous effect with the issue instead of throwing.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const makeEffect = <G extends Defs.Grammar>(
  grammar: G,
): ((
  input: ListSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => Effect.Effect<ListSchema<G>["Type"], SchemaIssue.Issue>) =>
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
  input: ListSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => Option.Option<ListSchema<G>["Type"]>) =>
  Overflow.makeOption(Schema(grammar));
