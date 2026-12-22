/**
 * Type-level checks for structural descriptors and input requirements.
 *
 * The generic forwarder checks that normalization retains its caller's type parameter. Mixed tuples distinguish positional mapping from a union of element types.
 *
 * @module
 */
import { Result } from "effect";
import { describe, expectTypeOf, test } from "vitest";

import * as JExpr from "../JExpr/index.js";
import * as Expression from "./Expression.js";
import * as TypeExpression from "./TypeExpression.js";

import type * as Type from "../Type.js";
import type * as $Value from "../Value.js";
import type * as Inputs from "./Inputs.js";
import type * as Structural from "./Structural.js";

interface Dictionary extends Type.TypeConstructor {
  readonly arity: 2;
  readonly type: this["Target"] extends readonly [
    infer K extends Type.Any,
    infer V extends Type.Any,
  ]
    ? Type.Dict<K, V>
    : Type.Never;
}

const dictionary = TypeExpression.Structural.constructor(
  Result.getOrThrow(
    TypeExpression.constructor<Dictionary>(
      Result.getOrThrow(JExpr.Path.decodeResult("::kernel::type::Dict")),
      2,
    ),
  ),
);

const withStringKey = <const D extends Structural.Definition>(
  definition: Structural.Definition.Checked<D>,
): TypeExpression.TypeExpression<
  Type.Dict<Type.PrimitiveString, Structural.Definition.Type<D>>
> => dictionary(String, definition);

type Row = Type.Struct<{ readonly count: Type.PrimitiveInteger }>;

const hostChoice = (
  flag: boolean,
):
  | {
      readonly count: Expression.Expression<
        Type.PrimitiveInteger,
        { readonly count: Type.PrimitiveInteger }
      >;
    }
  | {
      readonly count: Expression.Expression<
        Type.PrimitiveInteger,
        Inputs.Empty
      >;
    } => {
  const count = Expression.input(
    "count",
    Result.getOrThrow(TypeExpression.Structural.type(BigInt)),
  );
  if (flag) {
    return { count };
  }
  return { count: Expression.integer(0) };
};

const emptyList = <const D extends Structural.Definition>(
  definition: Structural.Definition.Checked<D>,
): Expression.Expression<
  Type.List<Structural.Definition.Type<D>>,
  Inputs.Empty
> => Expression.Structural.list(definition, []);

const shorthandInput = <
  const Name extends string,
  const D extends Structural.Definition,
>(
  name: Name,
  definition: Structural.Definition.Checked<D>,
): Expression.Expression<
  Structural.Definition.Type<D>,
  Readonly<Record<Name, Structural.Definition.Type<D>>>
> => Expression.input(name, definition);

const possiblyAbsent = <V>(value: V): V | undefined => value;

