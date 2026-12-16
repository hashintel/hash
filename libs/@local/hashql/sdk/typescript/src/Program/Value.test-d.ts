/**
 * Static checks for values: which host values each type takes, and how inputs take their types from the program.
 *
 * @module
 */
import { describe, expectTypeOf, test } from "vitest";

import * as $Value from "../Value.js";
import * as Expression from "./Expression.js";
import { program } from "./index.js";
import * as Namespace from "./Namespace.js";
import * as Prelude from "./Prelude.js";
import * as Value from "./Value.js";

import type * as Type from "../Type.js";
import type { Program } from "./index.js";
import type * as Structural from "./Structural.js";

const { List } = Prelude.builtin.types;
const { Uuid } = Namespace.modules(Prelude.builtin).core.uuid.types;

type Uuid = Type.Opaque<"::core::uuid::Uuid", Type.PrimitiveString>;

const query = program(
  Expression.Structural.tuple([
    Expression.input("limit", BigInt, 10n),
    Expression.input("tags", List(String)),
  ]),
);

type Flag = Type.Union<readonly [Type.PrimitiveString, Type.PrimitiveNull]>;
type Row = Type.Struct<{ readonly count: Type.PrimitiveInteger }>;
type Named = Type.Struct<{ readonly name: Type.PrimitiveString }>;
type Nested = Type.Struct<{ readonly inner: Named }>;

const either = <A, B>(first: A, _second: B): A | B => first;

const labelled = (
  name: string,
): Program<
  Type.PrimitiveString,
  Readonly<Record<string, Type.PrimitiveString>>
> => program(Expression.input(name, String));

