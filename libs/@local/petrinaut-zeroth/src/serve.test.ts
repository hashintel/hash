import { expect, test } from "vitest";

import { defaultAllowedOrigins, parseServeArguments } from "./serve";

test("without arguments the default pages may connect", () => {
  expect(parseServeArguments([])).toEqual({
    allowedOrigins: defaultAllowedOrigins,
  });
});

test("--allow-origin adds a page origin, any number of times", () => {
  expect(
    parseServeArguments([
      "--allow-origin",
      "https://preview.example.org",
      "--allow-origin",
      "http://localhost:6006",
    ]).allowedOrigins,
  ).toEqual([
    ...defaultAllowedOrigins,
    "https://preview.example.org",
    "http://localhost:6006",
  ]);
});

test.each([
  [["--port", "1"], "Unknown argument --port."],
  [
    ["--allow-origin"],
    "--allow-origin takes an origin, such as https://example.org.",
  ],
  [
    ["--allow-origin", "https://example.org/page"],
    "--allow-origin takes an origin alone: https://example.org, not https://example.org/page.",
  ],
])("%j is refused", (argv, message) => {
  expect(() => parseServeArguments(argv)).toThrow(message);
});
