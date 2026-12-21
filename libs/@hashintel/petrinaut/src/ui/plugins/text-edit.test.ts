import { describe, expect, it, vi } from "vitest";

import {
  textEditMessages,
  writeUntilChecked,
  type TextEditReply,
  type TextEditRequest,
} from "./text-edit";

const request = (
  overrides: Partial<TextEditRequest> = {},
): TextEditRequest => ({
  instruction: "at most three waiting",
  text: "Queue > 5",
  selection: null,
  target: { language: "petrinaut-expression", label: 'Constraint "Short"' },
  guidance: "The language and the names of the net.",
  check: () => Promise.resolve([]),
  signal: new AbortController().signal,
  ...overrides,
});

describe("textEditMessages", () => {
  it("gives the guidance as the system prompt, and the instruction with the text", () => {
    const { system, messages } = textEditMessages(request());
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
    const { messages } = textEditMessages(request({ text: "  " }));
    expect(messages[0]?.content).toBe(
      "<request>\nat most three waiting\n</request>\n\nThe input is empty.",
    );
  });

  it("names the selection and what the check says of the text", () => {
    const { messages } = textEditMessages(
      request({ selection: { from: 8, to: 9 } }),
      {
        problems: ["on `Quue`: No place, parameter or metric has this name."],
      },
    );
    const [opening] = messages;
    expect(opening?.content).toContain("<selection>\n5\n</selection>");
    expect(opening?.content).toContain(
      "The editor's check says of the current text:\n- on `Quue`: No place",
    );
  });

  it("replays each text that failed, with what the check said of it", () => {
    const { messages } = textEditMessages(request(), {
      previous: [
        { text: "Queue.wait <= 3", problems: ["on `wait`: no such thing."] },
        { text: "Queue =< 3", problems: ["at character 7: unexpected."] },
      ],
    });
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

const edit = (text: string): TextEditReply => ({
  kind: "edit",
  text,
  note: "",
});

describe("writeUntilChecked", () => {
  it("answers the first text the check passes, and tells the writer of each one that failed", async () => {
    const check = vi.fn((text: string) =>
      Promise.resolve(text === "Queue <= 3" ? [] : [`${text} does not check.`]),
    );
    const write = vi
      .fn<Parameters<typeof writeUntilChecked>[0]["write"]>()
      .mockResolvedValueOnce(edit("Queue =< 3"))
      .mockResolvedValueOnce(edit("Queue <= 3"));

    await expect(
      writeUntilChecked({ request: request({ text: "Quue", check }), write }),
    ).resolves.toEqual(edit("Queue <= 3"));
    expect(write.mock.calls.map(([asked]) => asked)).toEqual([
      { problems: ["Quue does not check."], previous: [] },
      {
        problems: ["Quue does not check."],
        previous: [
          { text: "Queue =< 3", problems: ["Queue =< 3 does not check."] },
        ],
      },
    ]);
  });

  it("checks the part selected, which is what the answer replaces", async () => {
    const check = vi.fn(() => Promise.resolve([]));
    await writeUntilChecked({
      request: request({ selection: { from: 8, to: 9 }, check }),
      write: () => Promise.resolve(edit("3")),
    });
    expect(check.mock.calls).toEqual([["5"], ["3"]]);
  });

  it("does not check an empty input", async () => {
    const check = vi.fn(() => Promise.resolve([]));
    await writeUntilChecked({
      request: request({ text: "", check }),
      write: () => Promise.resolve(edit("Queue")),
    });
    expect(check.mock.calls).toEqual([["Queue"]]);
  });

  it("answers the last text where none passes in the attempts allowed", async () => {
    const write = vi.fn(() => Promise.resolve(edit("Queue =< 3")));
    await expect(
      writeUntilChecked({
        request: request({ check: () => Promise.resolve(["It fails."]) }),
        write,
        maxAttempts: 3,
      }),
    ).resolves.toEqual(edit("Queue =< 3"));
    expect(write).toHaveBeenCalledTimes(3);
  });

  it("answers what the writer declines with, and asks no more", async () => {
    const write = vi.fn(() =>
      Promise.resolve<TextEditReply>({ kind: "declined", note: "No." }),
    );
    await expect(
      writeUntilChecked({ request: request(), write }),
    ).resolves.toEqual({ kind: "declined", note: "No." });
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("stops where the request is stopped", async () => {
    const controller = new AbortController();
    const write = vi.fn(() => {
      controller.abort(new Error("Stopped."));
      return Promise.resolve(edit("Queue"));
    });
    await expect(
      writeUntilChecked({
        request: request({ signal: controller.signal }),
        write,
      }),
    ).rejects.toThrow("Stopped.");
  });
});
