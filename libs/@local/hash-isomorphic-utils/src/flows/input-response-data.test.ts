import { describe, expect, it } from "vitest";

import { hasValidResponseData } from "./input-response-data.js";

describe("hasValidResponseData", () => {
  it.each([
    ["human-input", { answers: ["The company", ""] }],
    ["human-input", { answers: [] }],
    ["decision", { choice: "approved" }],
    ["get-urls-html-content", { webPages: [] }],
  ])("accepts a %s response with the data %j", (type, data) => {
    expect(hasValidResponseData({ requestId: "request", type, data })).toBe(
      true,
    );
  });

  it.each([
    ["human-input", undefined],
    ["human-input", null],
    ["human-input", {}],
    ["human-input", { answers: "Yes" }],
    ["human-input", { answers: ["Yes", 2] }],
    /* Each type's data is refused for another type. */
    ["human-input", { choice: "approved" }],
    ["decision", { answers: ["Yes"] }],
    ["get-urls-html-content", { answers: ["Yes"] }],
    /* Not a type, though every object has a property of this name. */
    ["toString", { answers: ["Yes"] }],
  ])("refuses a %s response with the data %j", (type, data) => {
    expect(hasValidResponseData({ requestId: "request", type, data })).toBe(
      false,
    );
  });

  it.each([null, "human-input", {}])(
    "refuses %j, which isn't a response",
    (value) => {
      expect(hasValidResponseData(value)).toBe(false);
    },
  );
});
