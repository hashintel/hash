import { describe, expect, test } from "vitest";

import { exactHttpOrigin, parseCorsAllowedOrigins } from "./cors-origins";

const variable = "EXAMPLE_ALLOWED_ORIGINS";
const withWildcards = { variable, wildcards: true };
const exactOnly = { variable, wildcards: false };

describe("parseCorsAllowedOrigins", () => {
  test("grants no cross-origin access when configuration is absent or blank", () => {
    expect(parseCorsAllowedOrigins(undefined, exactOnly)).toEqual([]);
    expect(parseCorsAllowedOrigins("   ", exactOnly)).toEqual([]);
  });

  test("normalizes and deduplicates exact HTTP origins", () => {
    expect(
      parseCorsAllowedOrigins(
        " https://app.example.com/, HTTPS://PREVIEW.EXAMPLE.COM:443, https://app.example.com ",
        exactOnly,
      ),
    ).toEqual(["https://app.example.com", "https://preview.example.com"]);
  });

  test.each([
    ",https://app.example.com",
    "https://app.example.com,",
    "https://app.example.com,,https://preview.example.com",
  ])("rejects an empty comma-separated entry in %s", (value) => {
    expect(() => parseCorsAllowedOrigins(value, withWildcards)).toThrow(
      variable,
    );
  });

  test.each([
    "ftp://app.example.com",
    "https://user:secret@app.example.com",
    "https://@app.example.com",
    "https://app.example.com/path",
    "https://app.example.com/a/..",
    "https://app.example.com?",
    "https://app.example.com?preview=true",
    "https://app.example.com#",
    "https://app.example.com#preview",
    "not-an-origin",
    "https:example.com",
    "https:///example.com",
    String.raw`https:\example.com`,
    String.raw`https:\\example.com`,
  ])("rejects malformed or broader-than-origin entry %s", (value) => {
    expect(() => parseCorsAllowedOrigins(value, withWildcards)).toThrow(
      `${variable} must contain only comma-separated exact HTTP(S) origins`,
    );
    expect(exactHttpOrigin(value)).toBeUndefined();
  });

  test("accepts one leading wildcard label in front of a domain, where the list allows wildcards", () => {
    const value =
      "https://*.stage.example.com, HTTPS://*.Stage.Example.com:443, https://*.preview.example.com:8443, https://*.example.com";
    expect(parseCorsAllowedOrigins(value, withWildcards)).toEqual([
      "https://*.stage.example.com",
      "https://*.preview.example.com:8443",
      "https://*.example.com",
    ]);
    expect(() => parseCorsAllowedOrigins(value, exactOnly)).toThrow(
      `${variable} must contain only comma-separated exact HTTP(S) origins`,
    );
  });

  test.each([
    "https://*",
    "https://*.com",
    "https://preview-*.example.com",
    "https://*.*.example.com",
    "https://app.*.example.com",
    "https://**.example.com",
  ])(
    "rejects wildcard entry %s that is not one leading label before a domain",
    (value) => {
      expect(() => parseCorsAllowedOrigins(value, withWildcards)).toThrow(
        variable,
      );
    },
  );
});

describe("exactHttpOrigin", () => {
  test("names an origin, without a trailing slash, and nothing more", () => {
    expect(exactHttpOrigin("https://api.hash.ai/")).toBe("https://api.hash.ai");
    expect(exactHttpOrigin("http://[::1]:5001")).toBe("http://[::1]:5001");
    expect(exactHttpOrigin("https://*.hash.ai")).toBeUndefined();
    expect(exactHttpOrigin("https://*.hash.ai", { wildcards: true })).toBe(
      "https://*.hash.ai",
    );
  });
});
