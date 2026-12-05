import { describe, expect, it } from "vitest";

import { encodeToken, encodeTokenSource } from "./encode-token";

describe("encodeToken", () => {
  it("reads back what the codec coerced the values to", () => {
    const { layout, bytes, decoded } = encodeToken(
      [
        { id: "active", type: "boolean" },
        { id: "amount", type: "real" },
        { id: "count", type: "integer" },
      ],
      { active: true, amount: 1.25, count: 2.7 },
    );

    expect(decoded).toEqual({ active: true, amount: 1.25, count: 3 });
    // Two f64 fields first, then the boolean, padded to a multiple of eight.
    expect(layout.fields.map((field) => field.element.id)).toEqual([
      "amount",
      "count",
      "active",
    ]);
    expect(bytes).toHaveLength(24);
  });

  it("stores a string as an id into its pool", () => {
    const { bytes, decoded } = encodeToken([{ id: "label", type: "string" }], {
      label: "alpha",
    });

    expect(decoded).toEqual({ label: "alpha" });
    // Id 0 is the empty string every pool starts with.
    expect(new DataView(bytes.buffer).getBigUint64(0, true)).toBe(1n);
  });

  it("gives a dimension the token leaves out the default of its type", () => {
    const { decoded } = encodeToken([{ id: "count", type: "integer" }], {});

    expect(decoded).toEqual({ count: 0 });
  });

  it("refuses two dimensions of one id", () => {
    expect(() =>
      encodeToken(
        [
          { id: "a", type: "real" },
          { id: "b", type: "boolean" },
          { id: "a", type: "integer" },
        ],
        { a: 2.7 },
      ),
    ).toThrow('Two dimensions have the ID "a". Give each an ID of its own.');
  });
});

describe("encodeTokenSource", () => {
  const dimensions = [{ id: "count", type: "integer" }] as const;

  it("encodes the object the source evaluates to", () => {
    const encoding = encodeTokenSource(dimensions, "{ count: 2 + 2 } // four");

    expect(encoding).toMatchObject({ decoded: { count: 4 } });
  });

  it.each(["", "{ count: ", "{ count: 1 ] }"])(
    "says in one sentence of its own that the source %j does not parse",
    (source) => {
      expect(encodeTokenSource(dimensions, source)).toEqual({
        error: "The token is not valid JavaScript yet.",
      });
    },
  );

  it("reports what the source throws when it runs", () => {
    expect(encodeTokenSource(dimensions, "{ count: JSON.parse('{') }")).toEqual(
      { error: expect.stringContaining("JSON") },
    );
  });

  it("reports a source that is not an object", () => {
    expect(encodeTokenSource(dimensions, "42")).toEqual({
      error: "The token must be an object, such as { amount: 1.25 }",
    });
  });

  it("reports a value the codec cannot coerce", () => {
    const encoding = encodeTokenSource(dimensions, '{ count: "many" }');

    expect(encoding).toEqual({ error: expect.stringContaining("token.count") });
  });
});
