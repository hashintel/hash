import { describe, expect, it } from "vitest";

import { transformText } from "./text-transform.js";

describe("transformText", () => {
  it.each([
    ["ka@hash.ai", "hash.ai"],
    [" Ka@HASH.ai \n", "hash.ai"],
    ["ada@mail.eu.example.com", "mail.eu.example.com"],
    ["Ka <ka@HASH.ai>", "hash.ai"],
    ['"Lovelace, Ada" <ada@mail.example.co.uk>', "mail.example.co.uk"],
    ['"Ada \\"A, L\\" Lovelace"<ada@example.com>', "example.com"],
    ["<ka@hash.ai>", "hash.ai"],
    ["  Ka  <  ka@hash.ai >\n", "hash.ai"],
    ["mailto:ka@hash.ai", "hash.ai"],
    ["MAILTO:ka@Mail.HASH.ai?subject=Hello", "mail.hash.ai"],
  ])("gives the lowercase domain of %j", (text, domain) => {
    expect(transformText(text, { operation: "extractEmailDomain" })).toBe(
      domain,
    );
  });

  /* What counts as one email address is `validateEmailAddress`'s to test. */
  it.each([
    "hello",
    "ka@localhost",
    "Ka <ka@hash>",
    "Ka <not an address>",
    "<>",
    "<ka@hash.ai",
    "Ka <ka@hash.ai> and more",
    "mailto:",
    "ka@hash.ai, ada@example.com",
    "Ka <ka@hash.ai>, Ada <ada@example.com>",
    "ka@hash.ai, Ada <ada@example.com>",
    "ka@hash.ai; Ada <ada@example.com>",
    '"Ka", Ada <ada@example.com>',
    "<ka@hash.ai> <ada@example.com>",
    "mailto:ka@hash.ai,ada@example.com",
    "Bcc <ka@hash.ai\r\nBcc: ada@example.com>",
  ])("gives no domain for %j, which isn't one email address", (text) => {
    expect(
      transformText(text, { operation: "extractEmailDomain" }),
    ).toBeUndefined();
  });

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
