/**
 * Dictionary constructors, written `{ "#dict": … }` over a record of string keys or an array of key and value expressions.
 *
 * {@link @local/hashql#JExpr.dict | `JExpr.dict`} assembles one without checking it. {@link make} takes a {@link @local/hashql#JExpr.Grammar | `JExpr.Grammar`} and returns a checker for it. {@link makeEffect} fails with the {@link SchemaIssue.Issue} instead of throwing. {@link makeOption} returns `None` instead.
 *
 * @since 0.1.0
 * @module
 */

import * as Overflow from "../internal/overflow.js";
import * as Defs from "./schema.js";

import type { Schema as $Schema, Effect, Option, SchemaIssue } from "effect";

/**
 * Schema constructor for {@link Dict} values in a {@link @local/hashql#JExpr.Grammar | `JExpr.Grammar`}.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const Schema: typeof Defs.Dict = Defs.Dict;

/**
 * A dictionary constructor with string keys or key and value pairs.
 *
 * Values are `T`, an expression by default, and `#type` holds an `A`, annotation text by default. Record keys are literal strings. In an array of pairs the key is a `T` as well, so with expressions the string key `"user.name"` below is a field access rather than literal text.
 *
 * @example <caption>Compare a literal key with a computed key.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { JExpr } from "@local/hashql";
 *
 * const literalKey = JExpr.dict({ "user.name": JExpr.literal("Alice") });
 * assert.equal(JExpr.compile(literalKey), '{"#dict":{"user.name":{"#literal":"Alice"}}}');
 *
 * const computedKey = JExpr.dict([["user.name", JExpr.literal("Alice")]]);
 * assert.equal(JExpr.compile(computedKey), '{"#dict":[["user.name",{"#literal":"Alice"}]]}');
 * ```
 *
 * @category Models
 * @since 0.1.0
 */
export interface Dict<
  T = Defs.ExpressionType,
  A = Defs.IdentifierType,
> extends Defs.DictType<T, A> {}

export declare namespace Dict {
  /** The schema-encoded representation of {@link Dict}, with each value and pair key encoded as `E` and `#type` as `A`. */
  export interface Encoded<
    E = Defs.ExpressionEncoded,
    A = Defs.IdentifierEncoded,
  > extends Defs.DictEncoded<E, A> {}
}

/** The schema {@link Schema} builds for grammar `G`. */
type DictSchema<G extends Defs.Grammar> = ReturnType<typeof Schema<G>>;

/**
 * Returns a checker for dictionaries in `grammar`.
 *
 * The checker returns a new dictionary. Unknown keys outside the dictionary constructor fail unless `options.parseOptions` sets `onExcessProperty`. `options.disableChecks` skips the checks inside nested values but keeps the structural requirements. Use {@link makeOption} to test validity or {@link makeEffect} to retain the validation issue.
 *
 * @throws `Error` If validation fails. The error's `cause` is a {@link SchemaIssue.Issue}.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const make = <G extends Defs.Grammar>(
  grammar: G,
): ((
  input: DictSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => DictSchema<G>["Type"]) => Overflow.make(Schema(grammar));

/**
 * Returns a checker like {@link make}, failing the synchronous effect with the issue instead of throwing.
 *
 * @category Constructors
 * @since 0.1.0
 */
export const makeEffect = <G extends Defs.Grammar>(
  grammar: G,
): ((
  input: DictSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => Effect.Effect<DictSchema<G>["Type"], SchemaIssue.Issue>) =>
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
  input: DictSchema<G>["~type.make.in"],
  options?: $Schema.MakeOptions,
) => Option.Option<DictSchema<G>["Type"]>) =>
  Overflow.makeOption(Schema(grammar));
