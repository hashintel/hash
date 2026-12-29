/** @vitest-environment jsdom */
import { describe, expect, test } from "vitest";

import { messagesOutOfDateOf } from "./use-brunch-assistant";

describe("messagesOutOfDateOf", () => {
  test("history kept while the observation reconnects or has failed is out of date", () => {
    expect(messagesOutOfDateOf({ messages: [], phase: "connecting" })).toBe(
      true,
    );
    expect(messagesOutOfDateOf({ messages: [], phase: "error" })).toBe(true);
  });

  test("live, loading, absent or closed history is not out of date", () => {
    for (const phase of ["live", "loading", "absent", "closed"] as const) {
      expect(messagesOutOfDateOf({ messages: [], phase })).toBe(false);
    }
    expect(messagesOutOfDateOf({ messages: [], phase: undefined })).toBe(false);
  });

  test("without history there is nothing out of date, even while reconnecting or failed", () => {
    expect(
      messagesOutOfDateOf({ messages: undefined, phase: "connecting" }),
    ).toBe(false);
    expect(messagesOutOfDateOf({ messages: undefined, phase: "error" })).toBe(
      false,
    );
  });
});