describe("host", () => {
  test("primitives", () => {
    expectTypeOf<Value.Structural.Value<Type.PrimitiveInteger>>().toEqualTypeOf<
      bigint | Value.Value<Type.PrimitiveInteger>
    >();
    expectTypeOf<Value.Structural.Value<Type.PrimitiveNumber>>().toEqualTypeOf<
      number | Value.Value<Type.PrimitiveNumber>
    >();
  });

  test("opaque", () => {
    expectTypeOf<Value.Structural.Value<Uuid>>().toEqualTypeOf<
      Value.Value<Uuid>
    >();
  });

  test("union", () => {
    expectTypeOf(Value.Structural.value<Flag>()("x")).toEqualTypeOf<
      Value.Value<Flag>
    >();
    expectTypeOf(Value.Structural.value<Flag>()(null)).toEqualTypeOf<
      Value.Value<Flag>
    >();
    // @ts-expect-error A Boolean is no member of the union.
    Value.Structural.value<Flag>()(true);
    expectTypeOf(
      Value.Structural.value<Flag>()(either<string, null>("x", null)),
    ).toEqualTypeOf<Value.Value<Flag>>();
    expectTypeOf(
      Value.Structural.value<
        Type.Struct<{
          readonly label: Flag;
          readonly count: Type.PrimitiveInteger;
        }>
      >()({ label: null, count: 1n }),
    ).toEqualTypeOf<
      Value.Value<
        Type.Struct<{
          readonly label: Flag;
          readonly count: Type.PrimitiveInteger;
        }>
      >
    >();
  });

  test("exact", () => {
    const row = Value.Structural.value<Row>();
    expectTypeOf(row({ count: 1n })).toEqualTypeOf<Value.Value<Row>>();
    // @ts-expect-error Extra fields must not disappear from the value's type.
    row({ count: 1n, extra: true });
    // @ts-expect-error The list's members are strings.
    Value.Structural.list(String, [1n]);
  });

  test("exact_alternatives", () => {
    const named = { name: "x" };
    expectTypeOf(
      Value.Structural.value<Nested>()({ inner: either(named, named) }),
    ).toEqualTypeOf<Value.Value<Nested>>();
    const extra = either(named, { name: "x", extra: true });
    // @ts-expect-error One alternative carries a field the descriptor lacks.
    Value.Structural.value<Nested>()({ inner: extra });
    const missing = either(named, { count: 1n });
    // @ts-expect-error One alternative lacks the field `name`.
    Value.Structural.list({ inner: { name: String } }, [{ inner: missing }]);
  });

  test("exact_containers", () => {
    const named = [{ name: "x" }];
    const extra = [{ name: "x", extra: true }];
    expectTypeOf(
      Value.Structural.list({ name: String }, either(named, named)),
    ).toEqualTypeOf<Value.Value<Type.List<Named>>>();
    // @ts-expect-error One alternative's members carry a field the definition lacks.
    Value.Structural.list({ name: String }, either(named, extra));
    const pair = ["k", { name: "x" }] as const;
    const extraPair = ["k", { name: "x", extra: true }] as const;
    Value.Structural.dict(String, { name: String }, [either(pair, pair)]);
    // @ts-expect-error One alternative of the entry carries a field the definition lacks.
    Value.Structural.dict(String, { name: String }, [either(pair, extraPair)]);
  });

  test("interface_record", () => {
    interface Customer {
      readonly name: string;
    }
    const customer: Customer = { name: "Ada" };
    expectTypeOf(Value.Structural.value<Named>()(customer)).toEqualTypeOf<
      Value.Value<Named>
    >();
    interface Wider extends Customer {
      readonly count: bigint;
    }
    const wider: Wider = { name: "Ada", count: 1n };
    // @ts-expect-error The interface carries a field the descriptor lacks.
    Value.Structural.value<Named>()(wider);
  });

  test("unknown_shorthand", () => {
    expectTypeOf(
      Value.Structural.value<Type.Unknown>()({ at: [1n] }),
    ).toEqualTypeOf<Value.Value<Type.Unknown>>();
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Unknown, Date>
    >().toEqualTypeOf<never>();
  });

  test("erased_shorthand", () => {
    type Erased = Value.Structural.Value.Any;
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Unknown, Erased>
    >().toEqualTypeOf<Erased>();
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Unknown, readonly [Erased]>
    >().toEqualTypeOf<readonly [Erased]>();
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Unknown, readonly [Erased | Date]>
    >().toEqualTypeOf<never>();
  });

  test("recursive_shorthand", () => {
    type Json =
      | string
      | bigint
      | boolean
      | null
      | readonly Json[]
      | { readonly [key: string]: Json };
    const json: Json = ["a", { nested: [null] }];
    expectTypeOf(Value.Structural.value<Type.Unknown>()(json)).toEqualTypeOf<
      Value.Value<Type.Unknown>
    >();
    expectTypeOf(
      Value.Structural.value<Type.Unknown>()({ at: [json] }),
    ).toEqualTypeOf<Value.Value<Type.Unknown>>();
  });

  test("host_collections", () => {
    type Tags = Type.List<Type.PrimitiveString>;
    type Mixed = Type.List<
      Type.Union<[Type.PrimitiveInteger, Type.PrimitiveString]>
    >;
    type Scores = Type.Dict<
      Type.Struct<{ readonly left: Type.PrimitiveInteger }>,
      Type.Union<[Type.PrimitiveBoolean, Type.PrimitiveNull]>
    >;
    type Rows = Type.List<Type.Tuple<[Type.PrimitiveInteger, Tags]>>;

    // What a program of each type evaluates to is a value of that type.
    expectTypeOf<
      Value.Structural.Value.Exact<Tags, $Value.Value<Tags>>
    >().toEqualTypeOf<$Value.List<string>>();
    expectTypeOf<
      Value.Structural.Value.Exact<Mixed, $Value.Value<Mixed>>
    >().toEqualTypeOf<$Value.List<bigint | string>>();
    expectTypeOf<
      Value.Structural.Value.Exact<Scores, $Value.Value<Scores>>
    >().toEqualTypeOf<$Value.Value<Scores>>();
    expectTypeOf<
      Value.Structural.Value.Exact<Rows, $Value.Value<Rows>>
    >().toEqualTypeOf<$Value.Value<Rows>>();
    expectTypeOf<
      Value.Structural.Value.Exact<Type.List<Type.Unknown>, $Value.List<bigint>>
    >().toEqualTypeOf<$Value.List<bigint>>();

    expectTypeOf<
      Value.Structural.Value.Exact<Tags, $Value.List<bigint>>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<
        Type.List<Named>,
        $Value.List<{ readonly name: string; readonly extra: boolean }>
      >
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<
        Scores,
        $Value.Dict<{ readonly left: bigint }, string>
      >
    >().toEqualTypeOf<never>();
    // The type grammar takes neither.
    expectTypeOf<$Value.List<string>>().toExtend<Value.Structural.Value.Any>();
    expectTypeOf<$Value.List<string>>().not.toExtend<Structural.Definition>();
    // A record with the members of the class is a struct, and an array is a tuple.
    expectTypeOf<
      Value.Structural.Value.Exact<Tags, { readonly members: readonly ["a"] }>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<Tags, readonly ["a"]>
    >().toEqualTypeOf<never>();
  });

  test("host_collection_members", () => {
    const tags = new $Value.List(["a"]);

    expectTypeOf(Value.Structural.struct({ tags })).toEqualTypeOf<
      Value.Value<
        Type.Struct<{ readonly tags: Type.List<Type.PrimitiveString> }>
      >
    >();
    expectTypeOf(Value.Structural.list(List(String), [tags])).toEqualTypeOf<
      Value.Value<Type.List<Type.List<Type.PrimitiveString>>>
    >();
    // @ts-expect-error A member of a list is a tuple of a fixed length.
    Value.Structural.struct({ rows: new $Value.List<string[]>([]) });
  });

  test("host_opaque", () => {
    type Id = $Value.Opaque<"::core::uuid::Uuid", string>;

    expectTypeOf<
      Value.Structural.Value.Exact<Uuid, Id>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Unknown, Id>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Unknown, $Value.List<Id>>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<
        Type.Unknown,
        $Value.Dict<string, readonly [Id]>
      >
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Unknown, { readonly id: Id }>
    >().toEqualTypeOf<never>();
  });

  test("host_pointer", () => {
    type Identity = Type.Function<[Type.PrimitiveString], Type.PrimitiveString>;

    expectTypeOf<
      Value.Structural.Value.Exact<Identity, $Value.Value<Identity>>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Unknown, $Value.Pointer>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<
        Type.Unknown,
        $Value.List<readonly [$Value.Pointer, null]>
      >
    >().toEqualTypeOf<never>();
  });

  test("recursive_host_collections", () => {
    interface Tree {
      readonly _tag: "Struct";
      readonly fields: {
        readonly label: Type.PrimitiveString;
        readonly children: Type.List<Tree>;
      };
    }
    interface Labelled {
      readonly label: string;
      readonly children: $Value.List<Labelled>;
    }
    interface Numbered {
      readonly label: bigint;
      readonly children: $Value.List<Numbered>;
    }

    expectTypeOf<
      Value.Structural.Value.Exact<Tree, $Value.Value<Tree>>
    >().toEqualTypeOf<$Value.Value<Tree>>();
    expectTypeOf<
      Value.Structural.Value.Exact<Tree, Labelled>
    >().toEqualTypeOf<Labelled>();
    expectTypeOf<
      Value.Structural.Value.Exact<Tree, Numbered>
    >().toEqualTypeOf<never>();
  });

  test("annotation", () => {
    expectTypeOf(
      Value.Structural.struct({ count: 1n }, { count: Number }),
    ).toEqualTypeOf<
      Value.Value<Type.Struct<{ readonly count: Type.PrimitiveNumber }>>
    >();
  });
});

