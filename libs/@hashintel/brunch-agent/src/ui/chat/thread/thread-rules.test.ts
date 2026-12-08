import { describe, expect, test } from "vitest";

import { answerFinished, answersOf, tailStatusOf } from "./thread-rules";

import type {
  MessageStatus,
  ThreadAssistantMessage,
  ThreadMessage,
} from "@assistant-ui/react";

type Content = ThreadAssistantMessage["content"];
type ContentPart = Content[number];
/** The two states of a text part these rules tell apart: streaming and done. */
type TextStatus = Extract<
  NonNullable<Extract<ContentPart, { type: "text" }>["status"]>,
  { type: "running" | "complete" }
>["type"];

const text = (status: TextStatus): ContentPart => ({
  type: "text",
  text: "The answer",
  status: { type: status },
});

const tool = (
  toolName: string,
  result?: unknown,
  toolCallId = toolName,
): ContentPart => ({
  type: "tool-call",
  toolCallId,
  toolName,
  args: {},
  argsText: "{}",
  ...(result === undefined ? {} : { result }),
});

const reasoning: ContentPart = {
  type: "reasoning",
  text: "Thinking",
  status: { type: "complete" },
};

const running: MessageStatus = { type: "running" };
const awaitingConsent: MessageStatus = {
  type: "requires-action",
  reason: "tool-calls",
};
const stopped: MessageStatus = { type: "incomplete", reason: "cancelled" };
const failed: MessageStatus = { type: "incomplete", reason: "error" };
const settled: MessageStatus = { type: "complete", reason: "stop" };

/**
 * Each case: the message's status and parts, then the status under the
 * answer and whether "Copy answer" shows.
 */
const cases: readonly [
  name: string,
  status: MessageStatus,
  content: Content,
  tail: ReturnType<typeof tailStatusOf>,
  copy: boolean,
][] = [
  ["text still streaming", running, [text("running")], undefined, false],
  [
    "text finished and nothing running yet (a step boundary)",
    running,
    [text("complete")],
    "working",
    true,
  ],
  [
    "text finished and the Ledger commit writing its input",
    running,
    [text("complete"), tool("ledger_commit")],
    { toolName: "ledger_commit" },
    true,
  ],
  [
    "text finished and another tool running",
    running,
    [text("complete"), tool("read_net")],
    { toolName: "read_net" },
    true,
  ],
  [
    // The host names no hidden tool, so the thread says it is working.
    "text finished, then a tool the transcript hides with no result",
    running,
    [text("complete"), tool("offer_answers")],
    { toolName: "offer_answers" },
    true,
  ],
  [
    "text finished, a hidden tool then the commit, both without a result",
    running,
    [
      text("complete"),
      tool("offer_answers", undefined, "t1"),
      tool("ledger_commit", undefined, "t2"),
    ],
    { toolName: "ledger_commit" },
    true,
  ],
  [
    "text finished, an earlier tool without a result before a settled one",
    running,
    [
      text("complete"),
      tool("ledger_commit", undefined, "t1"),
      tool("read_net", { ok: true }, "t2"),
    ],
    { toolName: "ledger_commit" },
    true,
  ],
  [
    "text finished and its tool settled, the next step not begun",
    running,
    [text("complete"), tool("read_net", { ok: true })],
    "working",
    true,
  ],
  [
    "a tool before the text doesn't count",
    running,
    [tool("read_net"), text("complete")],
    "working",
    true,
  ],
  [
    "a later text part streaming after a tool",
    running,
    [text("complete"), tool("read_net", { ok: true }), text("running")],
    undefined,
    false,
  ],
  [
    "a reply with no text",
    running,
    [reasoning, tool("read_net")],
    undefined,
    false,
  ],
  [
    "a call awaiting consent after the text",
    awaitingConsent,
    [text("complete"), tool("save_net")],
    undefined,
    true,
  ],
  ["stopped", stopped, [text("complete")], undefined, true],
  ["failed", failed, [text("complete")], undefined, true],
  [
    "settled",
    settled,
    [text("complete"), tool("ledger_commit", { ok: true })],
    undefined,
    true,
  ],
];

describe("the status under a finished answer while the turn runs", () => {
  test.each(cases)("%s", (_name, status, content, tail, copy) => {
    expect(tailStatusOf(content, status)).toEqual(tail);
    expect(answerFinished(content)).toBe(copy);
  });

  test("a blank text part is no answer", () => {
    const blank: Content = [
      { type: "text", text: "  ", status: { type: "complete" } },
    ];
    expect(answerFinished(blank)).toBe(false);
    expect(tailStatusOf(blank, running)).toBeUndefined();
  });
});

describe("the answers of a message list", () => {
  const userMessage = (id: string, words: string) =>
    ({
      id,
      role: "user",
      content: [{ type: "text", text: words }],
    }) as unknown as ThreadMessage;
  const assistantMessage = (id: string, content: Content) =>
    ({ id, role: "assistant", content }) as unknown as ThreadMessage;

  const messages: readonly ThreadMessage[] = [
    assistantMessage("greeting", [text("complete")]),
    userMessage("u1", "First question"),
    assistantMessage("a1", [text("complete")]),
    userMessage("u2", "Second question"),
    assistantMessage("a2", [text("complete")]),
    assistantMessage("spoken", [reasoning]),
  ];

  test("name the latest written answer and the prompt each reply would retry", () => {
    const answers = answersOf(messages);
    expect(answers.latestAnswerId).toBe("a2");
    expect([...answers.retryPrompts]).toEqual([
      ["a1", "First question"],
      ["a2", "Second question"],
      ["spoken", "Second question"],
    ]);
  });

  test("are worked out once for the same list, and again for a new one", () => {
    const answers = answersOf(messages);
    expect(answersOf(messages)).toBe(answers);
    expect(answersOf([...messages])).not.toBe(answers);
    expect(answersOf([...messages])).toEqual(answers);
  });
});
