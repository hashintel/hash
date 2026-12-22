import { expect, it, test } from "@effect/vitest";
import { Arbitrary, Option, Result } from "effect";
import { describe } from "vitest";

import * as Ident from "./Ident.js";

describe("roundtrip", () => {
  it.prop("identifier_grammar", [Ident.arbitrary()], ([ident]) => {
    expect.hasAssertions();

    const compiled = Ident.compile(ident.output);
    const decoded = Ident.decodeResult(compiled).pipe(Result.getOrThrow);

    expect(decoded).toStrictEqual(ident.output);
  });

  it.prop(
    "identifier_schema",
    [Arbitrary.schema(Ident.SchemaFromSelf)],
    ([ident]) => {
      expect.hasAssertions();

      const compiled = Ident.compile(ident);
      const decoded = Ident.decodeResult(compiled).pipe(Result.getOrThrow);

      // Schema generation includes null-prototype records. The codec preserves their fields.
      expect(decoded).toStrictEqual({ ...ident });
    },
  );
});

describe("identifier_grammar", () => {
  test.each(["cafe\u0301", "\u037E", "\u1FEF", "\u{1D15F}"])(
    "source_spelling_%j",
    (name) => {
      expect.hasAssertions();
      const value = Result.getOrThrow(Ident.decodeResult(`\`${name}\``));
      expect(value.value).toBe(name);
      expect(
        Result.getOrThrow(Ident.decodeResult(Ident.compile(value))),
      ).toStrictEqual(value);
      expect(Ident.make(value)).toStrictEqual(value);
    },
  );

  test("canonical_name", () => {
    expect.hasAssertions();
    const precomposed = Ident.make({ value: "\u00E9" });
    const combining = Ident.make({ value: "e\u0301" });
    expect(Ident.name(combining)).toBe(Ident.name(precomposed));
    expect(Ident.name(combining)).toBe("\u00E9");
    expect(combining.value).toBe("e\u0301");
  });

  test.each(["\u2118", "abc", "+", "let"])("bare_and_quoted_%j", (name) => {
    expect.hasAssertions();
    expect(Result.getOrThrow(Ident.parse(name))).toStrictEqual({ value: name });
    expect(Result.getOrThrow(Ident.parse(`\`${name}\``))).toStrictEqual({
      value: name,
    });
    expect(Ident.compile({ value: name })).toBe(`\`${name}\``);
  });

  test.each([
    "`//`",
    "`+//`",
    "`_`",
    "`1a`",
    "`a.b`",
    "`a::b`",
    "`a-b`",
    "`HTTP://EXAMPLE.COM/`",
    "`https://[::1]/`",
    "`https://example.com/a::b/`",
    "`https://example.com/o%27connor/`",
  ])("quoted_%j", (source) => {
    expect.hasAssertions();
    const parsed = Result.getOrThrow(Ident.decodeResult(source));
    expect(parsed).toStrictEqual({ value: source.slice(1, -1) });
    expect(Ident.compile(parsed)).toBe(source);
  });

  test.each([
    "/",
    "+/",
    "->",
    "<=>",
    "!",
    "?",
    "|",
    "&",
    ".",
    "[]",
    "\u2190",
    "\u2603",
    "+\u2190",
    "\u{1D15F}",
  ])("bare_operator_%j", (source) => {
    expect.hasAssertions();
    const parsed = Result.getOrThrow(Ident.decodeResult(source));
    expect(parsed).toStrictEqual({ value: source });
    expect(Ident.compile(parsed)).toBe(`\`${source}\``);
  });

  test.each([
    "",
    "_",
    "//",
    "+//",
    "1a",
    "a.b",
    "a-b",
    "..",
    ".+",
    "+.",
    "[",
    "]",
    "[ ]",
    "[][]",
    "\u037E",
    "\u1FEF",
    "\u20AC",
    "\u2039",
    "!!!\u{1F3FC}",
    "+\u2118",
    "``",
    "`a b`",
    "`a\u00A0b`",
    "`a\u2028b`",
    "`a\u0000b`",
    "`a\u200Bb`",
    "`a\uE000b`",
    "`a\u0378b`",
    "`a`b`",
    "`abc",
    "`https://example.com/o'connor/`",
    "\uD800",
    "`\uD800`",
  ])("invalid_%j", (source) => {
    expect.hasAssertions();
    expect(Result.isFailure(Ident.parse(source))).toBe(true);
  });

  test.each(["", "`+`", "a b", "o'connor", "a\u200Bb", "\uD800"])(
    "invalid_name_%j",
    (value) => {
      expect.hasAssertions();
      expect(Option.isNone(Ident.makeOption({ value }))).toBe(true);
      expect(Result.isFailure(Ident.makeResult({ value }))).toBe(true);
    },
  );

  test.each(["_", "+", "let", "1a", "a.b", "https://example.com/"])(
    "name_%j",
    (value) => {
      expect.hasAssertions();
      expect(Result.getOrThrow(Ident.makeResult({ value }))).toStrictEqual({
        value,
      });
    },
  );
});
