import { Result, Schema, flow } from "effect";

import { parseIdent } from "../internal/ident-parser.js";

import type { SchemaAST } from "effect";
import type { ReadonlyRecord } from "effect/Record";

/** A deferred reference that permits expressions to contain other expressions. */
type ExpressionRef = Schema.suspend<
  Schema.Codec<ExpressionType, ExpressionEncoded>
>;
const ExpressionRef: ExpressionRef = Schema.suspend(
  // oxlint-disable-next-line no-use-before-define -- recursive schema
  (): Schema.Codec<ExpressionType, ExpressionEncoded> => Expression,
);

/** A deferred reference that permits values to contain other values. */
type ValueRef = Schema.suspend<Schema.Codec<ValueType, ValueEncoded>>;
const ValueRef: ValueRef = Schema.suspend(
  // oxlint-disable-next-line no-use-before-define -- recursive schema
  (): Schema.Codec<ValueType, ValueEncoded> => Value,
);

/** Whether `input` is a single identifier in source form, such as `name`, `+` or <code>\`+\`</code>. */
const isIdentSource = flow(parseIdent, Result.isSuccess);

const wellFormed = "well-formed Unicode text";

/**
 * Requires text that encodes as UTF-8.
 *
 * A JavaScript string may hold an unpaired surrogate, which JSON can carry as an escape and HashQL's parser rejects when it reads the document.
 */
const Text: Schema.String = Schema.String.check(
  Schema.makeFilter((text: string) => text.isWellFormed(), {
    expected: wellFormed,
  }),
);

/** Requires every key to be {@link Text}, checking the whole record because `Schema.Record` skips a key its key schema rejects. */
const hasTextKeys = <T>(): SchemaAST.Filter<ReadonlyRecord<string, T>> =>
  Schema.makeFilter(
    (record: ReadonlyRecord<string, T>) =>
      Object.keys(record)
        .filter((key) => !key.isWellFormed())
        .map((key) => ({ path: [key], issue: `Expected ${wellFormed}` })),
    { expected: wellFormed },
  );

/**
 * A path, a type expression or a labeled-argument shorthand.
 *
 * The schema accepts any well-formed string. HashQL parses it according to its position in the expression.
 */
export const Identifier: Schema.String = Text.pipe(
  Schema.brand("~hashql/Identifier"),
);

/** The value described by {@link Identifier}. */
export type IdentifierType = typeof Identifier.Type;
/** The schema-encoded form of {@link Identifier}. */
export type IdentifierEncoded = Schema.Codec.Encoded<typeof Identifier>;

/** The item and `#type` schemas of each J-Expr grammar. */
export interface Grammars {
  readonly expr: {
    readonly item: ExpressionRef;
    readonly annotation: typeof Identifier;
  };
  readonly value: {
    readonly item: ValueRef;
    readonly annotation: Schema.Never;
  };
}

/**
 * The item and `#type` schemas of each J-Expr grammar.
 *
 * `expr` takes expressions as items and annotation text as `#type`. `value` takes values as items and rejects `#type`, because HashQL's value grammar has no type annotations.
 */
export const Grammars: Grammars = {
  expr: { item: ExpressionRef, annotation: Identifier },
  value: { item: ValueRef, annotation: Schema.Never },
};

/** A J-Expr grammar, `"expr"` or `"value"`. */
export type Grammar = keyof Grammars;

/**
 * Requires every key to start with `prefix` followed by a complete identifier.
 *
 * Checking the whole record rejects invalid keys that `Schema.Record` would otherwise skip when matching a key schema.
 */
const hasIdentKeys = <T>(
  prefix: string,
  expected: string,
): SchemaAST.Filter<ReadonlyRecord<string, T>> =>
  Schema.makeFilter(
    (record: ReadonlyRecord<string, T>) =>
      Object.keys(record)
        .filter(
          (key) =>
            !key.startsWith(prefix) || !isIdentSource(key.slice(prefix.length)),
        )
        .map((key) => ({ path: [key], issue: `Expected ${expected}` })),
    { expected },
  );

/** Colon-prefixed key text, before {@link hasIdentKeys} validates the identifier. */
const LabelKey: Schema.TemplateLiteral<readonly [":", Schema.String]> =
  Schema.TemplateLiteral([":", Schema.String]);

/**
 * A labeled call argument, such as `{":name": value}`.
 *
 * It can appear anywhere after the function in a call array. HashQL's parser gathers labeled arguments into their own list, so a labeled argument takes no positional slot.
 */
export const LabeledArgument: Schema.$Record<typeof LabelKey, ExpressionRef> =
  Schema.Record(LabelKey, ExpressionRef).check(
    hasIdentKeys(":", "`:` followed by an identifier"),
    Schema.isMinProperties(1),
    Schema.isMaxProperties(1),
  );

