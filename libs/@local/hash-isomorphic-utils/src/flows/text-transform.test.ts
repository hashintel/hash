import { describe, expect, it } from "vitest";

import { transformText } from "./text-transform.js";

describe("transformText", () => {
  it.each([
    ["ka@hash.ai", "hash.ai"],
    [" Ka@HASH.ai \n", "hash.ai"],
    ["ada@mail.eu.example.com", "mail.eu.example.com"],
  ])("gives the lowercase domain of %j", (text, domain) => {
    expect(transformText(text, { operation: "extractEmailDomain" })).toBe(
      domain,
    );
  });

  /* What counts as one email address is `validateEmailAddress`'s to test. */
  it.each(["hello", "Ka <ka@hash.ai>"])(
    "gives no domain for %j, which isn't one email address",
    (text) => {
      expect(
        transformText(text, { operation: "extractEmailDomain" }),
      ).toBeUndefined();
    },
  );

  it("keeps the first or last part around every occurrence of a literal separator", () => {
    const text = "a.b|c.d|e";

    expect(
      transformText(text, {
        operation: "split",
        separator: "|",
        part: "first",
      }),
    ).toBe("a.b");
    expect(
      transformText(text, { operation: "split", separator: "|", part: "last" }),
    ).toBe("e");
    /* Not a pattern: "." matches only a dot. */
    expect(
      transformText("a.b", {
        operation: "split",
        separator: ".",
        part: "last",
      }),
    ).toBe("b");
    expect(
      transformText("a, b, c", {
        operation: "split",
        separator: ", ",
        part: "last",
      }),
    ).toBe("c");
  });

  it("gives the whole text when the separator doesn't occur", () => {
    expect(
      transformText(" no separator ", {
        operation: "split",
        separator: "@",
        part: "last",
      }),
    ).toBe(" no separator ");
  });

  it("gives nothing when the part kept is empty", () => {
    expect(
      transformText("ka@", {
        operation: "split",
        separator: "@",
        part: "last",
      }),
    ).toBeUndefined();
    expect(
      transformText("@hash.ai", {
        operation: "split",
        separator: "@",
        part: "first",
      }),
    ).toBeUndefined();
  });

  it("trims and changes case, giving nothing for an empty result", () => {
    expect(transformText("  Ada Lovelace \t", { operation: "trim" })).toBe(
      "Ada Lovelace",
    );
    expect(transformText(" \n\t ", { operation: "trim" })).toBeUndefined();
    expect(transformText(" HASH.ai ", { operation: "lowercase" })).toBe(
      " hash.ai ",
    );
    expect(transformText("straße", { operation: "uppercase" })).toBe("STRASSE");
    expect(transformText("", { operation: "uppercase" })).toBeUndefined();
  });
});
