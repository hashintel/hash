import { expect, test } from "vitest";

import { readPrecedingTurn } from "./preceding-turn.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

const message = (purpose: string, text: string) => ({
  id: `${purpose}-${text}`,
  role: purpose === "user" ? "user" : "assistant",
  purpose,
  parts: [{ type: "text", text }],
});

const history = (...messages: ReturnType<typeof message>[]) =>
  ({ messages }) as unknown as FlueConversationSnapshot;

test("an opening message has no preceding turn, whether or not the history holds it yet", () => {
  const none = { previousUserMessage: null, assistantMessage: null };
  expect(readPrecedingTurn(history())).toEqual(none);
  expect(readPrecedingTurn(history(message("user", "Hello.")))).toEqual(none);
});

test("the person's previous message and all of Brunch's text since, when the history already holds the current message", () => {
  expect(
    readPrecedingTurn(
      history(
        message("user", "First."),
        message("assistant", "A question?"),
        message("user", "Second."),
        message("assistant", "Noted."),
        message("advisory", "Ledger comments."),
        message("assistant", "Another question?"),
        message("user", "Third."),
      ),
    ),
  ).toEqual({
    previousUserMessage: "Second.",
    assistantMessage: "Noted.\n\nAnother question?",
  });
});

test("the same when the history does not hold the current message yet", () => {
  expect(
    readPrecedingTurn(
      history(message("user", "First."), message("assistant", "A question?")),
    ),
  ).toEqual({ previousUserMessage: "First.", assistantMessage: "A question?" });
});
