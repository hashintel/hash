import { describe, expect, it } from "vitest";

import { expressionAssistantOf } from "./assistant";

import type {
  AssistantEditReply,
  AssistantEditRequest,
} from "../plugins/assistant-edit";

/** A plugin `edit` that keeps what it was asked and answers `reply`. */
const editing = (reply: AssistantEditReply) => {
  const asked: AssistantEditRequest[] = [];
  const edit = (request: AssistantEditRequest) => {
    asked.push(request);
    return Promise.resolve(reply);
  };
  return { edit, asked };
};

const coreRequest = {
  instructions: "The language and the names of the net.",
  request: "at most three waiting",
  current: { expression: "Quue > 5", problems: ["on `Quue`: no such name."] },
  previous: [{ expression: "Queue =< 3", problems: ["unexpected `=<`."] }],
};

describe("expressionAssistantOf", () => {
  it("asks the plugin for the whole expression, with Core's instructions as guidance", async () => {
    const { edit, asked } = editing({
      kind: "edit",
      text: "Queue <= 3",
      note: "At most three wait.",
    });
    const { signal } = new AbortController();
    const reply = await expressionAssistantOf(
      edit,
      'Constraint "Short"',
    )({ ...coreRequest, signal });

    expect(reply).toEqual({
      expression: "Queue <= 3",
      note: "At most three wait.",
    });
    expect(asked).toEqual([
      {
        instruction: "at most three waiting",
        text: "Quue > 5",
        selection: null,
        target: {
          language: "petrinaut-expression",
          label: 'Constraint "Short"',
        },
        guidance: "The language and the names of the net.",
        problems: ["on `Quue`: no such name."],
        previous: [{ text: "Queue =< 3", problems: ["unexpected `=<`."] }],
        signal,
      },
    ]);
  });

  it("passes on that the plugin declines", async () => {
    const { edit } = editing({
      kind: "declined",
      note: "The tokens carry no arrival time.",
    });
    expect(
      await expressionAssistantOf(edit, "A new metric")(coreRequest),
    ).toEqual({
      expression: null,
      note: "The tokens carry no arrival time.",
    });
  });
});
