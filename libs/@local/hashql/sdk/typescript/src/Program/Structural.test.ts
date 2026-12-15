/**
 * Runtime checks for structural normalization and constructor metadata forwarding.
 *
 * @module
 */
import { Result } from "effect";
import { describe, expect, test } from "vitest";

import * as JExpr from "../JExpr/index.js";
import * as TypeSyntax from "../JExpr/Type/index.js";
import * as $Value from "../Value.js";
import * as Expression from "./Expression.js";
import * as ProgramError from "./ProgramError.js";
import * as TypeExpression from "./TypeExpression.js";

import type * as Type from "../Type.js";

interface Dictionary extends Type.TypeConstructor {
  readonly arity: 2;
  readonly type: this["Target"] extends readonly [
    infer K extends Type.Any,
    infer V extends Type.Any,
  ]
    ? Type.Dict<K, V>
    : Type.Never;
}

const path = Result.getOrThrow(JExpr.Path.decodeResult("::kernel::type::Dict"));
const declaration = Result.getOrThrow(
  TypeExpression.constructor<Dictionary>(path, 2),
);
const dictionary = TypeExpression.Structural.constructor(declaration);

const compile = (definition: TypeExpression.TypeExpression.Any): string =>
  TypeSyntax.compile(Result.getOrThrow(TypeExpression.toType(definition)));

const emit = (value: Expression.Value.Any): string =>
  JExpr.compile(Result.getOrThrow(Expression.toJExpr(value)));

