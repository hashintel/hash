/**
 * Single HashQL identifiers and their source spelling.
 *
 * An {@link Ident} stores a name. HashQL reads any name between backticks, such as <code>\`https://example.com/\`</code>, and reads a word such as `foo` or an operator such as `+` without them. Use {@link make} for a name, {@link decodeResult} to read source syntax, and {@link compile} to write a name back as source. Paths, field access and the `_` placeholder are wider string expressions rather than identifiers.
 *
 * @since 0.1.0
 * @module
 */
import {
  Schema as $Schema,
  Brand,
  Effect,
  Result,
  SchemaGetter,
  SchemaIssue,
  SchemaParser,
  flow,
} from "effect";

import * as Grammar from "../internal/ident-parser.js";
import * as Overflow from "../internal/overflow.js";
import { characterClass, exactly } from "../internal/schema-arbitrary.js";

import type * as Parser from "../internal/parser.js";
import type * as ParserError from "./ParserError.js";
import type { Arbitrary, Option } from "effect";
import type { ParseOptions } from "effect/SchemaAST";

const quotedCharacter = new RegExp(Grammar.quotedCharacter.pattern, "u");
const namePattern = `(?:${Grammar.quotedCharacter.pattern})+`;

/**
 * Schema for identifier objects, each holding a name.
 *
 * A name is one or more characters, none of them whitespace, a separator, an apostrophe, a backtick, or a control, format, private-use or unassigned character. Character membership follows the JavaScript runtime's Unicode tables. `Arbitrary.schema(SchemaFromSelf)` generates names, and its derivation computes and caches character ranges from those tables on first use.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const SchemaFromSelf: $Schema.Struct<{
  readonly value: $Schema.String;
}> = $Schema.Struct({
  value: exactly(namePattern, () =>
    namePattern.replace(
      Grammar.quotedCharacter.pattern,
      characterClass(quotedCharacter),
    ),
  ),
});

/**
 * Codec between source syntax and an identifier object.
 *
 * Decoding accepts exactly one identifier, quoted or not. Encoding writes the name between backticks. {@link make} validates the decoded object rather than source text. Arbitrary generation uses the decoded {@link SchemaFromSelf}.
 *
 * @category Schemas
 * @since 0.1.0
 */
export const Schema: $Schema.decodeTo<
  typeof SchemaFromSelf,
  typeof $Schema.NonEmptyString
> = $Schema.NonEmptyString.pipe(
  $Schema.decodeTo(SchemaFromSelf, {
    decode: SchemaGetter.transformEffect(
      flow(
        Grammar.parseIdent,
        Result.mapError(
          (parserError) =>
            new SchemaIssue.InvalidValue({
              message: `Invalid identifier at UTF-16 offset ${parserError.offset}`,
              parserError,
            }),
        ),
        Effect.fromResult,
      ),
    ),
    // oxlint-disable-next-line no-use-before-define -- lazy evaluation that is otherwise circular
    encode: SchemaGetter.transform((value) => compile(value)),
  }),
);

/**
 * The decoded form of an identifier: its name, without the backticks of a quoted spelling.
 *
 * A name retains its Unicode spelling, because normalizing can produce text HashQL does not parse, such as U+1FEF becoming a backtick. HashQL compares identifiers by their {@link name} instead. An object literal remains unchecked until {@link make} validates it.
 *
 * @category Models
 * @since 0.1.0
 */
export interface Ident extends $Schema.Schema.Type<typeof SchemaFromSelf> {}

export declare namespace Ident {
  /** Identifier source text, a name between backticks or a bare word or operator. */
  export type Encoded = (typeof Schema)["Encoded"];
}

/** Input accepted by {@link make} before validation: an identifier object, not source text. */
type MakeIn = (typeof Schema)["~type.make.in"];

