import { describe, expect, test, vi } from "vitest";

import { promptToResend } from "./prompt-to-resend";

import type { ThreadMessage } from "@assistant-ui/react";

const message = (id: string, role: ThreadMessage["role"], ...texts: string[]) =>
  ({
    id,
    role,
    content: texts.map((text) => ({ type: "text", text })),
  }) as unknown as ThreadMessage;

describe("the prompt a Retry sends again", () => {
  const messages: readonly ThreadMessage[] = [
    message("greeting", "assistant", "Hello"),
    message("u1", "user", "First question"),
    message("a1", "assistant", "First answer"),
    message("u2", "user", "Second", "question"),
    message("n1", "system", "Short interview"),
    message("v1", "assistant"),
    message("a2", "assistant", "Second answer"),
    message("u3", "user", "  "),
    message("a3", "assistant", "Third answer"),
  ];

  test("is the user message the answer replied to, read from the message before the answer", () => {
    expect(promptToResend(messages, "u1")).toBe("First question");
    expect(promptToResend(messages, "a1")).toBe("First question");
  });

  test("passes a note and a spoken line before the answer, and joins its text parts a paragraph apart", () => {
    expect(promptToResend(messages, "v1")).toBe("Second\n\nquestion");
    expect(promptToResend(messages, "n1")).toBe("Second\n\nquestion");
  });

  test("is none when the user message the answer replied to has no text a send can use", () => {
    expect(promptToResend(messages, "u3")).toBeUndefined();
    expect(
      promptToResend(
        [
          ...messages,
          {
            id: "u4",
            role: "user",
            content: [{ type: "data", name: "ledgerComments", data: {} }],
          } as unknown as ThreadMessage,
        ],
        "u4",
      ),
    ).toBeUndefined();
  });

  test("reads each message list once, however many answers ask", () => {
    const list = [...messages];
    const reads = vi.fn();
    const watched = new Proxy(list, {
      get: (target, key, receiver) => {
        if (typeof key === "string" && /^\d+$/u.test(key)) reads();
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    expect(promptToResend(watched, "a1")).toBe("First question");
    const firstReads = reads.mock.calls.length;
    expect(promptToResend(watched, "a2")).toBe("Second\n\nquestion");
    expect(promptToResend(watched, "u3")).toBeUndefined();
    expect(reads).toHaveBeenCalledTimes(firstReads);
  });

  test("is none before any user message, or with no message before the answer", () => {
    expect(promptToResend(messages, "greeting")).toBeUndefined();
    expect(promptToResend(messages, null)).toBeUndefined();
    expect(promptToResend(messages, "elsewhere")).toBeUndefined();
  });
});
