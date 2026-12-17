import { describe, expect, it } from "vitest";

import {
  assistantEditMessages,
  type AssistantEditRequest,
} from "./assistant-edit";

const request = (
  overrides: Partial<AssistantEditRequest> = {},
): AssistantEditRequest => ({
  instruction: "at most three waiting",
  text: "Queue > 5",
  selection: null,
  target: { language: "petrinaut-expression", label: 'Constraint "Short"' },
  guidance: "The language and the names of the net.",
  problems: [],
  previous: [],
  signal: new AbortController().signal,
  ...overrides,
});

describe("assistantEditMessages", () => {
  it("gives the guidance as the system prompt, and the instruction with the text", () => {
    const { system, messages } = assistantEditMessages(request());
    expect(system).toBe("The language and the names of the net.");
    expect(messages).toEqual([
      {
        role: "user",
        content:
          "<request>\nat most three waiting\n</request>\n\n<current_text>\nQueue > 5\n</current_text>",
      },
    ]);
  });

  it("says that the input is empty", () => {
    const { messages } = assistantEditMessages(request({ text: "  " }));
    expect(messages[0]?.content).toBe(
      "<request>\nat most three waiting\n</request>\n\nThe input is empty.",
    );
  });

  it("names the selection and what the check says of the text", () => {
    const { messages } = assistantEditMessages(
      request({
        selection: { from: 8, to: 9 },
        problems: ["on `Quue`: No place, parameter or metric has this name."],
      }),
    );
    const [opening] = messages;
    expect(opening?.content).toContain("<selection>\n5\n</selection>");
    expect(opening?.content).toContain(
      "The editor's check says of the current text:\n- on `Quue`: No place",
    );
  });

  it("replays each text that failed, with what the check said of it", () => {
    const { messages } = assistantEditMessages(
      request({
        previous: [
          { text: "Queue.wait <= 3", problems: ["on `wait`: no such thing."] },
          { text: "Queue =< 3", problems: ["at character 7: unexpected."] },
        ],
      }),
    );
    expect(messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
    ]);
    expect(messages[1]?.content).toBe("Queue.wait <= 3");
    expect(messages[2]?.content).toContain("- on `wait`: no such thing.");
    expect(messages[3]?.content).toBe("Queue =< 3");
    expect(messages[4]?.content).toContain("Write it again");
  });
});
