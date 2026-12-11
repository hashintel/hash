import { expect, test } from "@effect/vitest";
import { Effect, Exit, Option } from "effect";
import { describe } from "vitest";

import * as JExpr from "./index.js";

describe("compile", () => {
  test.each([
    ["integer_beyond_double", JExpr.integer(2n ** 64n), "18446744073709551616"],
    ["float_integral", JExpr.float(1), "1.0"],
    ["float_negative_zero", JExpr.float(-0), "-0.0"],
    ["float_exponent", JExpr.float(1e21), "1e+21"],
    ["literal_integral", JExpr.literal(1), "1"],
    ["literal_fraction", JExpr.literal(2.5), "2.5"],
  ] as const)("%s", (_, value, text) => {
    expect.hasAssertions();
    expect(JExpr.compile(value)).toBe(`{"#literal":${text}}`);
    expect(JExpr.make(value)).toStrictEqual(value);
  });

  test("dict_record", () => {
    expect.hasAssertions();
    const names = JExpr.dict({ "user.name": JExpr.literal("Alice") });
    expect(JExpr.compile(JExpr.make(names))).toBe(
      '{"#dict":{"user.name":{"#literal":"Alice"}}}',
    );
  });

  test("deep_nesting", () => {
    expect.hasAssertions();
    let value: JExpr.Expression = "x";
    for (let depth = 0; depth < 100_000; depth += 1) {
      value = JExpr.tuple(value);
    }

    expect(JExpr.compile(value)).toBe(
      `${'{"#tuple":['.repeat(100_000)}"x"${"]}".repeat(100_000)}`,
    );
  });

  test("missing_constructor_key", () => {
    expect.hasAssertions();
    // SAFETY: none, on purpose. The test needs a tree its type forbids, as a cast or an untyped caller can build.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the assertion is the point of the test
    const unknown = {} as JExpr.Expression;
    expect(() => JExpr.compile(JExpr.tuple(unknown))).toThrow(TypeError);
  });

  test("special_form_heads", () => {
    expect.hasAssertions();
    const integer = Option.getOrThrow(JExpr.Type.reference("Integer"));
    expect(JExpr.as("value", integer)[0]).toBe("::kernel::special_form::as");
    expect(JExpr.fn({ params: {}, body: "value" })[0]).toBe(
      "::kernel::special_form::fn",
    );
  });

  test("annotated_let", () => {
    expect.hasAssertions();
    const integer = Option.getOrThrow(JExpr.Type.reference("Integer"));
    expect(
      JExpr.compile(
        JExpr.let({ name: "x", type: integer }, JExpr.literal(1), "x"),
      ),
    ).toBe(
      '["::kernel::special_form::let","x","`Integer`",{"#literal":1},"x"]',
    );
  });

  test("inputs_document", () => {
    expect.hasAssertions();
    expect(JExpr.Inputs.compile({})).toBe("{}");
    const inputs = JExpr.Inputs.make({
      limit: { "#literal": { _tag: "Integer", value: (2n ** 64n).toString() } },
      threshold: { "#literal": { _tag: "Float", value: "1.0" } },
      tags: { "#list": [{ "#literal": "a" }] },
    });
    expect(JExpr.Inputs.compile(inputs)).toBe(
      '{"limit":{"#literal":18446744073709551616},"threshold":{"#literal":1.0},"tags":{"#list":[{"#literal":"a"}]}}',
    );
    // SAFETY: none, on purpose. The test needs an invalid value to verify that missing constructor keys throw.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the assertion is the point of the test
    const invalid = {} as JExpr.Value.Value;
    expect(() => JExpr.Inputs.compile({ bad: invalid })).toThrow(TypeError);
  });
});

describe("make", () => {
  test("dict_pairs", () => {
    expect.hasAssertions();
    const pairs = JExpr.dict([["user.name", JExpr.literal("Alice")]]);
    expect(JExpr.compile(JExpr.make(pairs))).toBe(
      '{"#dict":[["user.name",{"#literal":"Alice"}]]}',
    );
  });

  test("struct_field_names", () => {
    expect.hasAssertions();
    const person = JExpr.struct({ name: JExpr.literal("Alice") });
    expect(JExpr.compile(JExpr.make(person))).toBe(
      '{"#struct":{"name":{"#literal":"Alice"}}}',
    );

    const invalid = JExpr.struct({ "not an ident": JExpr.literal("x") });
    expect(Option.isNone(JExpr.makeOption(invalid))).toBe(true);
    expect(() => JExpr.make(invalid)).toThrow(/^Schema validation failed$/u);
  });

  test("excess_key", () => {
    expect.hasAssertions();
    const literal = { "#literal": "ok", extra: false };
    const value = JExpr.struct({ field: literal });
    expect(Option.isNone(JExpr.makeOption(value))).toBe(true);
    expect(
      Option.isSome(
        JExpr.makeOption(value, {
          parseOptions: { onExcessProperty: "ignore" },
        }),
      ),
    ).toBe(true);
  });

  test("labeled_argument", () => {
    expect.hasAssertions();
    const greeting = JExpr.call(
      "greet",
      "user",
      JExpr.label("style", JExpr.literal("formal")),
    );
    expect(JExpr.compile(JExpr.make(greeting))).toBe(
      '["greet","user",{":style":{"#literal":"formal"}}]',
    );

    const invalid = JExpr.call("greet", JExpr.label("not an ident", "x"));
    expect(Option.isNone(JExpr.makeOption(invalid))).toBe(true);
  });

  test("unpaired_surrogate", () => {
    expect.hasAssertions();
    const unpaired = "\uD83D";
    const paired = "\uD83D\uDE00";
    for (const [text, valid] of [
      [unpaired, false],
      [paired, true],
    ] as const) {
      const literal = JExpr.literal(text);
      expect(Option.isSome(JExpr.makeOption(literal))).toBe(valid);
      expect(Option.isSome(JExpr.makeOption(JExpr.call(text)))).toBe(valid);
      expect(
        Option.isSome(JExpr.makeOption(JExpr.dict({ [text]: literal }))),
      ).toBe(valid);
      expect(Option.isSome(JExpr.Inputs.makeOption({ [text]: literal }))).toBe(
        valid,
      );
    }
  });

  test("numeric_spelling", () => {
    expect.hasAssertions();
    expect(Option.isNone(JExpr.makeOption(JExpr.integer(1.5)))).toBe(true);
    expect(Option.isNone(JExpr.makeOption(JExpr.float(Number.NaN)))).toBe(true);
  });

  test("deep_nesting", () => {
    expect.hasAssertions();
    let value: JExpr.Expression = "x";
    for (let depth = 0; depth < 100_000; depth += 1) {
      value = JExpr.call("f", value);
    }

    expect(Option.isNone(JExpr.makeOption(value))).toBe(true);
    const exit = Effect.runSyncExit(JExpr.makeEffect(value));
    expect(Exit.hasFails(exit)).toBe(true);
    expect(Exit.hasDies(exit)).toBe(false);
  });
});
