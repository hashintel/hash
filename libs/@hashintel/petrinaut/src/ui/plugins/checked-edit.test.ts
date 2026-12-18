import { describe, expect, it, vi } from "vitest";

import { editUntilChecked } from "./checked-edit";

import type {
  AssistantEditReply,
  AssistantEditRequest,
} from "./assistant-edit";

const request = (signal = new AbortController().signal) => ({
  instruction: "fire twice as often",
  text: "return 1;",
  selection: null,
  target: { language: "typescript", label: 'Firing rate of "Infect"' },
  guidance: "What the code is.",
  problems: [],
  signal,
});

/** An `edit` that answers from a list and keeps what it was asked. */
const scripted = (replies: AssistantEditReply[]) => {
  const asked: AssistantEditRequest[] = [];
  const edit = vi.fn((asking: AssistantEditRequest) => {
    asked.push(asking);
    return Promise.resolve(replies[asked.length - 1]!);
  });
  return { edit, asked };
};

/** A check that passes `good` and nothing else. */
const passes = (good: string) => (text: string) =>
  text === good ? [] : [`line 1: \`${text}\` does not type-check.`];

describe("editUntilChecked", () => {
  it("gives the first text that checks", async () => {
    const { edit, asked } = scripted([
      { kind: "edit", text: "return 2;", note: "Twice the rate." },
    ]);
    const result = await editUntilChecked({
      edit,
      request: request(),
      check: passes("return 2;"),
    });
    expect(result).toEqual({
      kind: "written",
      text: "return 2;",
      note: "Twice the rate.",
      attempts: [],
    });
    expect(asked[0]?.previous).toEqual([]);
  });

  it("asks again with each text that failed and what the check said of it", async () => {
    const { edit, asked } = scripted([
      { kind: "edit", text: "return two;", note: "" },
      { kind: "edit", text: "return 2", note: "" },
      { kind: "edit", text: "return 2;", note: "Twice the rate." },
    ]);
    const onAttempt = vi.fn();
    const result = await editUntilChecked({
      edit,
      request: request(),
      check: passes("return 2;"),
      onAttempt,
    });
    expect(result.kind).toBe("written");
    expect(
      asked.map((asking) => asking.previous.map(({ text }) => text)),
    ).toEqual([[], ["return two;"], ["return two;", "return 2"]]);
    expect(asked[2]?.previous[1]?.problems).toEqual([
      "line 1: `return 2` does not type-check.",
    ]);
    expect(onAttempt).toHaveBeenCalledTimes(2);
    expect(onAttempt).toHaveBeenLastCalledWith(
      {
        text: "return 2",
        problems: ["line 1: `return 2` does not type-check."],
      },
      2,
    );
  });

  it("stops after the attempts allowed and gives no text", async () => {
    const { edit } = scripted([
      { kind: "edit", text: "a", note: "" },
      { kind: "edit", text: "b", note: "" },
    ]);
    const result = await editUntilChecked({
      edit,
      request: request(),
      check: passes("never"),
      maxAttempts: 2,
    });
    expect(result.kind).toBe("unchecked");
    expect(result.attempts.map(({ text }) => text)).toEqual(["a", "b"]);
    expect(edit).toHaveBeenCalledTimes(2);
  });

  it("passes on that the assistant declines, without checking", async () => {
    const { edit } = scripted([{ kind: "declined", note: "No such place." }]);
    const check = vi.fn(() => []);
    expect(await editUntilChecked({ edit, request: request(), check })).toEqual(
      { kind: "declined", note: "No such place.", attempts: [] },
    );
    expect(check).not.toHaveBeenCalled();
  });

  it("stops where the request is aborted", async () => {
    const controller = new AbortController();
    const { edit } = scripted([{ kind: "edit", text: "a", note: "" }]);
    const check = vi.fn(() => {
      controller.abort();
      return ["line 1: wrong."];
    });
    await expect(
      editUntilChecked({ edit, request: request(controller.signal), check }),
    ).rejects.toThrow();
    expect(edit).toHaveBeenCalledTimes(1);
  });
});
