/**
 * Inputs, the document that supplies a program's input values.
 *
 * The document is one object with a {@link @local/hashql#JExpr.Value | `Value`} for each input, keyed by the input's name. {@link compile} writes a document as compact J-Expr JSON text. {@link make} checks a document against {@link Schema}. {@link makeEffect} fails with the {@link SchemaIssue.Issue} instead of throwing. {@link makeOption} returns `None` instead.
 *
 * @since 0.1.0
 * @module
 */

import * as Overflow from "../internal/overflow.js";
import { compileInputs } from "./compile.js";
import * as Defs from "./schema.js";

import type { Schema as $Schema, Effect, Option, SchemaIssue } from "effect";

/**
 * Schema for {@link Inputs} documents.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const Schema: typeof Defs.Inputs = Defs.Inputs;

/**
 * A value for each input, keyed by the input's name.
 *
 * @category Models
 * @since 0.1.0
 */
export type Inputs = Defs.InputsType;

export declare namespace Inputs {
  /** The schema-encoded representation of {@link Inputs}. */
  export type Encoded = Defs.InputsEncoded;
}

/** Input accepted by {@link make} before validation. */
type MakeIn = (typeof Schema)["~type.make.in"];

/**
 * Checks an inputs document and returns the checked document.
 *
 * A key is an input's name rather than its identifier source, so the identifier <code>\`+\`</code> has the key `+`, and any string is a key. Every value must pass {@link @local/hashql#JExpr.Value.make | `Value.make`}. Unknown keys inside nested values fail unless `options.parseOptions` sets `onExcessProperty`. `options.disableChecks` skips the identifier and numeric-spelling checks but still requires the document's structure. Use {@link makeOption} to test validity or {@link makeEffect} to retain the validation issue.
 *
 * @throws `Error` If validation fails. The error's `cause` is a {@link SchemaIssue.Issue}.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const make: (input: MakeIn, options?: $Schema.MakeOptions) => Inputs =
  Overflow.make(Schema);

/**
 * Checks an inputs document like {@link make}, failing the synchronous effect with the issue instead of throwing.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const makeEffect: (
  input: MakeIn,
  options?: $Schema.MakeOptions,
) => Effect.Effect<Inputs, SchemaIssue.Issue> = Overflow.makeEffect(Schema);

/**
 * Checks an inputs document like {@link make}, returning `None` instead of throwing for a schema failure.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const makeOption: (
  input: MakeIn,
  options?: $Schema.MakeOptions,
) => Option.Option<Inputs> = Overflow.makeOption(Schema);

/**
 * Writes an inputs document as compact J-Expr JSON text.
 *
 * Each input value keeps its numeric literal spellings rather than emitting tagged numeric objects. Object keys follow the record's own enumerable string-key order. Serialization does not validate keys or numeric spellings, so check untrusted input with {@link make} first.
 *
 * @throws `TypeError` If an input value in the document has no constructor key.
 *
 * @example <caption>Serialize an inputs document with exact numeric literals.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { JExpr } from "@local/hashql";
 *
 * const inputs = JExpr.Inputs.make({
 *   limit: { "#literal": { _tag: "Integer", value: "10" } },
 *   threshold: { "#literal": { _tag: "Float", value: "1.0" } },
 * });
 * assert.equal(
 *   JExpr.Inputs.compile(inputs),
 *   '{"limit":{"#literal":10},"threshold":{"#literal":1.0}}',
 * );
 * ```
 *
 * @category Compiling
 * @since 0.1.0
 */
export const compile: (inputs: Inputs) => string = compileInputs;
