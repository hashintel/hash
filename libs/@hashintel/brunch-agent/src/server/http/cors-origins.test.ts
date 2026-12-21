import { expect, test } from "vitest";

import { exactHttpOrigin, parseCorsAllowedOrigins } from "./cors-origins";

test("an exact origin is canonicalized as the URL standard writes it", () => {
  expect(exactHttpOrigin("https://App.Example.com/")).toBe(
    "https://app.example.com",
  );
  expect(exactHttpOrigin("http://localhost:3000")).toBe(
    "http://localhost:3000",
  );
  expect(exactHttpOrigin("https://example.com:443")).toBe(
    "https://example.com",
  );
  expect(exactHttpOrigin("http://[::1]:4321")).toBe("http://[::1]:4321");
});

test("anything more or less than an origin, or a form URL parsing forgives, is not one", () => {
  for (const value of [
    "",
    "example.com",
    "ftp://example.com",
    "https://example.com/path",
    "https://example.com?query",
    "https://example.com#hash",
    "https://user:pass@example.com",
    "https:/example.com",
    "https:\\\\example.com",
    "https://example.com\\",
    " https://example.com",
    "https://exa mple.com",
  ])
    expect(exactHttpOrigin(value), value).toBeUndefined();
});

test("a wildcard host is an origin only where wildcards are asked for, and only one label over two", () => {
  expect(exactHttpOrigin("https://*.stage.hash.ai")).toBeUndefined();
  expect(exactHttpOrigin("https://*.stage.hash.ai", { wildcards: true })).toBe(
    "https://*.stage.hash.ai",
  );
  for (const value of [
    "https://*.ai",
    "https://*.*.hash.ai",
    "https://a*.hash.ai",
    "https://app.*.hash.ai",
  ])
    expect(exactHttpOrigin(value, { wildcards: true }), value).toBeUndefined();
});

test("a list is normalized and deduplicated, a blank one lists nothing, and a bad entry names its variable", () => {
  const exact = { variable: "HOST_ORIGINS", wildcards: false };
  const withWildcards = { variable: "OTHER_ORIGINS", wildcards: true };
  expect(parseCorsAllowedOrigins(undefined, exact)).toEqual([]);
  expect(parseCorsAllowedOrigins(" \t ", exact)).toEqual([]);
  expect(
    parseCorsAllowedOrigins(
      " https://a.example.com/ ,HTTPS://A.example.com,http://localhost:3000",
      exact,
    ),
  ).toEqual(["https://a.example.com", "http://localhost:3000"]);
  expect(
    parseCorsAllowedOrigins("https://*.preview.example.com", withWildcards),
  ).toEqual(["https://*.preview.example.com"]);

  expect(() =>
    parseCorsAllowedOrigins("https://*.preview.example.com", exact),
  ).toThrow(
    new Error(
      "HOST_ORIGINS must contain only comma-separated exact HTTP(S) origins",
    ),
  );
  for (const value of [
    "https://a.example.com,",
    ",",
    "https://a.example.com/x",
  ])
    expect(() => parseCorsAllowedOrigins(value, withWildcards), value).toThrow(
      new Error(
        "OTHER_ORIGINS must contain only comma-separated exact HTTP(S) origins, optionally with one leading wildcard label such as https://*.example.com",
      ),
    );
});
