/**
 * Runtime checks for building values and encoding a program's inputs.
 *
 * @module
 */
import { Result } from "effect";
import { describe, expect, test } from "vitest";

import * as JExpr from "../JExpr/index.js";
import * as $Value from "../Value.js";
import * as Expression from "./Expression.js";
import { program } from "./index.js";
import * as Prelude from "./Prelude.js";
import * as Value from "./Value.js";

import type * as Type from "../Type.js";

const { List, Dict } = Prelude.builtin.types;

const emit = (value: Value.Value.Any): string =>
  JExpr.compile(Result.getOrThrow(Value.toJExpr(value)));

const reason = (value: Value.Value.Any): string =>
  Result.getOrThrow(Result.flip(Value.toJExpr(value))).reason._tag;

describe("structural", () => {
  test("primitives", () => {
    expect.hasAssertions();
    const { value } = Value.Structural;
    expect(emit(value<Type.PrimitiveInteger>()(2n ** 64n))).toBe(
      '{"#literal":18446744073709551616}',
    );
    expect(emit(value<Type.PrimitiveNumber>()(1))).toBe('{"#literal":1.0}');
    expect(emit(value<Type.PrimitiveString>()("a"))).toBe('{"#literal":"a"}');
    expect(emit(value<Type.PrimitiveNull>()(null))).toBe('{"#literal":null}');
  });

  test("struct_and_tuple", () => {
    expect.hasAssertions();
    expect(
      emit(Value.Structural.struct({ name: "Ada", at: [0.5, true] })),
    ).toBe(
      '{"#struct":{"`name`":{"#literal":"Ada"},"`at`":{"#tuple":[{"#literal":0.5},{"#literal":true}]}}}',
    );
    expect(
      emit(Value.Structural.struct({ count: 1n }, { count: Number })),
    ).toBe('{"#struct":{"`count`":{"#literal":1}}}');
  });

  test("list_and_dict", () => {
    expect.hasAssertions();
    expect(emit(Value.Structural.list(BigInt, [1n, 2n]))).toBe(
      '{"#list":[{"#literal":1},{"#literal":2}]}',
    );
    expect(emit(Value.Structural.dict(BigInt, String, [[1n, "one"]]))).toBe(
      '{"#dict":[[{"#literal":1},{"#literal":"one"}]]}',
    );
    expect(
      emit(Value.Structural.dict(String, BigInt, { "first item": 1n })),
    ).toBe('{"#dict":[[{"#literal":"first item"},{"#literal":1}]]}');
  });

  test("host_collections", () => {
    expect.hasAssertions();

    const tags = new $Value.List(["a", "b"]);
    const scores = new $Value.Dict([[{ left: 1n }, new $Value.List([0.5])]]);

    expect(emit(Value.Structural.struct({ tags, scores }))).toBe(
      '{"#struct":{"`tags`":{"#list":[{"#literal":"a"},{"#literal":"b"}]},"`scores`":{"#dict":[[{"#struct":{"`left`":{"#literal":1}}},{"#list":[{"#literal":0.5}]}]]}}}',
    );
    expect(emit(Value.Structural.list(List(String), [tags]))).toBe(
      '{"#list":[{"#list":[{"#literal":"a"},{"#literal":"b"}]}]}',
    );
    expect(emit(Value.Structural.tuple([new $Value.Dict([])]))).toBe(
      '{"#tuple":[{"#dict":[]}]}',
    );
    expect(Value.Structural.isValue(new $Value.List([tags]))).toBe(true);
    expect(Value.Structural.isValue(new $Value.List([new Map()]))).toBe(false);
  });

  test("host_opaque", () => {
    expect.hasAssertions();

    const id = new $Value.Opaque("::core::uuid::Uuid", "00000000");

    expect(Value.Structural.isValue(id)).toBe(false);
    expect(Value.Structural.isValue(new $Value.List([id]))).toBe(false);
    // @ts-expect-error An opaque value is no member of a struct.
    expect(reason(Value.Structural.struct({ id }))).toBe("InvalidExpression");
    expect(
      // @ts-expect-error An opaque value is no member of a list.
      reason(Value.Structural.tuple([new $Value.List([id])])),
    ).toBe("InvalidExpression");
  });

  test("host_pointer", () => {
    expect.hasAssertions();

    const pointer = new $Value.Pointer(0);

    expect(Value.Structural.isValue(pointer)).toBe(false);
    // @ts-expect-error A pointer is no member of a tuple.
    expect(reason(Value.Structural.tuple([pointer, null]))).toBe(
      "InvalidExpression",
    );
  });

  test("cyclic_host_list", () => {
    expect.hasAssertions();

    // oxlint-disable-next-line typescript/no-restricted-types -- a list that holds itself has no element type
    const members: unknown[] = [];
    const list = new $Value.List(members);
    members.push(list);

    expect(Value.Structural.isValue(list)).toBe(false);
    // @ts-expect-error A list of unknown members is no value.
    expect(reason(Value.Structural.tuple([list]))).toBe("InvalidExpression");
  });

  test("tuple_positions", () => {
    expect.hasAssertions();
    const point: readonly [bigint] = Object.assign([42n] as const, {
      note: "memo",
    });
    expect(emit(Value.Structural.value<Type.Unknown>()(point))).toBe(
      '{"#tuple":[{"#literal":42}]}',
    );
  });

  test("value_reuse", () => {
    expect.hasAssertions();
    const tags = Value.Structural.list(String, ["a"]);
    expect(emit(Value.Structural.struct({ tags }))).toBe(
      '{"#struct":{"`tags`":{"#list":[{"#literal":"a"}]}}}',
    );
  });

  test("quoted_key", () => {
    expect.hasAssertions();
    // A key is a name, and a name holds no backtick.
    expect(reason(Value.Structural.struct({ "`+`": null }))).toBe(
      "InvalidExpression",
    );
    expect(
      Result.getOrThrow(
        Value.toJExpr(Value.Structural.struct({ "+": 1n, "a.b": 2n })),
      ),
    ).toStrictEqual({
      "#struct": {
        "`+`": { "#literal": { _tag: "Integer", value: "1" } },
        "`a.b`": { "#literal": { _tag: "Integer", value: "2" } },
      },
    });
  });

  test("invalid_values", () => {
    expect.hasAssertions();
    expect(reason(Value.Structural.tuple([Number.NaN]))).toBe(
      "InvalidExpression",
    );
    expect(reason(Value.Structural.struct({ "not a name": null }))).toBe(
      "InvalidExpression",
    );
    expect(
      reason(Value.Structural.struct({ "\u00E9": null, "e\u0301": null })),
    ).toBe("DuplicateStructField");
    expect(
      // @ts-expect-error A Map has no value shape.
      reason(Value.Structural.value<Type.Unknown>()(new Map())),
    ).toBe("InvalidExpression");
    expect(
      // @ts-expect-error `undefined` has no value shape, at any depth.
      reason(Value.Structural.tuple([[undefined]])),
    ).toBe("InvalidExpression");
  });

  test("failure_propagation", () => {
    expect.hasAssertions();
    const bad = Value.Structural.tuple([Number.NaN]);
    const failure = Result.getOrThrow(Result.flip(Value.toJExpr(bad)));
    for (const value of [
      Value.Structural.struct({ bad }),
      Value.Structural.tuple([1n, bad]),
      Value.Structural.dict(String, [Number], { bad }),
    ]) {
      expect(Result.getOrThrow(Result.flip(Value.toJExpr(value)))).toBe(
        failure,
      );
    }
  });

  test("failed_definitions", () => {
    expect.hasAssertions();
    const invalid = Dict(String, { "": String });
    const failure = Result.getOrThrow(Result.flip(invalid.syntax));
    for (const value of [
      Value.Structural.list(invalid, []),
      Value.Structural.dict(invalid, String, []),
      Value.Structural.struct({}, { field: invalid }),
    ]) {
      expect(Result.getOrThrow(Result.flip(Value.toJExpr(value)))).toBe(
        failure,
      );
    }
  });

  test("deep_nesting", () => {
    expect.hasAssertions();
    let value: Value.Structural.Value.Any = null;
    for (let depth = 0; depth < 20_000; depth += 1) {
      value = [value];
    }

    expect(
      Result.isSuccess(
        Value.toJExpr(Value.Structural.value<Type.Unknown>()(value)),
      ),
    ).toBe(true);
    expect(Value.Structural.isValue(value)).toBe(true);
  });
});

