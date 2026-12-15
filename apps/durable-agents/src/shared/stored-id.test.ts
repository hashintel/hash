import { describe, expect, test } from "vitest";

import { parseClientId, parseStoredId, serverIdPrefix } from "./stored-id";

test.each([
  ["a plain ID", "chat-1"],
  ["exactly 256 characters", "c".repeat(256)],
  ["a valid astral character (a surrogate pair)", "chat-😀"],
  ["a space and punctuation", "chat 1/2:3"],
  ["U+00A0, the first character after the C1 controls", "chat\u00A01"],
])("%s is accepted as it is", (_, id) => {
  expect(parseStoredId(id)).toBe(id);
});

test.each([
  ["an empty string", ""],
  ["257 characters", "c".repeat(257)],
  ["NUL", "chat\u00001"],
  ["a tab", "chat\t1"],
  ["U+001F", "chat\u001F1"],
  ["DEL (U+007F)", "chat\u007F1"],
  ["U+0080, the first C1 control", "chat\u00801"],
  ["NEL (U+0085)", "chat\u00851"],
  ["U+009F, the last C1 control", "chat\u009F1"],
  ["a lone high surrogate", "chat-\uD83D"],
  ["a lone low surrogate", "\uDE00-chat"],
  ["a reversed surrogate pair", "chat-\uDE00\uD83D"],
  ["a number", 1],
  ["undefined", undefined],
])("%s is refused", (_, id) => {
  expect(parseStoredId(id)).toBeUndefined();
});

test("a surrogate pair counts as two characters toward the cap", () => {
  expect(parseStoredId(`${"c".repeat(254)}😀`)).toBeDefined();
  expect(parseStoredId(`${"c".repeat(255)}😀`)).toBeUndefined();
});

describe("parseClientId", () => {
  test.each([
    ["a plain ID", "chat-1"],
    ["one that names the prefix inside it", "chat-brunch.1"],
    ["one that starts with the prefix in another case", "Brunch.chat:1"],
    ["one that starts with a message prefix's word alone", "durable-1"],
  ])("accepts %s as it is", (_, id) => {
    expect(parseClientId(id)).toBe(id);
  });

  test.each([
    ["the prefix alone", serverIdPrefix],
    ["a chat message's request ID", `${serverIdPrefix}chat:chat-1`],
    ["a hand-edit note's request ID", `${serverIdPrefix}hand-edit:episode-1:1`],
    ["a pruning write's request ID", `${serverIdPrefix}prune:entry-1`],
    ["a reply's message ID", "durable:42"],
    ["a stored user message's ID", "durable:user:42"],
    ["a hand-edit part's ID", "durable:note:42"],
    ["an ID that is no stored ID", "chat\u00001"],
    ["a number", 1],
  ])("refuses %s", (_, id) => {
    expect(parseClientId(id)).toBeUndefined();
  });
});