describe("structural_constructor", () => {
  test("mixed_arguments", () => {
    expect.hasAssertions();
    expect(compile(dictionary(String, { count: BigInt }))).toBe(
      "::`kernel`::`type`::`Dict`<::`kernel`::`type`::`String`, (`count`: ::`kernel`::`type`::`Integer`)>",
    );
  });

  test("forwarded_metadata", () => {
    expect.hasAssertions();
    const forwarded = new Proxy(declaration, { ownKeys: (): string[] => [] });
    const adapted = TypeExpression.Structural.constructor(forwarded);
    expect(adapted).toSatisfy(TypeExpression.isConstructor);
    expect(compile(adapted(String, Number))).toBe(
      "::`kernel`::`type`::`Dict`<::`kernel`::`type`::`String`, ::`kernel`::`type`::`Number`>",
    );
  });

  test("relocated_constructor", () => {
    expect.hasAssertions();
    const local = Result.getOrThrow(JExpr.Path.decodeResult("Dictionary"));
    const moved = Result.getOrThrow(TypeExpression.relocate(dictionary, local));
    expect(compile(moved(String, { count: BigInt }))).toBe(
      "`Dictionary`<::`kernel`::`type`::`String`, (`count`: ::`kernel`::`type`::`Integer`)>",
    );
    const second = Result.getOrThrow(
      TypeExpression.relocate(
        moved,
        Result.getOrThrow(JExpr.Path.decodeResult("Other")),
      ),
    );
    expect(compile(second(Boolean, Number))).toBe(
      "`Other`<::`kernel`::`type`::`Boolean`, ::`kernel`::`type`::`Number`>",
    );
    expect(compile(dictionary(String, Number))).toBe(
      "::`kernel`::`type`::`Dict`<::`kernel`::`type`::`String`, ::`kernel`::`type`::`Number`>",
    );
  });

  test("relocated_failure", () => {
    expect.hasAssertions();
    const invalid = dictionary(String, { "": Number });
    expect(TypeExpression.relocate(invalid, path)).toStrictEqual(
      invalid.syntax,
    );
  });

  test("invalid_nested_name", () => {
    expect.hasAssertions();
    const result = dictionary(String, { "": BigInt }).syntax;
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: { reason: { _tag: "InvalidBindingName", name: "" } },
    });
  });

  test("unspecialized_type", () => {
    expect.hasAssertions();
    // @ts-expect-error An unapplied constructor is not a type definition.
    const result = TypeExpression.Structural.type(declaration);
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: {
        reason: { _tag: "UnspecializedTypeConstructor" },
        message: "A generic type must be specialized before use",
      },
    });
  });

  test("unsupported_constructor", () => {
    expect.hasAssertions();
    // @ts-expect-error Date is outside the supported primitive shorthand.
    const result = TypeExpression.Structural.type(Date);
    expect(result).toMatchObject({
      _tag: "Failure",
      failure: {
        reason: { _tag: "UnsupportedTypeConstructor", name: "Date" },
        message: 'Unsupported primitive type constructor: "Date"',
      },
    });
  });

  test("invalid_field_name", () => {
    expect.hasAssertions();
    expect(TypeExpression.Structural.type({ "": Number })).toMatchObject({
      _tag: "Failure",
      failure: { reason: { _tag: "InvalidBindingName", name: "" } },
    });
    // A key is a name, and a name holds no backtick.
    expect(TypeExpression.Structural.type({ "`+`": Number })).toMatchObject({
      _tag: "Failure",
      failure: { reason: { _tag: "InvalidBindingName", name: "`+`" } },
    });
  });

  test("duplicate_field", () => {
    expect.hasAssertions();
    expect(
      TypeExpression.Structural.type({ "\u00E9": String, "e\u0301": BigInt }),
    ).toMatchObject({
      _tag: "Failure",
      failure: {
        reason: { _tag: "DuplicateStructField", name: "e\u0301" },
        message: 'Duplicate HashQL struct field: "e\u0301"',
      },
    });
    expect(
      TypeExpression.Structural.type({
        count: { "e\u0301": String, "\u00E9": BigInt },
      }),
    ).toMatchObject({
      _tag: "Failure",
      failure: { reason: { _tag: "DuplicateStructField", name: "\u00E9" } },
    });
    expect(
      dictionary(String, { "\u00E9": String, "e\u0301": BigInt }).syntax,
    ).toMatchObject({
      _tag: "Failure",
      failure: { reason: { _tag: "DuplicateStructField", name: "e\u0301" } },
    });
  });

  test.each([
    ["\u00E9", "e\u0301"],
    ["e\u0301", "\u00E9"],
  ])("canonical_duplicate_field_%#", (first, second) => {
    expect.hasAssertions();
    expect(
      TypeExpression.Structural.type({ [first]: String, [second]: BigInt }),
    ).toMatchObject({
      _tag: "Failure",
      failure: { reason: { _tag: "DuplicateStructField", name: second } },
    });
  });

  test("marker_key_record", () => {
    expect.hasAssertions();
    // A record that holds the marker key is a record, and the key is the name of a field.
    const key: TypeExpression.TypeId = "~hashql/TypeExpression";
    expect(
      compile(
        Result.getOrThrow(TypeExpression.Structural.type({ [key]: String })),
      ),
    ).toBe("(`~hashql/TypeExpression`: ::`kernel`::`type`::`String`)");
    expect(
      compile(
        Result.getOrThrow(
          TypeExpression.Structural.type({ field: { [key]: String } }),
        ),
      ),
    ).toBe(
      "(`field`: (`~hashql/TypeExpression`: ::`kernel`::`type`::`String`))",
    );
    // @ts-expect-error A record whose syntax field is a number is not a type definition.
    const bad = TypeExpression.Structural.type({ [key]: String, syntax: 1 });
    expect(Result.isFailure(bad)).toBe(true);
  });

  test("dynamic_arity", () => {
    expect.hasAssertions();
    const dynamic = TypeExpression.Structural.constructor(
      Result.getOrThrow(
        TypeExpression.constructor<Type.TypeConstructor>(path, 2),
      ),
    );
    expect(dynamic(String).syntax).toMatchObject({
      _tag: "Failure",
      failure: {
        reason: { _tag: "TypeArgumentCountMismatch", expected: 2, received: 1 },
      },
    });
  });
});