describe("structural_constructor_types", () => {
  test("namespace_views", () => {
    expectTypeOf<
      Structural.Definition.Type<StringConstructor | BigIntConstructor>
    >().toEqualTypeOf<Type.PrimitiveString | Type.PrimitiveInteger>();
    expectTypeOf<
      Expression.Structural.Value.Type<readonly [string, bigint]>
    >().toEqualTypeOf<
      Type.Tuple<readonly [Type.PrimitiveString, Type.PrimitiveInteger]>
    >();
    expectTypeOf<
      Expression.Structural.Value.Exact<Type.PrimitiveString, string>
    >().toEqualTypeOf<string>();
    expectTypeOf<
      Expression.Structural.Value.Exact<Type.PrimitiveString, bigint>
    >().toBeNever();
  });

  test("argument_positions", () => {
    expectTypeOf(dictionary(String, { count: BigInt })).toEqualTypeOf<
      TypeExpression.TypeExpression<
        Type.Dict<
          Type.PrimitiveString,
          Type.Struct<{ readonly count: Type.PrimitiveInteger }>
        >
      >
    >();
    expectTypeOf(dictionary(Number, [Boolean, String])).toEqualTypeOf<
      TypeExpression.TypeExpression<
        Type.Dict<
          Type.PrimitiveNumber,
          Type.Tuple<readonly [Type.PrimitiveBoolean, Type.PrimitiveString]>
        >
      >
    >();
  });

  test("open_definition", () => {
    const open: StringConstructor[] = [String];
    const rest: [StringConstructor, ...NumberConstructor[]] = [String];
    // @ts-expect-error An array of unknown length names no tuple type.
    Expression.input("point", open);
    // @ts-expect-error A rest element leaves the length unknown.
    Expression.input("point", rest);
    // @ts-expect-error The check reaches a nested array.
    Expression.input("point", { at: open });
    // @ts-expect-error A default does not supply the missing length.
    Expression.input("point", open, []);
    // @ts-expect-error An assertion needs the same static length.
    Expression.as(["x"], open);
    // @ts-expect-error The data-last form checks its type too.
    Expression.as(open);
    // @ts-expect-error Lowering to a type expression needs the length.
    TypeExpression.Structural.type(open);
    // @ts-expect-error A list's element definition needs the length.
    Expression.Structural.list(open, []);
    // @ts-expect-error A dictionary's key definition needs the length.
    Expression.Structural.dict(open, String, []);
    // @ts-expect-error A dictionary's value definition needs the length.
    Expression.Structural.dict(String, open, {});
    // @ts-expect-error A struct annotation needs the length.
    Expression.Structural.struct({ at: ["x"] }, { at: open });
    // @ts-expect-error A tuple annotation needs the length.
    Expression.Structural.tuple([["x"]], [open]);
    // @ts-expect-error A constructor argument needs the length.
    dictionary(String, open);
    // @ts-expect-error A forwarder checks the definition it forwards.
    withStringKey(open);
    // @ts-expect-error A forwarded list definition is checked as well.
    emptyList(open);
    // @ts-expect-error A forwarded input definition is checked as well.
    shorthandInput("point", open);
    expectTypeOf(Expression.input("point", [String])).toEqualTypeOf<
      Expression.Expression<
        Type.Tuple<readonly [Type.PrimitiveString]>,
        Readonly<Record<"point", Type.Tuple<readonly [Type.PrimitiveString]>>>
      >
    >();
  });

  test("generic_forwarding", () => {
    expectTypeOf(withStringKey(BigInt)).toEqualTypeOf<
      TypeExpression.TypeExpression<
        Type.Dict<Type.PrimitiveString, Type.PrimitiveInteger>
      >
    >();
    expectTypeOf(withStringKey({ enabled: Boolean })).toEqualTypeOf<
      TypeExpression.TypeExpression<
        Type.Dict<
          Type.PrimitiveString,
          Type.Struct<{ readonly enabled: Type.PrimitiveBoolean }>
        >
      >
    >();
  });

  test("nominal_argument", () => {
    const identity = Symbol("Item");
    const item = TypeExpression.reference<
      Type.Opaque<typeof identity, Type.PrimitiveInteger>
    >(Result.getOrThrow(JExpr.Path.decodeResult("Item")));
    expectTypeOf(dictionary(String, item)).toEqualTypeOf<
      TypeExpression.TypeExpression<
        Type.Dict<
          Type.PrimitiveString,
          Type.Opaque<typeof identity, Type.PrimitiveInteger>
        >
      >
    >();
  });

  test("relocated_types", () => {
    const local = Result.getOrThrow(JExpr.Path.decodeResult("Dictionary"));
    const moved = Result.getOrThrow(TypeExpression.relocate(dictionary, local));
    expectTypeOf(moved).toEqualTypeOf<typeof dictionary>();
    expectTypeOf(moved(String, { count: BigInt })).toEqualTypeOf<
      TypeExpression.TypeExpression<Type.Dict<Type.PrimitiveString, Row>>
    >();
    const identity = Symbol("Item");
    const item =
      TypeExpression.reference<
        Type.Opaque<typeof identity, Type.PrimitiveInteger>
      >(local);
    const alias = Result.getOrThrow(TypeExpression.relocate(item, local));
    expectTypeOf(alias).toEqualTypeOf<typeof item>();
    // @ts-expect-error Relocation preserves the constructor's arity.
    moved(String);
  });

  test("structural_requirements", () => {
    const result = Expression.Structural.value<Row>()(hostChoice(true));
    expectTypeOf(result).toEqualTypeOf<
      Expression.Expression<Row, { readonly count: Type.PrimitiveInteger }>
    >();
    // @ts-expect-error The host choice may contain a required input.
    const closed: Expression.Expression<Row, Inputs.Empty> = result;
    expectTypeOf(closed).toEqualTypeOf<
      Expression.Expression<Row, Inputs.Empty>
    >();
    // @ts-expect-error Number is not the Integer descriptor required by Row.
    Expression.Structural.value<Row>()({ count: 1 });
  });

  test("interface_requirements", () => {
    const count = Expression.input("count", BigInt);
    const label = Expression.input("label", String, "none");
    interface Inner {
      readonly label: typeof label;
    }
    interface Outer {
      readonly count: typeof count;
      readonly inner: Inner;
    }
    type Nested = Type.Struct<{
      readonly count: Type.PrimitiveInteger;
      readonly inner: Type.Struct<{ readonly label: Type.PrimitiveString }>;
    }>;
    const outer: Outer = { count, inner: { label } };
    expectTypeOf(Expression.Structural.value<Nested>()(outer)).toEqualTypeOf<
      Expression.Expression<
        Nested,
        {
          readonly count: Type.PrimitiveInteger;
          readonly label?: Type.PrimitiveString;
        }
      >
    >();
    expectTypeOf<
      Expression.Structural.Value.Requirements<Outer>
    >().toEqualTypeOf<
      Expression.Structural.Value.Requirements<{
        readonly count: typeof count;
        readonly inner: { readonly label: typeof label };
      }>
    >();
  });

  test("definition_identity", () => {
    type Nullable = Type.Union<
      readonly [Type.PrimitiveString, Type.PrimitiveNull]
    >;
    type Labelled = Type.Struct<{ readonly label: Nullable }>;
    const nullable = TypeExpression.reference<Nullable>(
      Result.getOrThrow(JExpr.Path.decodeResult("Nullable")),
    );
    expectTypeOf<TypeExpression.Structural.Value<Nullable>>().toEqualTypeOf<
      TypeExpression.TypeExpression<Nullable>
    >();
    expectTypeOf<TypeExpression.Structural.Value<Type.Unknown>>().toEqualTypeOf<
      TypeExpression.TypeExpression<Type.Unknown>
    >();
    expectTypeOf(
      TypeExpression.Structural.value<Nullable>()(nullable),
    ).toEqualTypeOf<TypeExpression.TypeExpression<Nullable>>();
    expectTypeOf(
      TypeExpression.Structural.value<Labelled>()({ label: nullable }),
    ).toEqualTypeOf<TypeExpression.TypeExpression<Labelled>>();
    // @ts-expect-error A definition of one member does not define the union.
    TypeExpression.Structural.value<Nullable>()(String);
    // @ts-expect-error A definition of String does not define Unknown.
    TypeExpression.Structural.value<Type.Unknown>()(String);
    // @ts-expect-error A field definition needs the same identity.
    TypeExpression.Structural.value<Labelled>()({ label: String });
  });

  test("argument_rejections", () => {
    expectTypeOf<Structural.Definition.Type<"key">>().toBeNever();
    // @ts-expect-error Dict requires both a key type and a value type.
    dictionary(String);
    // @ts-expect-error Dict accepts exactly two arguments.
    dictionary(String, Number, Boolean);
    // @ts-expect-error Host values are not type definitions.
    dictionary("key", Number);
  });
});

