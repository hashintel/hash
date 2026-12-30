import { expect, test } from "vitest";

import { createFormattedValueParts } from "./data-types.js";

test.each([
  ["$", "USD", "$100 USD"],
  ["$", "CAD", "$100 CAD"],
  ["", "AED", "100 AED"],
  ["kr\u00a0", "SEK", "kr\u00a0100 SEK"],
  ["", "%", "100%"],
  ["", "XYZ", "100XYZ"],
  ["$", " USD", "$100 USD"],
])("formats a value with labels '%s' and '%s'", (left, right, expected) => {
  const parts = createFormattedValueParts({
    inner: "100",
    schema: { label: { left, right } },
  });
  expect(parts.map(({ text }) => text).join("")).toBe(expected);
});
