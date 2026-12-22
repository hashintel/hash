/**
 * Primitive literals, written `{ "#literal": value }`.
 *
 * {@link @local/hashql#JExpr.literal | `JExpr.literal`} assembles one without checking it. {@link make} takes a {@link @local/hashql#JExpr.Grammar | `JExpr.Grammar`} and returns a checker for it. {@link makeEffect} fails with the {@link SchemaIssue.Issue} instead of throwing. {@link makeOption} returns `None` instead.
 *
 * @since 0.1.0
 * @module
 */

import * as Overflow from "../internal/overflow.js";
import * as Defs from "./schema.js";

import type { Schema as $Schema, Effect, Option, SchemaIssue } from "effect";

/**
 * Schema constructor for {@link Literal} values in a {@link @local/hashql#JExpr.Grammar | `JExpr.Grammar`}.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const Schema: typeof Defs.Literal = Defs.Literal;

/**
 * A primitive value in a `#literal` constructor.
 *
 * A numeric value is a {@link JExpr.Integer} or {@link JExpr.Float} object that preserves its source text. Strings, booleans and `null` appear directly under `#literal`, and a string here is a string value rather than a name. `#type` holds an optional `A`, annotation text by default.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Literal<A = Defs.IdentifierType> extends Defs.LiteralType<A> {}

export declare namespace Literal {
  /** The schema-encoded representation of {@link Literal}, with `#type` encoded as `A`. */
  export interface Encoded<
    A = Defs.IdentifierEncoded,
  > extends Defs.LiteralEncoded<A> {}
}

/** The schema {@link Schema} builds for grammar `G`. */
type LiteralSchema<G extends Defs.Grammar> = ReturnType<typeof Schema<G>>;

/**
 * Returns a checker for literals in `grammar`.
 *
 * A string, boolean or `null` value passes as is. A numeric value must be a tagged integer or float object with valid spelling, and the input may omit its `_tag`. Unknown keys fail unless `options.parseOptions` sets `onExcessProperty`. `options.disableChecks` skips the numeric spelling check. Use {@link makeOption} to test validity or {@link makeEffect} to retain the validation issue.
 *
 * @throws `Error` If validation fails. The error's `cause` is a {@link SchemaIssue.Issue}.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const make = <G extends Defs.Grammar>(
  grammar: G,
): ((
  input: LiteralSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => LiteralSchema<G>["Type"]) => Overflow.make(Schema(grammar));

/**
 * Returns a checker like {@link make}, failing the synchronous effect with the issue instead of throwing.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const makeEffect = <G extends Defs.Grammar>(
  grammar: G,
): ((
  input: LiteralSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => Effect.Effect<LiteralSchema<G>["Type"], SchemaIssue.Issue>) =>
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
  input: LiteralSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => Option.Option<LiteralSchema<G>["Type"]>) =>
  Overflow.makeOption(Schema(grammar));