/** The value described by {@link LabeledArgument}. */
export interface LabeledArgumentType extends Schema.Schema.Type<
  typeof LabeledArgument
> {}
/** The schema-encoded form of {@link LabeledArgument}. */
export interface LabeledArgumentEncoded extends Schema.Codec.Encoded<
  typeof LabeledArgument
> {}

/** A nonempty call array, starting with the function expression. */
export const Call: Schema.TupleWithRest<
  Schema.Tuple<readonly [ExpressionRef]>,
  readonly [Schema.Union<readonly [ExpressionRef, typeof LabeledArgument]>]
> = Schema.TupleWithRest(Schema.Tuple([ExpressionRef]), [
  Schema.Union([ExpressionRef, LabeledArgument]),
]);

/** The value described by {@link Call}. */
export type CallType = readonly [
  ExpressionType,
  ...(ExpressionType | LabeledArgumentType)[],
];
/** The schema-encoded form of {@link Call}. */
export type CallEncoded = readonly [
  ExpressionEncoded,
  ...(ExpressionEncoded | LabeledArgumentEncoded)[],
];

type _Struct<
  F extends Schema.Constraint,
  A extends Schema.Constraint,
> = Schema.Struct<{
  "#struct": Schema.$Record<Schema.String, F>;
  "#type": Schema.optionalKey<A>;
}>;

/** Builds a struct schema from the schema of its fields and the schema of its `#type`. */
const struct = <F extends Schema.Constraint, A extends Schema.Constraint>(
  fields: F,
  annotation: A,
): _Struct<F, A> =>
  Schema.Struct({
    "#struct": Schema.Record(Schema.String, fields).check(
      hasIdentKeys("", "an identifier"),
    ),
    "#type": Schema.optionalKey(annotation),
  });

const Structs: {
  readonly [G in Grammar]: _Struct<
    Grammars[G]["item"],
    Grammars[G]["annotation"]
  >;
} = {
  expr: struct(Grammars.expr.item, Grammars.expr.annotation),
  value: struct(Grammars.value.item, Grammars.value.annotation),
};

/** A data constructor with identifier-named fields and an optional type annotation, in `grammar`. */
export const Struct = <G extends Grammar>(
  grammar: G,
): _Struct<Grammars[G]["item"], Grammars[G]["annotation"]> => Structs[grammar];

/** The value described by {@link Struct}. */
export interface StructType<T, A> extends Schema.Schema.Type<
  _Struct<Schema.ConstraintDecoder<T>, Schema.ConstraintDecoder<A>>
> {}
/** The schema-encoded form of {@link Struct}. */
export interface StructEncoded<E, A> extends Schema.Codec.Encoded<
  _Struct<Schema.ConstraintEncoder<E>, Schema.ConstraintEncoder<A>>
> {}

type _Tuple<
  F extends Schema.Constraint,
  A extends Schema.Constraint,
> = Schema.Struct<{
  "#tuple": Schema.$Array<F>;
  "#type": Schema.optionalKey<A>;
}>;

/** Builds a tuple schema from the schema of its elements and the schema of its `#type`. */
const tuple = <F extends Schema.Constraint, A extends Schema.Constraint>(
  elements: F,
  annotation: A,
): _Tuple<F, A> =>
  Schema.Struct({
    "#tuple": Schema.Array(elements),
    "#type": Schema.optionalKey(annotation),
  });

const Tuples: {
  readonly [G in Grammar]: _Tuple<
    Grammars[G]["item"],
    Grammars[G]["annotation"]
  >;
} = {
  expr: tuple(Grammars.expr.item, Grammars.expr.annotation),
  value: tuple(Grammars.value.item, Grammars.value.annotation),
};

/** A fixed-length sequence and an optional type annotation, in `grammar`. */
export const Tuple = <G extends Grammar>(
  grammar: G,
): _Tuple<Grammars[G]["item"], Grammars[G]["annotation"]> => Tuples[grammar];

/** The value described by {@link Tuple}. */
export interface TupleType<T, A> extends Schema.Schema.Type<
  _Tuple<Schema.ConstraintDecoder<T>, Schema.ConstraintDecoder<A>>
> {}
/** The schema-encoded form of {@link Tuple}. */
export interface TupleEncoded<E, A> extends Schema.Codec.Encoded<
  _Tuple<Schema.ConstraintEncoder<E>, Schema.ConstraintEncoder<A>>
> {}

type _Dict<
  F extends Schema.Constraint,
  A extends Schema.Constraint,