describe("inputs", () => {
  test("list_from_input", () => {
    expectTypeOf<Value.Inputs<Program.Inputs<typeof query>>>().toEqualTypeOf<{
      readonly limit?: Value.Structural.Value<Type.PrimitiveInteger>;
      readonly tags: Value.Structural.Value<Type.List<Type.PrimitiveString>>;
    }>();
    Value.inputs(query, { tags: Value.Structural.list(String, ["a"]) });
    Value.inputs(query, { limit: 1n, tags: Value.Structural.list(String, []) });
    // @ts-expect-error The list's members are integers.
    Value.inputs(query, { tags: Value.Structural.list(BigInt, [1n]) });
    // @ts-expect-error `tags` has no default.
    Value.inputs(query, { limit: 1n });
  });

  test("exact_input", () => {
    const empty = program(Expression.input("row", {}));
    // @ts-expect-error An Integer is not the empty struct.
    Value.inputs(empty, { row: 17n });
    const record = program(Expression.input("row", { name: String }));
    expectTypeOf<Value.Inputs<Program.Inputs<typeof record>>>().toEqualTypeOf<{
      readonly row: Value.Structural.Value<Named>;
    }>();
    const widened = { name: "ok", count: 42 };
    // @ts-expect-error Extra fields must not disappear from the input's type.
    Value.inputs(record, { row: widened });
    const named = { row: { name: "ok" } };
    Value.inputs(record, either(named, named));
    // @ts-expect-error One alternative's row carries a field the input lacks.
    Value.inputs(record, either(named, { row: widened }));
    // @ts-expect-error One alternative carries an input the program lacks.
    Value.inputs(record, either(named, { ...named, spare: "x" }));
  });

  test("primitive_carrier", () => {
    const empty = program(Expression.input("row", {}));
    const carried: Value.Inputs<Program.Inputs<typeof empty>> = { row: {} };
    expectTypeOf(Value.inputs(empty, carried)).toEqualTypeOf(
      Value.inputs(query, { tags: Value.Structural.list(String, []) }),
    );
    // @ts-expect-error A primitive is no struct, not even the empty one.
    const primitive: Value.Inputs<Program.Inputs<typeof empty>> = { row: 17n };
    Value.inputs(empty, primitive);
  });

  test("interface_input", () => {
    interface Customer {
      readonly name: string;
    }
    const customer: Customer = { name: "Ada" };
    const record = program(Expression.input("row", { name: String }));
    expectTypeOf<Value.Inputs<Program.Inputs<typeof record>>>().toEqualTypeOf<{
      readonly row: Value.Structural.Value<Named>;
    }>();
    Value.inputs(record, { row: customer });
  });

  test("widened_name", () => {
    const widened = labelled("label");
    expectTypeOf<
      string extends keyof Program.Inputs<typeof widened> ? true : false
    >().toEqualTypeOf<true>();
    // @ts-expect-error A name typed `string` names no input TypeScript can require.
    Value.inputs(widened, {});
  });

  test("erased_tuple", () => {
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Tuple.Any, readonly []>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      Value.Structural.Value.Exact<Type.Tuple.Any, readonly ["x"]>
    >().toEqualTypeOf<never>();
    const fixed = program(Expression.input("point", [String]));
    Value.inputs(fixed, { point: ["x"] });
  });

  test("program_union", () => {
    const choice = either(
      program(Expression.input("count", BigInt)),
      program(Expression.input("label", String)),
    );
    expectTypeOf<Value.Inputs<Program.Inputs<typeof choice>>>().toEqualTypeOf<{
      readonly count: Value.Structural.Value<Type.PrimitiveInteger>;
      readonly label: Value.Structural.Value<Type.PrimitiveString>;
    }>();
    Value.inputs(choice, { count: 1n, label: "x" });
    // @ts-expect-error A union of programs requires every member's inputs.
    Value.inputs(choice, { count: 1n });
  });

  test("built_value", () => {
    const strings = Value.Structural.list(String, ["a"]);
    expectTypeOf(strings).toEqualTypeOf<
      Value.Value<Type.List<Type.PrimitiveString>>
    >();
    Value.inputs(query, { tags: strings });
  });

  test("host_list_input", () => {
    expectTypeOf(
      Value.inputs(query, { tags: new $Value.List(["a"]) }),
    ).toBeObject();
    expectTypeOf(
      // @ts-expect-error `tags` is a list of strings.
      Value.inputs(query, { tags: new $Value.List([1n]) }),
    ).toBeObject();
    // @ts-expect-error A list is no array.
    expectTypeOf(Value.inputs(query, { tags: ["a"] })).toBeObject();
  });

  test("opaque_input", () => {
    const lookup = program(Expression.input("id", Uuid));
    expectTypeOf<Value.Inputs<Program.Inputs<typeof lookup>>>().toEqualTypeOf<{
      readonly id: Value.Structural.Value<Uuid>;
    }>();
    // @ts-expect-error No host value fits an opaque type.
    Value.inputs(lookup, { id: "00000000-0000-0000-0000-000000000000" });
    Value.inputs(lookup, {
      // @ts-expect-error What a program evaluates an opaque type to is no input.
      id: new $Value.Opaque("::core::uuid::Uuid", "00000000"),
    });
  });
});