describe("structural_value_types", () => {
  test("inferred_fields", () => {
    const count = Expression.input("count", BigInt);
    const enabled = Expression.input("enabled", Boolean, true);
    const row = Expression.Structural.struct({
      count,
      enabled,
      pair: ["x", 1n],
    });
    expectTypeOf<Expression.Value.Type<typeof row>>().toEqualTypeOf<
      Type.Struct<{
        readonly count: Type.PrimitiveInteger;
        readonly enabled: Type.PrimitiveBoolean;
        readonly pair: Type.Tuple<
          readonly [Type.PrimitiveString, Type.PrimitiveInteger]
        >;
      }>
    >();
    expectTypeOf<Expression.Value.Inputs<typeof row>>().toEqualTypeOf<{
      readonly count: Type.PrimitiveInteger;
      readonly enabled?: Type.PrimitiveBoolean;
    }>();
    expectTypeOf<
      Expression.Value.Type<(typeof row.pair)[0]>
    >().toEqualTypeOf<Type.PrimitiveString>();
  });

  test("tuple_positions", () => {
    const pair = Expression.Structural.tuple([1n, "x"]);
    expectTypeOf<Expression.Value.Type<typeof pair>>().toEqualTypeOf<
      Type.Tuple<readonly [Type.PrimitiveInteger, Type.PrimitiveString]>
    >();
    const empty = Expression.Structural.tuple([]);
    expectTypeOf<Expression.Value.Type<typeof empty>>().toEqualTypeOf<
      Type.Tuple<readonly []>
    >();
    const variable: readonly bigint[] = [1n];
    // @ts-expect-error A tuple needs a statically known length.
    Expression.Structural.tuple(variable);
    const optional: readonly [bigint?] = [];
    // @ts-expect-error Tuple positions must be present.
    Expression.Structural.tuple(optional);
  });

  test("recursive_requirements", () => {
    const label = Expression.input("label", String);
    interface Required {
      readonly label: Type.PrimitiveString;
    }
    type Json = string | readonly Json[] | { readonly [key: string]: Json };
    type Labelled =
      | typeof label
      | readonly Labelled[]
      | { readonly [key: string]: Labelled };
    type Pair = typeof label | readonly [Pair, Pair];
    interface Chain {
      readonly label: typeof label;
      readonly next: Chain | null;
    }
    const json: Json = ["a", { nested: ["b"] }];
    expectTypeOf(
      Expression.Structural.value<Type.Unknown>()(json),
    ).toEqualTypeOf<Expression.Expression<Type.Unknown, Inputs.Empty>>();
    expectTypeOf<
      Expression.Structural.Value.Requirements<Labelled>
    >().toEqualTypeOf<Required>();
    expectTypeOf<
      Expression.Structural.Value.Requirements<Pair>
    >().toEqualTypeOf<Required>();
    expectTypeOf<
      Expression.Structural.Value.Requirements<Chain>
    >().toEqualTypeOf<Required>();
    const labelled: Labelled = [label, { nested: [label] }];
    expectTypeOf(
      Expression.Structural.value<Type.Unknown>()(labelled),
    ).toEqualTypeOf<Expression.Expression<Type.Unknown, Required>>();
  });

  test("recursive_supertype", () => {
    const label = Expression.input("label", String);
    interface Narrow {
      readonly inner: null;
      readonly label: typeof label;
    }
    interface Wide {
      readonly inner: Narrow | null;
    }
    expectTypeOf<Narrow>().toExtend<Wide>();
    expectTypeOf<
      Expression.Structural.Value.Requirements<Wide>
    >().toEqualTypeOf<{ readonly label: Type.PrimitiveString }>();
    interface Open {
      readonly inner: null;
      readonly labels: readonly string[];
    }
    interface Closed {
      readonly inner: Open | null;
    }
    expectTypeOf<Expression.Structural.Value.FixedLength<Closed>>().toBeNever();
  });

  test("recursive_fixed_length", () => {
    type Pair = string | readonly [Pair, Pair];
    type Fields = string | { readonly [key: string]: Fields };
    type Json = string | readonly Json[] | { readonly [key: string]: Json };
    interface Chain {
      readonly next: Chain | null;
    }
    interface OpenChain {
      readonly labels: readonly string[];
      readonly next: OpenChain | null;
    }
    expectTypeOf<Expression.Structural.Value.FixedLength<Pair>>().toBeUnknown();
    expectTypeOf<
      Expression.Structural.Value.FixedLength<Fields>
    >().toBeUnknown();
    expectTypeOf<
      Expression.Structural.Value.FixedLength<Chain>
    >().toBeUnknown();
    expectTypeOf<Expression.Structural.Value.FixedLength<Json>>().toBeNever();
    expectTypeOf<
      Expression.Structural.Value.FixedLength<OpenChain>
    >().toBeNever();
    const fields: Fields = { nested: "x" };
    Expression.Structural.struct({ fields });
  });

  test("recursive_descriptor", () => {
    type Pair = string | readonly [Pair, Pair];
    type Inferred = Expression.Structural.Value.Type<Pair>;
    // An annotated constant narrows to the alternative of its initializer.
    const widen = (value: Pair): Pair => value;
    const pair = widen(["a", ["b", "c"]]);
    const nested = Expression.Structural.struct({ at: pair });
    const handle = Expression.Structural.value<Inferred>()(nested.at);
    expectTypeOf(handle).toEqualTypeOf<
      Expression.Expression<Inferred, Inputs.Empty>
    >();
    // @ts-expect-error A host union of shapes names no single descriptor.
    Expression.Structural.value<Inferred>()(pair);
    interface Nested extends Type.Union<
      readonly [Type.PrimitiveString, Type.Tuple<readonly [Nested, Nested]>]
    > {}
    Expression.Structural.value<Nested>()(["a", ["b", "c"]]);
    // @ts-expect-error The innermost position holds an integer.
    Expression.Structural.value<Nested>()(["a", ["b", 1n]]);
  });

  test("recursive_match", () => {
    interface Nested extends Type.Union<
      readonly [Type.PrimitiveString, Type.Tuple<readonly [Nested, Nested]>]
    > {}
    type Pair = string | readonly [Pair, Pair];
    const pair = (value: Pair): Pair => value;
    Expression.Structural.value<Nested>()(pair("a"));
    type Integers = bigint | readonly [Integers, Integers];
    const integers = (value: Integers): Integers => value;
    // @ts-expect-error No alternative of the host type is a string.
    Expression.Structural.value<Nested>()(integers(1n));
    interface Chain extends Type.Struct<{
      readonly next: Type.Union<readonly [Type.PrimitiveNull, Chain]>;
    }> {}
    interface Narrow {
      readonly next: null;
      readonly extra: string;
    }
    interface Wide {
      readonly next: Narrow | null;
    }
    interface Outer {
      readonly next: Wide | null;
    }
    interface Linked {
      readonly next: Linked | null;
    }
    expectTypeOf<Narrow>().toExtend<Wide>();
    const linked: Linked = { next: null };
    Expression.Structural.value<Chain>()(linked);
    const outer: Outer = { next: null };
    // @ts-expect-error The innermost record carries a field the descriptor lacks.
    Expression.Structural.value<Chain>()(outer);
  });

  test("fixed_length", () => {
    type Pair = readonly [bigint, { readonly labels: readonly [string] }];
    expectTypeOf<Expression.Structural.Value.FixedLength<Pair>>().toBeUnknown();
    expectTypeOf<
      Expression.Structural.Value.FixedLength<readonly []>
    >().toBeUnknown();
    expectTypeOf<
      Expression.Structural.Value.FixedLength<Expression.Structural.Value.Any>
    >().toBeUnknown();
    expectTypeOf<
      Expression.Structural.Value.FixedLength<readonly string[]>
    >().toBeNever();
    expectTypeOf<
      Expression.Structural.Value.FixedLength<Pair | readonly bigint[]>
    >().toBeNever();
    const labels: readonly string[] = ["a"];
    // @ts-expect-error A struct field needs a statically known length.
    Expression.Structural.struct({ labels });
    // @ts-expect-error A tuple member needs a statically known length.
    Expression.Structural.tuple([1n, labels]);
    // @ts-expect-error A nested field needs a statically known length.
    Expression.Structural.struct({ row: { pair: [1n, labels] } });
  });

  test("annotations", () => {
    const count = Expression.input("count", BigInt);
    const row = Expression.Structural.struct(
      { count, label: "x" },
      { count: Number },
    );
    expectTypeOf<Expression.Value.Type<typeof row>>().toEqualTypeOf<
      Type.Struct<{ readonly count: Type.PrimitiveNumber }>
    >();
    expectTypeOf<Expression.Value.Inputs<typeof row>>().toEqualTypeOf<{
      readonly count: Type.PrimitiveInteger;
    }>();
    const pair = Expression.Structural.tuple([1n, "x"], [Number, String]);
    expectTypeOf<Expression.Value.Type<typeof pair>>().toEqualTypeOf<
      Type.Tuple<readonly [Type.PrimitiveNumber, Type.PrimitiveString]>
    >();
    const unannotated = Expression.Structural.struct({ count: 1n });
    expectTypeOf<Expression.Value.Type<typeof unannotated>>().toEqualTypeOf<
      Type.Struct<{ readonly count: Type.PrimitiveInteger }>
    >();
    // @ts-expect-error An annotation that may be absent cannot decide the struct's type.
    Expression.Structural.struct({ count: 1n }, possiblyAbsent(String));
    // @ts-expect-error An annotation that may be absent cannot decide the tuple's type.
    Expression.Structural.tuple([1n], possiblyAbsent(String));
  });

  test("list_elements", () => {
    const count = Expression.input("count", BigInt);
    const rows = Expression.Structural.list({ count: BigInt }, [
      { count },
      { count: 0n },
    ]);
    expectTypeOf<Expression.Value.Type<typeof rows>>().toEqualTypeOf<
      Type.List<Row>
    >();
    expectTypeOf<Expression.Value.Inputs<typeof rows>>().toEqualTypeOf<{
      readonly count: Type.PrimitiveInteger;
    }>();
    const empty = Expression.Structural.list(BigInt, []);
    expectTypeOf(empty).toEqualTypeOf<
      Expression.Expression<Type.List<Type.PrimitiveInteger>, Inputs.Empty>
    >();
    // @ts-expect-error Values cannot widen the declared Integer element type.
    Expression.Structural.list(BigInt, [1]);
    // @ts-expect-error Extra structural fields must not disappear from the element descriptor.
    Expression.Structural.list({ count: BigInt }, [{ count: 1n, extra: true }]);
  });

  test("host_collections", () => {
    type Tags = Type.List<Type.PrimitiveString>;
    type Tag = Expression.Expression<
      Type.PrimitiveString,
      { readonly tag: Type.PrimitiveString }
    >;
    type Key = Expression.Expression<
      Type.PrimitiveInteger,
      { readonly key: Type.PrimitiveInteger }
    >;

    expectTypeOf<
      Expression.Structural.Value.Type<$Value.List<string>>
    >().toEqualTypeOf<Tags>();
    expectTypeOf<
      Expression.Structural.Value.Exact<Tags, $Value.List<string | Tag>>
    >().toEqualTypeOf<$Value.List<string | Tag>>();
    expectTypeOf<
      Expression.Structural.Value.Exact<Tags, $Value.List<bigint>>
    >().toEqualTypeOf<never>();
    // An expression inside a list or a dictionary still requires its inputs.
    expectTypeOf<
      Structural.Value.Requirements<
        Expression.Grammar,
        { readonly tags: $Value.List<string | Tag> }
      >
    >().toEqualTypeOf<{ readonly tag: Type.PrimitiveString }>();
    expectTypeOf<
      Structural.Value.Requirements<
        Expression.Grammar,
        $Value.Dict<Key, $Value.List<Tag>>
      >
    >().toEqualTypeOf<{
      readonly key: Type.PrimitiveInteger;
      readonly tag: Type.PrimitiveString;
    }>();
    expectTypeOf<
      // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty list requires no inputs
      Structural.Value.Requirements<Expression.Grammar, $Value.List<never>>
    >().toEqualTypeOf<Inputs.Empty>();
    expectTypeOf<
      Expression.Structural.Value.Exact<
        Type.Unknown,
        $Value.List<$Value.Opaque<"::core::uuid::Uuid", string>>
      >
    >().toEqualTypeOf<never>();
  });

  test("dictionary_entries", () => {
    const key = Expression.input("key", String);
    const count = Expression.input("count", BigInt);
    const byName = Expression.Structural.dict(String, BigInt, [[key, count]]);
    expectTypeOf<Expression.Value.Type<typeof byName>>().toEqualTypeOf<
      Type.Dict<Type.PrimitiveString, Type.PrimitiveInteger>
    >();
    expectTypeOf<Expression.Value.Inputs<typeof byName>>().toEqualTypeOf<{
      readonly key: Type.PrimitiveString;
      readonly count: Type.PrimitiveInteger;
    }>();
    const record = Expression.Structural.dict(
      String,
      { count: BigInt },
      { item: { count } },
    );
    expectTypeOf<Expression.Value.Type<typeof record>>().toEqualTypeOf<
      Type.Dict<Type.PrimitiveString, Row>
    >();
    expectTypeOf<Expression.Value.Inputs<typeof record>>().toEqualTypeOf<{
      readonly count: Type.PrimitiveInteger;
    }>();
    const empty = Expression.Structural.dict(BigInt, String, []);
    expectTypeOf(empty).toEqualTypeOf<
      Expression.Expression<
        Type.Dict<Type.PrimitiveInteger, Type.PrimitiveString>,
        Inputs.Empty
      >
    >();
    // @ts-expect-error A record supplies String keys, not Integer keys.
    Expression.Structural.dict(BigInt, String, { item: "x" });
    // @ts-expect-error Values cannot widen the declared key descriptor.
    Expression.Structural.dict(String, BigInt, [[1n, 1n]]);
    // @ts-expect-error Values cannot widen the declared value descriptor.
    Expression.Structural.dict(String, BigInt, { item: "x" });
    const extra = { item: { count: 1n, extra: true } };
    // @ts-expect-error Extra structural fields remain incompatible in dictionary values.
    Expression.Structural.dict(String, { count: BigInt }, extra);
  });

  test("nominal_members", () => {
    const item = TypeExpression.reference<
      Type.Opaque<"Item", Type.PrimitiveInteger>
    >(Result.getOrThrow(JExpr.Path.decodeResult("Item")));
    const id = Expression.input("id", item);
    const ids = Expression.Structural.list(item, [id]);
    const names = Expression.Structural.dict(item, String, [[id, "x"]]);
    expectTypeOf<Expression.Value.Type<typeof ids>>().toEqualTypeOf<
      Type.List<Type.Opaque<"Item", Type.PrimitiveInteger>>
    >();
    expectTypeOf<Expression.Value.Type<typeof names>>().toEqualTypeOf<
      Type.Dict<
        Type.Opaque<"Item", Type.PrimitiveInteger>,
        Type.PrimitiveString
      >
    >();
    // @ts-expect-error A representation value is not an opaque value.
    Expression.Structural.list(item, [1n]);
    // @ts-expect-error Opaque keys require matching handles too.
    Expression.Structural.dict(item, String, [[1n, "x"]]);
  });

  test("nested_collection", () => {
    const integers = TypeExpression.reference<Type.List<Type.PrimitiveInteger>>(
      Result.getOrThrow(
        JExpr.Path.decodeResult(
          "::kernel::type::List<::kernel::type::Integer>",
        ),
      ),
    );
    const nested = Expression.Structural.list(integers, [
      Expression.Structural.list(BigInt, [1n]),
    ]);
    expectTypeOf<Expression.Value.Type<typeof nested>>().toEqualTypeOf<
      Type.List<Type.List<Type.PrimitiveInteger>>
    >();
    // @ts-expect-error A nested host array is a tuple, not a list.
    Expression.Structural.list(integers, [[1n]]);
  });

  test("generic_definition", () => {
    const strings = emptyList(String);
    expectTypeOf<Expression.Value.Type<typeof strings>>().toEqualTypeOf<
      Type.List<Type.PrimitiveString>
    >();
    const count = shorthandInput("count", BigInt);
    expectTypeOf<Expression.Value.Inputs<typeof count>>().toEqualTypeOf<{
      readonly count: Type.PrimitiveInteger;
    }>();
  });
});