> = Schema.Struct<{
  "#dict": Schema.Union<
    readonly [
      Schema.$Record<Schema.String, F>,
      Schema.$Array<Schema.Tuple<readonly [F, F]>>,
    ]
  >;
  "#type": Schema.optionalKey<A>;
}>;

/** Builds a dictionary schema from the schema of its values and pair keys and the schema of its `#type`. */
const dict = <F extends Schema.Constraint, A extends Schema.Constraint>(
  entries: F,
  annotation: A,
): _Dict<F, A> =>
  Schema.Struct({
    "#dict": Schema.Union([
      Schema.Record(Schema.String, entries).check(hasTextKeys()),
      Schema.Array(Schema.Tuple([entries, entries])),
    ]),
    "#type": Schema.optionalKey(annotation),
  });

const Dicts: {
  readonly [G in Grammar]: _Dict<
    Grammars[G]["item"],
    Grammars[G]["annotation"]
  >;
} = {
  expr: dict(Grammars.expr.item, Grammars.expr.annotation),
  value: dict(Grammars.value.item, Grammars.value.annotation),
};

/** A dictionary of string-keyed values or key and value pairs, with an optional type annotation, in `grammar`. */
export const Dict = <G extends Grammar>(
  grammar: G,
): _Dict<Grammars[G]["item"], Grammars[G]["annotation"]> => Dicts[grammar];

/** The value described by {@link Dict}. */
export interface DictType<T, A> extends Schema.Schema.Type<
  _Dict<Schema.ConstraintDecoder<T>, Schema.ConstraintDecoder<A>>
> {}
/** The schema-encoded form of {@link Dict}. */
export interface DictEncoded<E, A> extends Schema.Codec.Encoded<
  _Dict<Schema.ConstraintEncoder<E>, Schema.ConstraintEncoder<A>>
> {}

type _List<
  F extends Schema.Constraint,
  A extends Schema.Constraint,
> = Schema.Struct<{
  "#list": Schema.$Array<F>;
  "#type": Schema.optionalKey<A>;
}>;

/** Builds a list schema from the schema of its elements and the schema of its `#type`. */
const list = <F extends Schema.Constraint, A extends Schema.Constraint>(
  elements: F,
  annotation: A,
): _List<F, A> =>
  Schema.Struct({
    "#list": Schema.Array(elements),
    "#type": Schema.optionalKey(annotation),
  });

const Lists: {
  readonly [G in Grammar]: _List<
    Grammars[G]["item"],
    Grammars[G]["annotation"]
  >;
} = {
  expr: list(Grammars.expr.item, Grammars.expr.annotation),
  value: list(Grammars.value.item, Grammars.value.annotation),
};

/** A list and an optional type annotation, in `grammar`. */
export const List = <G extends Grammar>(
  grammar: G,
): _List<Grammars[G]["item"], Grammars[G]["annotation"]> => Lists[grammar];

/** The value described by {@link List}. */
export interface ListType<T, A> extends Schema.Schema.Type<
  _List<Schema.ConstraintDecoder<T>, Schema.ConstraintDecoder<A>>
> {}
/** The schema-encoded form of {@link List}. */
export interface ListEncoded<E, A> extends Schema.Codec.Encoded<
  _List<Schema.ConstraintEncoder<E>, Schema.ConstraintEncoder<A>>
> {}

/**
 * An integer literal in JSON number syntax, such as `-42`.
 *
 * Keeping the text preserves integers beyond JavaScript's numeric precision limit.
 */
export const Integer: Schema.TaggedStruct<"Integer", { value: Schema.String }> =
  Schema.TaggedStruct("Integer", {
    value: Schema.String.check(
      Schema.isPattern(/^-?(?:0|[1-9]\d*)$/u, {
        expected: "an integer in JSON number syntax",
      }),
    ),
  });

/** The value described by {@link Integer}. */
export interface IntegerType extends Schema.Schema.Type<typeof Integer> {}
/** The schema-encoded form of {@link Integer}. */
export interface IntegerEncoded extends Schema.Codec.Encoded<typeof Integer> {}

/**
 * A float literal in JSON number syntax with a fraction or exponent, such as `1.0` or `1e3`.
 *
 * HashQL reads a number as a float only if its text contains a fraction or exponent. The stored text preserves that distinction.
 */
export const Float: Schema.TaggedStruct<"Float", { value: Schema.String }> =
  Schema.TaggedStruct("Float", {
    value: Schema.String.check(
      Schema.isPattern(
        /^-?(?:0|[1-9]\d*)(?:\.\d+(?:[eE][+-]?\d+)?|[eE][+-]?\d+)$/u,
        { expected: "a float in JSON number syntax" },
      ),
    ),
  });

/** The value described by {@link Float}. */
export interface FloatType extends Schema.Schema.Type<typeof Float> {}
/** The schema-encoded form of {@link Float}. */
export interface FloatEncoded extends Schema.Codec.Encoded<typeof Float> {}

