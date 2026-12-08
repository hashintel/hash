import { expect, test } from "vitest";

import { parseConversationId } from "./conversation-id";

test.each([
  ["a plain ID", "chat-1"],
  ["exactly 256 characters", "c".repeat(256)],
  ["a valid astral character (a surrogate pair)", "chat-😀"],
  ["a space and punctuation", "chat 1/2:3"],
])("%s is accepted as it is", (_, id) => {
  expect(parseConversationId(id)).toBe(id);
});

test.each([
  ["an empty string", ""],
  ["257 characters", "c".repeat(257)],
  ["NUL", "chat\u00001"],
  ["a tab", "chat\t1"],
  ["U+001F", "chat\u001F1"],
  ["DEL (U+007F)", "chat\u007F1"],
  ["a lone high surrogate", "chat-\uD83D"],
  ["a lone low surrogate", "\uDE00-chat"],
  ["a reversed surrogate pair", "chat-\uDE00\uD83D"],
  ["a number", 1],
  ["undefined", undefined],
])("%s is refused", (_, id) => {
  expect(parseConversationId(id)).toBeUndefined();
});

test("a surrogate pair counts as two characters toward the cap", () => {
  expect(parseConversationId(`${"c".repeat(254)}😀`)).toBeDefined();
  expect(parseConversationId(`${"c".repeat(255)}😀`)).toBeUndefined();
});