describe("inputs", () => {
  const query = program(
    Expression.Structural.tuple([
      Expression.input("limit", BigInt, 10n),
      Expression.input("tags", List(String)),
      Expression.input("scores", Dict(String, Number)),
    ]),
  );

  test("document", () => {
    expect.hasAssertions();
    const inputs = Result.getOrThrow(
      Value.inputs(query, {
        tags: Value.Structural.list(String, ["a"]),
        scores: Value.Structural.dict(String, Number, { alpha: 0.5 }),
      }),
    );
    expect(JExpr.Inputs.make(inputs)).toStrictEqual({
      tags: { "#list": [{ "#literal": "a" }] },
      scores: {
        "#dict": [
          [
            { "#literal": "alpha" },
            { "#literal": { _tag: "Float", value: "0.5" } },
          ],
        ],
      },
    });
    expect(JExpr.Inputs.compile(inputs)).toBe(
      '{"tags":{"#list":[{"#literal":"a"}]},"scores":{"#dict":[[{"#literal":"alpha"},{"#literal":0.5}]]}}',
    );
  });

  test("host_collections", () => {
    expect.hasAssertions();

    const inputs = Result.getOrThrow(
      Value.inputs(query, {
        tags: new $Value.List(["a"]),
        scores: new $Value.Dict([["alpha", 0.5]]),
      }),
    );

    expect(JExpr.Inputs.compile(inputs)).toBe(
      '{"tags":{"#list":[{"#literal":"a"}]},"scores":{"#dict":[[{"#literal":"alpha"},{"#literal":0.5}]]}}',
    );
  });

  test("failed_value", () => {
    expect.hasAssertions();
    const tags = Value.Structural.list(String, ["a"]);
    const bad = Value.Structural.dict(String, Number, { alpha: Number.NaN });
    expect(
      Result.getOrThrow(Result.flip(Value.inputs(query, { tags, scores: bad })))
        .reason._tag,
    ).toBe("InvalidExpression");
  });

  test("input_names", () => {
    expect.hasAssertions();
    const names = program(
      Expression.Structural.tuple([
        Expression.input("+", BigInt),
        Expression.input("e\u0301", BigInt),
      ]),
    );
    const inputs = Value.inputs(names, { "+": 1n, "e\u0301": 2n });
    expect(JExpr.Inputs.compile(Result.getOrThrow(inputs))).toBe(
      '{"+":{"#literal":1},"\u00E9":{"#literal":2}}',
    );
  });

  test("duplicate_name", () => {
    expect.hasAssertions();
    const aliases = program(
      Expression.Structural.tuple([
        Expression.input("\u00E9", BigInt),
        Expression.input("e\u0301", BigInt),
      ]),
    );
    const failure = Result.flip(
      Value.inputs(aliases, { "\u00E9": 1n, "e\u0301": 2n }),
    );
    expect(Result.getOrThrow(failure).reason).toMatchObject({
      _tag: "DuplicateInputName",
      name: "e\u0301",
    });
  });

  test("unpaired_surrogate", () => {
    expect.hasAssertions();
    const text = program(Expression.input("text", String));
    const failure = Result.flip(Value.inputs(text, { text: "\uD83D" }));
    expect(Result.getOrThrow(failure).reason._tag).toBe("InvalidExpression");
  });

  test("plain_record", () => {
    expect.hasAssertions();
    const labelled = program(Expression.input("text", String));
    class Carrier {
      readonly text = "present";
    }
    const failure = Result.flip(Value.inputs(labelled, new Carrier()));
    expect(Result.getOrThrow(failure).reason._tag).toBe("InvalidExpression");
  });

  test("invalid_name", () => {
    expect.hasAssertions();
    const anonymous = program(Expression.input("ok", BigInt));
    const failure = Result.flip(
      // @ts-expect-error The program has no input of that name.
      Value.inputs(anonymous, { ok: 1n, "not a name": 1n }),
    );
    expect(Result.getOrThrow(failure).reason._tag).toBe("InvalidExpression");
  });
});
