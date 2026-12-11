import { describe, expect, it } from "vitest";

import { validateEmailAddress } from "./email-address.js";

describe("validateEmailAddress", () => {
  it.each(["ada@hash.ai", "Ada.Lovelace+flows@mail.example.co.uk"])(
    "accepts %s",
    (address) => {
      expect(validateEmailAddress(address)).toBeUndefined();
    },
  );

  /* Each would add a recipient or a header, or isn't an address a mail server delivers to. */
  it.each([
    ["a list", "ada@hash.ai, grace@example.com"],
    ["a list without a space", "ada@hash.ai;grace@example.com"],
    ["a display name", "Ada <ada@hash.ai>"],
    ["an address in angle brackets", "<ada@hash.ai>"],
    ["a line break", "ada@hash.ai\r\nBcc: grace@example.com"],
    ["a space", "ada @hash.ai"],
    ["two @ signs", "ada@hash.ai@example.com"],
    ["no domain", "ada"],
    ["a domain without a dot", "ada@localhost"],
    ["nothing", ""],
    ["a leading local dot", ".ada@hash.ai"],
    ["a trailing local dot", "ada.@hash.ai"],
    ["two local dots in a row", "ada..lovelace@hash.ai"],
    ["a leading domain hyphen", "ada@-hash.ai"],
    ["a trailing domain hyphen", "ada@hash-.ai"],
    [
      "an address longer than a mail server takes",
      `${"a".repeat(250)}@hash.ai`,
    ],
  ])("rejects %s", (_, address) => {
    expect(validateEmailAddress(address)).toEqual(expect.any(String));
  });
});