type _Literal<A extends Schema.Constraint> = Schema.Struct<{
  "#literal": Schema.Union<
    readonly [
      Schema.String,
      typeof Integer,
      typeof Float,
      Schema.Boolean,
      Schema.Null,
    ]
  >;
  "#type": Schema.optionalKey<A>;
}>;

/** Builds a literal schema from the schema of its `#type`. */
const literal = <A extends Schema.Constraint>(annotation: A): _Literal<A> =>
  Schema.Struct({
    "#literal": Schema.Union([
      Text,
      Integer,
      Float,
      Schema.Boolean,
      Schema.Null,
    ]),
    "#type": Schema.optionalKey(annotation),
  });

const Literals: {
  readonly [G in Grammar]: _Literal<Grammars[G]["annotation"]>;
} = {
  expr: literal(Grammars.expr.annotation),
  value: literal(Grammars.value.annotation),
};

/** A primitive value, with tagged source text for numbers and an optional type annotation, in `grammar`. */
export const Literal = <G extends Grammar>(
  grammar: G,
): _Literal<Grammars[G]["annotation"]> => Literals[grammar];

/** The value described by {@link Literal}. */
export interface LiteralType<A> extends Schema.Schema.Type<
  _Literal<Schema.ConstraintDecoder<A>>
> {}
/** The schema-encoded form of {@link Literal}. */
export interface LiteralEncoded<A> extends Schema.Codec.Encoded<
  _Literal<Schema.ConstraintEncoder<A>>
> {}

/** The recursive union of calls, data constructors and string expressions. */
export const Expression: Schema.Union<
  readonly [
    typeof Call,
    _Struct<ExpressionRef, typeof Identifier>,
    _Tuple<ExpressionRef, typeof Identifier>,
    _Dict<ExpressionRef, typeof Identifier>,
    _List<ExpressionRef, typeof Identifier>,
    _Literal<typeof Identifier>,
    typeof Identifier,
  ]
> = Schema.Union([
  Call,
  Struct("expr"),
  Tuple("expr"),
  Dict("expr"),
  List("expr"),
  Literal("expr"),
  Identifier,
]);

/** The value described by {@link Expression}. */
export type ExpressionType =
  | CallType
  | StructType<ExpressionType, IdentifierType>
  | TupleType<ExpressionType, IdentifierType>
  | DictType<ExpressionType, IdentifierType>
  | ListType<ExpressionType, IdentifierType>
  | LiteralType<IdentifierType>
  | IdentifierType;
/** The schema-encoded form of {@link Expression}. */
export type ExpressionEncoded =
  | CallEncoded
  | StructEncoded<ExpressionEncoded, IdentifierEncoded>
  | TupleEncoded<ExpressionEncoded, IdentifierEncoded>
  | DictEncoded<ExpressionEncoded, IdentifierEncoded>
  | ListEncoded<ExpressionEncoded, IdentifierEncoded>
  | LiteralEncoded<IdentifierEncoded>
  | IdentifierEncoded;

/** The recursive union of data constructors without `#type`, which HashQL's value grammar accepts. */
export const Value: Schema.Union<
  readonly [
    _Struct<ValueRef, Schema.Never>,
    _Tuple<ValueRef, Schema.Never>,
    _Dict<ValueRef, Schema.Never>,
    _List<ValueRef, Schema.Never>,
    _Literal<Schema.Never>,
  ]
> = Schema.Union([
  Struct("value"),
  Tuple("value"),
  Dict("value"),
  List("value"),
  Literal("value"),
]);

/** The value described by {@link Value}. */
export type ValueType =
  | StructType<ValueType, never>
  | TupleType<ValueType, never>
  | DictType<ValueType, never>
  | ListType<ValueType, never>
  | LiteralType<never>;
/** The schema-encoded form of {@link Value}. */
export type ValueEncoded =
  | StructEncoded<ValueEncoded, never>
  | TupleEncoded<ValueEncoded, never>
  | DictEncoded<ValueEncoded, never>
  | ListEncoded<ValueEncoded, never>
  | LiteralEncoded<never>;

/** A program's input values, keyed by input name. A name is not identifier source, so HashQL's inputs grammar accepts any well-formed string as a key. */
export const Inputs: Schema.$Record<Schema.String, ValueRef> = Schema.Record(
  Schema.String,
  ValueRef,
).check(hasTextKeys());

/** The value described by {@link Inputs}. */
export type InputsType = ReadonlyRecord<string, ValueType>;
/** The schema-encoded form of {@link Inputs}. */
export type InputsEncoded = ReadonlyRecord<string, ValueEncoded>;