describe("structural_values", () => {
  test("record_and_tuple", () => {
    expect.hasAssertions();
    expect(
      emit(Expression.Structural.struct({ name: "Ada", pair: [1n, true] })),
    ).toBe(
      '{"#struct":{"`name`":{"#literal":"Ada"},"`pair`":{"#tuple":[{"#literal":1},{"#literal":true}]}}}',
    );
    expect(emit(Expression.Structural.tuple([1n, "x"]))).toBe(
      '{"#tuple":[{"#literal":1},{"#literal":"x"}]}',
    );
    expect(emit(Expression.Structural.struct({}))).toBe('{"#struct":{}}');
    expect(emit(Expression.Structural.tuple([]))).toBe('{"#tuple":[]}');
  });

  test("empty_collection_types", () => {
    expect.hasAssertions();
    expect(emit(Expression.Structural.list(BigInt, []))).toBe(
      '{"#list":[],"#type":"::`kernel`::`type`::`List`<::`kernel`::`type`::`Integer`>"}',
    );
    expect(emit(Expression.Structural.dict(String, BigInt, {}))).toBe(
      '{"#dict":[],"#type":"::`kernel`::`type`::`Dict`<::`kernel`::`type`::`String`, ::`kernel`::`type`::`Integer`>"}',
    );
    expect(emit(Expression.Structural.dict(BigInt, String, []))).toBe(
      '{"#dict":[],"#type":"::`kernel`::`type`::`Dict`<::`kernel`::`type`::`Integer`, ::`kernel`::`type`::`String`>"}',
    );
  });

  test("nested_collections", () => {
    expect.hasAssertions();
    const rows = Expression.Structural.list({ name: String }, [
      { name: "Ada" },
    ]);
    const counts = Expression.Structural.dict(String, BigInt, { total: 1n });
    const record = Expression.Structural.struct({ rows, counts });
    const syntax = Result.getOrThrow(Expression.toJExpr(record));
    expect(syntax).toMatchObject({
      "#struct": {
        "`rows`": {
          "#list": [{ "#struct": { "`name`": { "#literal": "Ada" } } }],
          "#type":
            "::`kernel`::`type`::`List`<(`name`: ::`kernel`::`type`::`String`)>",
        },
        "`counts`": {
          "#type":
            "::`kernel`::`type`::`Dict`<::`kernel`::`type`::`String`, ::`kernel`::`type`::`Integer`>",
        },
      },
    });
    expect(
      emit(Expression.Structural.list([BigInt, String], [[1n, "x"]])),
    ).toBe(
      '{"#list":[{"#tuple":[{"#literal":1},{"#literal":"x"}]}],"#type":"::`kernel`::`type`::`List`<(::`kernel`::`type`::`Integer`, ::`kernel`::`type`::`String`)>"}',
    );
  });

  test("host_collections", () => {
    expect.hasAssertions();
    const key = Expression.input("key", BigInt);
    const tags = new $Value.List(["a", Expression.input("tag", String)]);
    const scores = new $Value.Dict([[key, new $Value.List([0.5])]]);

    expect(emit(Expression.Structural.struct({ tags, scores }))).toBe(
      '{"#struct":{"`tags`":{"#list":[{"#literal":"a"},["::kernel::special_form::input","`tag`","::`kernel`::`type`::`String`"]]},"`scores`":{"#dict":[[["::kernel::special_form::input","`key`","::`kernel`::`type`::`Integer`"],{"#list":[{"#literal":0.5}]}]]}}}',
    );
    expect(emit(Expression.Structural.tuple([[tags]]))).toMatch(
      /^\{"#tuple":\[\{"#tuple":\[\{"#list":\[\{"#literal":"a"\},/u,
    );
    expect(emit(Expression.Structural.tuple([new $Value.Dict([])]))).toBe(
      '{"#tuple":[{"#dict":[]}]}',
    );
  });

  test("host_opaque", () => {
    expect.hasAssertions();
    const id = new $Value.Opaque("::core::uuid::Uuid", "00000000");

    expect(Expression.Structural.isValue(new $Value.List([id]))).toBe(false);
    // @ts-expect-error An opaque value is no member of a list.
    const refused = Expression.Structural.tuple([new $Value.List([id])]);

    expect(
      Result.getOrThrow(Result.flip(Expression.toJExpr(refused))).reason._tag,
    ).toBe("InvalidExpression");
  });

  test("dictionary_key_forms", () => {
    expect.hasAssertions();
    const key = Expression.input("key", BigInt);
    const keyed = Expression.Structural.dict(BigInt, String, [[key, "value"]]);
    expect(emit(keyed)).toBe(
      '{"#dict":[[["::kernel::special_form::input","`key`","::`kernel`::`type`::`Integer`"],{"#literal":"value"}]],"#type":"::`kernel`::`type`::`Dict`<::`kernel`::`type`::`Integer`, ::`kernel`::`type`::`String`>"}',
    );
    const record = Expression.Structural.dict(String, String, {
      "::path": "value",
      "not an identifier": "other",
      ["__proto__"]: "safe",
    });
    expect(emit(record)).toBe(
      '{"#dict":[[{"#literal":"::path"},{"#literal":"value"}],[{"#literal":"not an identifier"},{"#literal":"other"}],[{"#literal":"__proto__"},{"#literal":"safe"}]],"#type":"::`kernel`::`type`::`Dict`<::`kernel`::`type`::`String`, ::`kernel`::`type`::`String`>"}',
    );
  });

  test("failed_values", () => {
    expect.hasAssertions();
    const bad = Expression.number(Number.NaN);
    const failure = Result.getOrThrow(Result.flip(Expression.toJExpr(bad)));
    for (const expression of [
      Expression.Structural.struct({ bad }),
      Expression.Structural.tuple([bad]),
      Expression.Structural.list(Number, [bad]),
      Expression.Structural.dict(Number, String, [[bad, "x"]]),
      Expression.Structural.dict(String, Number, { bad }),
    ]) {
      expect(
        Result.getOrThrow(Result.flip(Expression.toJExpr(expression))),
      ).toBe(failure);
    }
  });

  test("failed_definitions", () => {
    expect.hasAssertions();
    const invalid = dictionary(String, { "": String });
    const failure = Result.getOrThrow(Result.flip(invalid.syntax));
    for (const expression of [
      Expression.Structural.list(invalid, []),
      Expression.Structural.dict(invalid, String, []),
      Expression.Structural.dict(String, invalid, []),
    ]) {
      expect(
        Result.getOrThrow(Result.flip(Expression.toJExpr(expression))),
      ).toBe(failure);
    }
  });

  test("unchecked_definition", () => {
    expect.hasAssertions();
    const unchecked = TypeExpression.fromType<Type.PrimitiveInteger>({
      _tag: "Struct",
      members: [[{ value: "first name" }, { _tag: "Infer" }]],
    });
    for (const expression of [
      Expression.Structural.list(unchecked, []),
      Expression.Structural.dict(unchecked, String, []),
      Expression.Structural.dict(String, unchecked, []),
    ]) {
      expect(
        Result.getOrThrow(Result.flip(Expression.toJExpr(expression))).reason
          ._tag,
      ).toBe("InvalidExpression");
    }
  });

  test("marker_key_record", () => {
    expect.hasAssertions();
    const key: Expression.TypeId = "~hashql/Expression";
    // The record `struct` is called with is a record, whose key is the name of a field.
    expect(emit(Expression.Structural.struct({ [key]: 1n }))).toBe(
      '{"#struct":{"`~hashql/Expression`":{"#literal":1}}}',
    );
    for (const expression of [
      Expression.Structural.struct({ field: { [key]: 1n } }),
      Expression.Structural.tuple([{ [key]: 1n }]),
    ]) {
      expect(
        Result.getOrThrow(Result.flip(Expression.toJExpr(expression))).reason
          ._tag,
      ).toBe("InvalidExpression");
    }
  });

  test("annotations", () => {
    expect.hasAssertions();
    expect(
      emit(Expression.Structural.struct({ count: 1n }, { count: Number })),
    ).toBe(
      '{"#struct":{"`count`":{"#literal":1}},"#type":"(`count`: ::`kernel`::`type`::`Number`)"}',
    );
    expect(emit(Expression.Structural.tuple([1n, "x"], [Number, String]))).toBe(
      '{"#tuple":[{"#literal":1},{"#literal":"x"}],"#type":"(::`kernel`::`type`::`Number`, ::`kernel`::`type`::`String`)"}',
    );
  });

  test("duplicate_field", () => {
    expect.hasAssertions();
    expect(
      Result.getOrThrow(
        Result.flip(
          Expression.toJExpr(
            Expression.Structural.struct({ "\u00E9": 1n, "e\u0301": 2n }),
          ),
        ),
      ).reason,
    ).toStrictEqual(
      ProgramError.Reason.make({
        _tag: "DuplicateStructField",
        name: "e\u0301",
      }),
    );
  });

  test.each([
    ["\u00E9", "e\u0301"],
    ["e\u0301", "\u00E9"],
  ])("canonical_duplicate_field_%#", (first, second) => {
    expect.hasAssertions();
    expect(
      Result.getOrThrow(
        Result.flip(
          Expression.toJExpr(
            Expression.Structural.struct({ [first]: 1n, [second]: 2n }),
          ),
        ),
      ).reason,
    ).toStrictEqual(
      ProgramError.Reason.make({ _tag: "DuplicateStructField", name: second }),
    );
  });

  test("invalid_field_and_literal", () => {
    expect.hasAssertions();
    for (const expression of [
      Expression.Structural.struct({ "": true }),
      Expression.Structural.tuple([Number.NaN]),
      Expression.Structural.list(Number, [Number.NaN]),
      Expression.Structural.dict(String, Number, { bad: Number.NaN }),
    ]) {
      expect(
        Result.getOrThrow(Result.flip(Expression.toJExpr(expression))).reason
          ._tag,
      ).toBe("InvalidExpression");
    }
  });

  test("cyclic_value", () => {
    expect.hasAssertions();
    const members: Expression.Structural.Value.Any[] = [];
    const tuple: readonly [Expression.Structural.Value.Any] = [members];
    members.push(tuple);
    const record: Record<string, Expression.Structural.Value.Any> = {};
    record["self"] = [1n, { record }];

    for (const expression of [
      Expression.Structural.tuple(tuple),
      Expression.Structural.struct(record),
    ]) {
      expect(
        Result.getOrThrow(Result.flip(Expression.toJExpr(expression))).reason
          ._tag,
      ).toBe("InvalidExpression");
    }

    const definition: Record<string, TypeExpression.Structural.Value.Any> = {};
    definition["self"] = definition;
    expect(
      Result.getOrThrow(
        Result.flip(
          TypeExpression.toType(TypeExpression.Structural.struct(definition)),
        ),
      ).reason._tag,
    ).toBe("InvalidExpression");
  });

  test("shared_member", () => {
    expect.hasAssertions();
    const shared = [1n] as const;
    expect(
      emit(Expression.Structural.struct({ pair: [shared, [shared]] })),
    ).toBe(
      '{"#struct":{"`pair`":{"#tuple":[{"#tuple":[{"#literal":1}]},{"#tuple":[{"#tuple":[{"#literal":1}]}]}]}}}',
    );
    expect(Expression.Structural.isValue([shared, [shared]])).toBe(true);
  });
});

describe("structural_guards", () => {
  test("records_and_tuples", () => {
    expect.hasAssertions();
    expect(TypeExpression.Structural.isValue({ name: String })).toBe(true);
    expect(TypeExpression.Structural.isValue([BigInt, String])).toBe(true);
    expect(TypeExpression.Structural.isValue(Object.create(null))).toBe(true);
    expect(
      Expression.Structural.isValue({ name: "Ada", location: [1, 2] }),
    ).toBe(true);
    expect(Expression.Structural.isValue(Object.create(null))).toBe(true);
  });

  test("host_instances", () => {
    expect.hasAssertions();
    expect(TypeExpression.Structural.isValue(new Map())).toBe(false);
    expect(Expression.Structural.isValue(new Map([["a", 1n]]))).toBe(false);
    expect(Expression.Structural.isValue(new Set(["a"]))).toBe(false);
    expect(Expression.Structural.isValue({ nested: new Map() })).toBe(false);
  });

  test("host_collections", () => {
    expect.hasAssertions();
    expect(Expression.Structural.isValue(new $Value.List(["a"]))).toBe(true);
    expect(Expression.Structural.isValue(new $Value.List([new Map()]))).toBe(
      false,
    );
    expect(TypeExpression.Structural.isValue(new $Value.List([String]))).toBe(
      false,
    );
  });

  test("cyclic_value", () => {
    expect.hasAssertions();
    const tuple: Expression.Structural.Value.Any[] = [];
    tuple.push([tuple]);
    const record: Record<string, Expression.Structural.Value.Any> = {};
    record["self"] = [1n, { record }];
    expect(Expression.Structural.isValue(tuple)).toBe(false);
    expect(Expression.Structural.isValue(record)).toBe(false);
  });
});