/**
 * Checks an identifier object, such as `{ value: "+" }`, whose value is a name.
 *
 * Use {@link decodeResult} for source text. A name has no backticks, so the source text <code>\`+\`</code> is not a name. Unknown keys fail unless `options.parseOptions` sets `onExcessProperty`.
 *
 * @throws `Error` If `value` is not a name. The error's `cause` is a {@link SchemaIssue.Issue}.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const make: (input: MakeIn, options?: $Schema.MakeOptions) => Ident =
  Overflow.make(Schema);

/**
 * Checks an identifier object like {@link make}, failing the synchronous effect with the issue instead of throwing.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const makeEffect: (
  input: MakeIn,
  options?: $Schema.MakeOptions,
) => Effect.Effect<Ident, SchemaIssue.Issue> = Overflow.makeEffect(Schema);

/**
 * Checks an identifier object like {@link make}, returning the issue as the failure of a `Result` instead of throwing.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const makeResult: (
  input: MakeIn,
  options?: $Schema.MakeOptions,
) => Result.Result<Ident, SchemaIssue.Issue> = Overflow.makeResult(Schema);

/**
 * Checks an identifier object like {@link make}, returning `None` if validation fails.
 *
 * @category Constructors
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const makeOption: (
  input: MakeIn,
  options?: $Schema.MakeOptions,
) => Option.Option<Ident> = Overflow.makeOption(Schema);

/**
 * Parses one identifier with typed reasons and a UTF-16 error offset, preserving its spelling.
 *
 * @category Parsing
 * @since 0.1.0
 */
export const parse: (
  input: string,
) => Result.Result<
  Ident,
  ParserError.ParserError<
    ParserError.IdentReason | ParserError.ExpectedEndOfInput
  >
> = Grammar.parseIdent;

/**
 * Source text accepted by the identifier grammar, paired with the identifier it parses to.
 *
 * @category Testing
 * @since 0.1.0
 */
export type Sample = Parser.Parser.Sample<Ident>;

/**
 * Generates source text and its parsed identifier from the identifier grammar.
 *
 * @category Testing
 * @since 0.1.0
 */
export const arbitrary: () => Arbitrary.Arbitrary<Sample> =
  Grammar.completeIdentifier.arbitrary;

/**
 * Decodes exactly one identifier from source text.
 *
 * A word that follows Unicode XID rules can be bare or between backticks, and so can an operator: `.`, `[]`, or a run of the ASCII characters `! # $ % & * + - / < = > ? @ \ ^ | ~` and of Unicode symbols in the general categories Sm and So. Every other name requires backticks. Any other text, including surrounding whitespace or a bare `::` separator, fails with a {@link SchemaIssue.Issue} in the returned `Result`.
 *
 * @example <caption>Decode an operator and print it back.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { JExpr } from "@local/hashql";
 * import { Result } from "effect";
 *
 * const plus = Result.getOrThrow(JExpr.Ident.decodeResult("+"));
 * assert.deepEqual(plus, { value: "+" });
 * assert.equal(JExpr.Ident.compile(plus), "`+`");
 * assert.ok(Result.isFailure(JExpr.Ident.decodeResult("user.name")));
 * ```
 *
 * @category Parsing
 * @since 0.1.0
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- false positive
export const decodeResult: (
  input: string,
  options?: ParseOptions,
) => Result.Result<Ident, SchemaIssue.Issue> =
  SchemaParser.decodeResult(Schema);

/**
 * Writes an identifier as source text.
 *
 * Writes every name between backticks, so the bare `foo` decodes and compiles to <code>\`foo\`</code>. HashQL reads both spellings as one name.
 *
 * Nothing validates the value first.
 *
 * @category Compiling
 * @since 0.1.0
 */
export const compile: (ident: Ident) => string = Grammar.compileIdent;

/**
 * An identifier's value in Unicode normalization form C, as HashQL interns it.
 *
 * @category Models
 * @since 0.1.0
 */
export type Name = string & Brand.Brand<"Ident.Name">;
const Name = Brand.nominal<Name>();

/**
 * Returns the name HashQL interns for an identifier.
 *
 * Canonically equivalent spellings, such as the precomposed `"\u00E9"` and the combining `"e\u0301"`, have one name, so HashQL reads them as one binding or one struct field.
 *
 * @category Getters
 * @since 0.1.0
 */
export const name = (ident: Ident): Name => Name(ident.value.normalize("NFC"));
