import { Result } from "effect";
import { describe, expect, test } from "vitest";

import * as Value from "../Value.js";
import { decode, exact } from "./wire.js";

import type { Schema } from "effect";

const text = (value: string): string => `{"value":${value},"advisories":[]}`;

/** Decodes a value from the text the endpoint sends, as a run does for an answer with an integer past 2^53. */
const decodeText = (value: string): ReturnType<typeof decode> =>
  Result.flatMap(exact(text(value)), decode);

const integer = (value: number): Schema.Json => ({
  Integer: { value, width: 128 },
});

describe("decode", () => {
  // Each text is what the Graph API serializes for the value, taken from its own encoder.
  test.each([
    ["unit", '"Unit"', null],
    ["true", '{"Integer":{"value":1,"width":1}}', true],
    ["false", '{"Integer":{"value":0,"width":1}}', false],
    ["zero", '{"Integer":{"value":0,"width":128}}', 0n],
    ["negative", '{"Integer":{"value":-42,"width":128}}', -42n],
    [
      "safe_integer",
      '{"Integer":{"value":9007199254740991,"width":128}}',
      2n ** 53n - 1n,
    ],
    ["number", '{"Number":1.5}', 1.5],
    ["integral_number", '{"Number":2.0}', 2],
    ["negative_zero", '{"Number":-0.0}', -0],
    ["large_number", '{"Number":1e+300}', 1e300],
    ["infinity", '{"Number":"inf"}', Number.POSITIVE_INFINITY],
    ["negative_infinity", '{"Number":"-inf"}', Number.NEGATIVE_INFINITY],
    ["nan", '{"Number":"nan"}', Number.NaN],
    [
      "string",
      String.raw`{"String":"a \"quoted\" é 😀 \n line"}`,
      'a "quoted" é 😀 \n line',
    ],
    [
      "opaque",
      '{"Opaque":["::core::uuid::Uuid",{"String":"id"}]}',
      new Value.Opaque("::core::uuid::Uuid", "id"),
    ],
    [
      "struct",
      '{"Struct":[["count",{"Integer":{"value":1,"width":128}}],["full name",{"String":"x"}]]}',
      { count: 1n, "full name": "x" },
    ],
    ["empty_struct", '{"Struct":[]}', {}],
    ["pointer", '{"Pointer":3}', new Value.Pointer(3)],
    [
      "function",
      '{"Tuple":[{"Pointer":0},"Unit"]}',
      [new Value.Pointer(0), null],
    ],
    [
      "tuple",
      '{"Tuple":[{"Integer":{"value":1,"width":128}},{"String":"x"}]}',
      [1n, "x"],
    ],
    [
      "list",
      '{"List":[{"Integer":{"value":1,"width":128}},{"Integer":{"value":2,"width":128}}]}',
      new Value.List([1n, 2n]),
    ],
    ["empty_list", '{"List":[]}', new Value.List([])],
    [
      "dict",
      '{"Dict":[[{"String":"alpha"},{"Integer":{"value":1,"width":128}}],[{"String":"beta"},{"Integer":{"value":2,"width":128}}]]}',
      new Value.Dict([
        ["alpha", 1n],
        ["beta", 2n],
      ]),
    ],
    [
      "struct_key",
      '{"Dict":[[{"Struct":[["left",{"Integer":{"value":1,"width":128}}]]},{"Tuple":[{"String":"p"},"Unit"]}]]}',
      new Value.Dict([[{ left: 1n }, ["p", null]]]),
    ],
    ["empty_dict", '{"Dict":[]}', new Value.Dict([])],
  ])("%s", (_, sent, expected) => {
    expect.hasAssertions();
    // oxlint-disable-next-line typescript/no-unsafe-argument -- the text is JSON
    expect(Result.getOrThrow(decode(JSON.parse(sent)))).toStrictEqual(expected);
  });

  test("field_named_proto", () => {
    expect.hasAssertions();

    expect(decode({ Struct: [["__proto__", integer(1)]] })).toStrictEqual(
      Result.succeed(Object.fromEntries([["__proto__", 1n]])),
    );
  });

  test.each([
    ["pointer_text", { Pointer: "3" }],
    ["negative_pointer", { Pointer: -1 }],
    ["fractional_pointer", { Pointer: 1.5 }],
    ["unknown_kind", { Set: [] }],
    ["bare_value", 1],
    ["two_kinds", { String: "a", Number: 1 }],
    ["no_kind", {}],
    ["integer_width", { Integer: { value: 1, width: 64 } }],
    ["boolean_value", { Integer: { value: 2, width: 1 } }],
    ["fractional_integer", { Integer: { value: 1.5, width: 128 } }],
    ["number_text", { Number: "infinity" }],
    ["opaque_name", { Opaque: [1, { String: "a" }] }],
    ["struct_field", { Struct: [[1, { String: "a" }]] }],
    ["dict_entry", { Dict: [[{ String: "a" }]] }],
    ["nested", { List: [{ Tuple: [{ Set: [] }] }] }],
  ] satisfies [string, Schema.Json][])("malformed_%s", (_, wire) => {
    expect.hasAssertions();
    expect(Result.getOrThrow(Result.flip(decode(wire)))).toMatchObject({
      _tag: "Malformed",
    });
  });

  test("deep_nesting", () => {
    expect.hasAssertions();

    let wire: Schema.Json = "Unit";
    for (let depth = 0; depth < 100_000; depth += 1) {
      wire = { List: [wire] };
    }

    expect(Value.isList(Result.getOrThrow(decode(wire)))).toBe(true);
  });
});

describe("exact", () => {
  test("rounded_integer", () => {
    expect.hasAssertions();

    const sent = '{"Integer":{"value":9007199254740993,"width":128}}';

    // oxlint-disable-next-line typescript/no-unsafe-argument -- the text is JSON
    expect(decode(JSON.parse(sent))).toStrictEqual(
      Result.fail({ _tag: "Inexact" }),
    );
    expect(Result.getOrThrow(decodeText(sent))).toBe(2n ** 53n + 1n);
  });

  test.each([
    [
      "maximum",
      '{"Integer":{"value":170141183460469231731687303715884105727,"width":128}}',
      2n ** 127n - 1n,
    ],
    [
      "minimum",
      '{"Integer":{"value":-170141183460469231731687303715884105728,"width":128}}',
      -(2n ** 127n),
    ],
  ])("%s", (_, sent, expected) => {
    expect.hasAssertions();
    expect(Result.getOrThrow(decodeText(sent))).toBe(expected);
  });

  test("only_integers", () => {
    expect.hasAssertions();

    // A number past 2^53 is no integer of HashQL, and a string that reads like one stays a string.
    const sent = String.raw`{"Tuple":[{"Number":9007199254740993},{"String":"\"Integer\":{\"value\":9007199254740993,"},{"Integer":{"value":9007199254740993,"width":128}}]}`;

    expect(Result.getOrThrow(decodeText(sent))).toStrictEqual([
      9_007_199_254_740_992,
      '"Integer":{"value":9007199254740993,',
      2n ** 53n + 1n,
    ]);
  });

  test("invalid_text", () => {
    expect.hasAssertions();
    expect(Result.getOrThrow(Result.flip(exact('{"value":')))).toMatchObject({
      _tag: "Malformed",
    });
  });

  test("missing_value", () => {
    expect.hasAssertions();
    expect(Result.getOrThrow(Result.flip(exact("{}")))).toMatchObject({
      _tag: "Malformed",
    });
  });
});
