import { fromThreadMessageLike } from "@assistant-ui/react";
import {
  getPartialJsonObjectMeta,
  parsePartialJsonObject,
} from "assistant-stream/utils";
import { describe, expect, test } from "vitest";

import { canonicalBrunchFlueAdapter } from "../../client/brunch-flue-adapter";
import { toThreadMessages } from "./to-thread-messages";

import type {
  ApprovalOptionKind,
  ConversationAssistantMessage,
  ConversationMessage,
  ConversationUserMessage,
  ConversationView,
} from "../../client/conversation/conversation-view";

const viewOf = (
  messages: readonly ConversationMessage[],
  calls: ConversationView["calls"] = {},
): ConversationView => ({
  messages,
  isRunning: false,
  stopPending: false,
  mayStop: false,
  calls,
  outOfDate: false,
  notice: undefined,
});

const assistant = (
  status: ConversationAssistantMessage["status"],
  parts: ConversationAssistantMessage["parts"],
): ConversationAssistantMessage => ({
  id: "a1",
  role: "assistant",
  status,
  parts,
});

const toolPart = {
  type: "tool-setNetTitle",
  toolCallId: "t1",
  state: "input-available",
  input: { title: "Net" },
} as const satisfies ConversationAssistantMessage["parts"][number];

/** Arguments as the converter gives them once the input is available: marked complete. */
const completeArgs = (args: Record<string, unknown>) =>
  parsePartialJsonObject(JSON.stringify(args));

const only = (view: ConversationView) => {
  const [message] = toThreadMessages(view);
  if (message === undefined || typeof message.content === "string") {
    throw new Error("expected one message with parts");
  }
  return { ...message, content: message.content };
};

describe("message statuses", () => {
  test("a stopped message is incomplete with cancelled", () => {
    expect(
      only(viewOf([assistant({ type: "incomplete", reason: "cancelled" }, [])]))
        .status,
    ).toEqual({ type: "incomplete", reason: "cancelled" });
  });

  test("a failed message is incomplete with error", () => {
    expect(
      only(viewOf([assistant({ type: "incomplete", reason: "error" }, [])]))
        .status,
    ).toEqual({ type: "incomplete", reason: "error" });
  });

  test("no reply is complete and marked in metadata.custom", () => {
    const message = only(
      viewOf([assistant({ type: "complete", noReply: true }, [])]),
    );
    expect(message.status).toEqual({ type: "complete", reason: "stop" });
    expect(message.metadata?.custom).toEqual({ noReply: true });
  });

  test("a running message with a call awaiting consent requires action", () => {
    expect(
      only(
        viewOf([assistant({ type: "running" }, [toolPart])], {
          t1: {
            status: "awaiting-consent",
            approval: { options: ["allow-once", "reject-once"] },
          },
        }),
      ).status,
    ).toEqual({ type: "requires-action", reason: "tool-calls" });
  });

  test("a call with a result does not await consent, whatever its entry says", () => {
    const message = only(
      viewOf(
        [
          assistant({ type: "running" }, [
            {
              ...toolPart,
              state: "output-available",
              output: { applied: false, reason: "declined" },
            },
          ]),
        ],
        {
          t1: {
            status: "awaiting-consent",
            approval: { options: ["allow-once", "reject-once"] },
          },
        },
      ),
    );
    expect(message.status).toEqual({ type: "running" });
    expect(message.content[0]).toMatchObject({
      result: { applied: false, reason: "declined" },
    });
    expect(message.content[0]).not.toHaveProperty("approval");
  });

  test("an ended message offers no approval, whatever its call's entry says", () => {
    const partOf = (status: ConversationAssistantMessage["status"]) =>
      only(
        viewOf([assistant(status, [toolPart])], {
          t1: {
            status: "awaiting-consent",
            approval: { options: ["allow-once", "reject-once"] },
          },
        }),
      ).content[0];
    expect(partOf({ type: "complete" })).not.toHaveProperty("approval");
    expect(
      partOf({ type: "incomplete", reason: "cancelled" }),
    ).not.toHaveProperty("approval");
  });

  test("only a tool part's call can make its message require action", () => {
    const textWithCallId = {
      type: "text" as const,
      text: "hi",
      toolCallId: "t1",
    };
    const message = only(
      viewOf([assistant({ type: "running" }, [textWithCallId])], {
        t1: {
          status: "awaiting-consent",
          approval: { options: ["allow-once", "reject-once"] },
        },
      }),
    );
    expect(message.status).toEqual({ type: "running" });
    expect(message.content).toEqual([
      { type: "text", text: "hi", status: { type: "running" } },
    ]);
  });

  test("a hidden call awaiting consent leaves its message running, as the thread shows no such call", () => {
    const [message] = toThreadMessages(
      viewOf([assistant({ type: "running" }, [toolPart])], {
        t1: {
          status: "awaiting-consent",
          approval: { options: ["allow-once", "reject-once"] },
        },
      }),
      { hiddenToolNames: new Set(["setNetTitle"]) },
    );
    expect(message?.status).toEqual({ type: "running" });
    expect(message?.content).toEqual([]);
  });

  test("a running message whose call is running is running", () => {
    expect(
      only(
        viewOf([assistant({ type: "running" }, [toolPart])], {
          t1: { status: "running" },
        }),
      ).status,
    ).toEqual({ type: "running" });
  });

  test("a user message has no status and carries its send state", () => {
    const message = only(
      viewOf([
        {
          id: "u1",
          role: "user",
          sendState: "unconfirmed",
          metadata: { ledgerComments: true },
          parts: [{ type: "text", text: "hi" }],
        },
      ]),
    );
    expect(message.status).toBeUndefined();
    expect(message.metadata?.custom).toEqual({
      ledgerComments: true,
      sendState: "unconfirmed",
    });
  });

  test("a system note is one text part with no status, as assistant-ui requires", () => {
    const [message] = toThreadMessages(
      viewOf([
        {
          id: "note",
          role: "system",
          metadata: { source: "voice" },
          parts: [
            { type: "text", text: "Short interview" },
            { type: "text", text: "Ask less" },
          ],
        },
      ]),
    );
    expect(message).toEqual({
      id: "note",
      role: "system",
      content: [{ type: "text", text: "Short interview\nAsk less" }],
      metadata: { custom: { source: "voice" } },
    });
    // assistant-ui throws for a system message without exactly one text part.
    expect(
      fromThreadMessageLike(message!, "fallback", {
        type: "complete",
        reason: "stop",
      }),
    ).toMatchObject({
      role: "system",
      content: [{ text: "Short interview\nAsk less" }],
    });
  });

  test("a system note without text is one empty text part", () => {
    const [message] = toThreadMessages(
      viewOf([{ id: "note", role: "system", parts: [] }]),
    );
    expect(message?.content).toEqual([{ type: "text", text: "" }]);
  });

  test("an assistant message with no parts keeps its explicit status", () => {
    const [message] = toThreadMessages(
      viewOf([assistant({ type: "incomplete", reason: "cancelled" }, [])]),
    );
    expect(
      fromThreadMessageLike(message!, "fallback", { type: "running" }),
    ).toMatchObject({
      role: "assistant",
      content: [],
      status: { type: "incomplete", reason: "cancelled" },
    });
  });
});

describe("the positional rule", () => {
  test("text with a later part is complete while the message runs", () => {
    const { content } = only(
      viewOf([
        assistant({ type: "running" }, [
          { type: "text", text: "Done.", state: "streaming" },
          { ...toolPart, state: "input-streaming", input: { title: "N" } },
        ]),
      ]),
    );
    expect(content[0]).toMatchObject({
      type: "text",
      status: { type: "complete" },
    });
    expect(content[1]).toMatchObject({
      type: "tool-call",
      args: { title: "N" },
    });
  });

  test("a step boundary finishes the text before any part of the next step arrives", () => {
    const { content } = only(
      viewOf([
        assistant({ type: "running" }, [
          { type: "step-start" },
          { type: "text", text: "Done.", state: "streaming" },
          { type: "step-start" },
        ]),
      ]),
    );
    expect(content).toEqual([
      { type: "text", text: "Done.", status: { type: "complete" } },
    ]);
  });

  test("the last text part of a running message is running", () => {
    const { content } = only(
      viewOf([
        assistant({ type: "running" }, [
          toolPart,
          { type: "text", text: "Writ", state: "streaming" },
        ]),
      ]),
    );
    expect(content[1]).toMatchObject({ status: { type: "running" } });
  });

  test("the last text or reasoning part the AI SDK marks done is complete while its message runs", () => {
    const { content } = only(
      viewOf([
        assistant({ type: "running" }, [
          { type: "reasoning", text: "a", state: "done" },
          { type: "text", text: "The answer.", state: "done" },
        ]),
      ]),
    );
    expect(content[1]).toMatchObject({ status: { type: "complete" } });
    const reasoning = only(
      viewOf([
        assistant({ type: "running" }, [
          { type: "reasoning", text: "a", state: "done" },
        ]),
      ]),
    ).content[0];
    expect(reasoning).toMatchObject({ status: { type: "complete" } });
  });

  test("the last text part of an incomplete message takes its reason", () => {
    const lastOf = (reason: "cancelled" | "error") =>
      only(
        viewOf([
          assistant({ type: "incomplete", reason }, [
            { type: "text", text: "Hal", state: "streaming" },
          ]),
        ]),
      ).content[0];
    expect(lastOf("cancelled")).toMatchObject({
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(lastOf("error")).toMatchObject({
      status: { type: "incomplete", reason: "error" },
    });
  });

  test("a running message whose last text is still written stays running while a call in it awaits consent, and requires action once the text is done", () => {
    const approvalOf = (state: "streaming" | "done") =>
      only(
        viewOf(
          [
            assistant({ type: "running" }, [
              toolPart,
              { type: "text", text: "Approve?", state },
            ]),
          ],
          {
            t1: {
              status: "awaiting-consent",
              approval: { options: ["allow-once", "reject-once"] },
            },
          },
        ),
      );
    const writing = approvalOf("streaming");
    expect(writing.status).toEqual({ type: "running" });
    expect(writing.content[1]).toMatchObject({ status: { type: "running" } });
    const written = approvalOf("done");
    expect(written.status).toEqual({
      type: "requires-action",
      reason: "tool-calls",
    });
    expect(written.content[1]).toMatchObject({ status: { type: "complete" } });
  });

  test("reasoning follows the same rule", () => {
    const { content } = only(
      viewOf([
        assistant({ type: "running" }, [
          { type: "reasoning", text: "a", state: "streaming" },
          { type: "text", text: "b", state: "streaming" },
          { type: "reasoning", text: "c", state: "streaming" },
        ]),
      ]),
    );
    expect(content.map((part) => "status" in part && part.status)).toEqual([
      { type: "complete" },
      { type: "complete" },
      { type: "running" },
    ]);
  });
});

describe("tool calls", () => {
  test("marks a call's arguments complete once its input is available, and not while it streams", () => {
    const stateOf = (part: ConversationAssistantMessage["parts"][number]) => {
      const [call] = only(
        viewOf([assistant({ type: "running" }, [part])]),
      ).content;
      if (call?.type !== "tool-call" || call.args === undefined) {
        throw new Error("expected a tool call with arguments");
      }
      return getPartialJsonObjectMeta(call.args)?.state;
    };
    expect(
      stateOf({ ...toolPart, state: "input-streaming", input: { title: "N" } }),
    ).toBeUndefined();
    expect(stateOf(toolPart)).toBe("complete");
    expect(
      stateOf({
        ...toolPart,
        state: "output-available",
        output: { applied: false, reason: "declined" },
      }),
    ).toBe("complete");
    expect(
      stateOf({ ...toolPart, state: "output-error", errorText: "boom" }),
    ).toBe("complete");
  });

  test("offers allow-always only where the view does", () => {
    const approvalOf = (
      options: ("allow-once" | "allow-always" | "reject-once")[],
    ) =>
      only(
        viewOf([assistant({ type: "running" }, [toolPart])], {
          t1: { status: "awaiting-consent", approval: { options } },
        }),
      ).content[0];
    expect(
      approvalOf(["allow-once", "allow-always", "reject-once"]),
    ).toMatchObject({
      approval: {
        id: "t1",
        options: [
          { id: "allow-once", kind: "allow-once" },
          { id: "allow-always", kind: "allow-always" },
          { id: "reject-once", kind: "reject-once" },
        ],
      },
    });
    expect(approvalOf(["allow-once", "reject-once"])).toMatchObject({
      approval: {
        options: [
          { id: "allow-once", kind: "allow-once" },
          { id: "reject-once", kind: "reject-once" },
        ],
      },
    });
  });

  test("carries a result, an error and no approval once settled", () => {
    const { content } = only(
      viewOf(
        [
          assistant({ type: "complete" }, [
            {
              ...toolPart,
              state: "output-available",
              output: { applied: false, reason: "declined" },
            },
            {
              ...toolPart,
              toolCallId: "t2",
              state: "output-error",
              errorText: "boom",
            },
          ]),
        ],
        { t1: { status: "done" }, t2: { status: "failed" } },
      ),
    );
    expect(content[0]).toEqual({
      type: "tool-call",
      toolCallId: "t1",
      toolName: "setNetTitle",
      args: completeArgs({ title: "Net" }),
      result: { applied: false, reason: "declined" },
    });
    expect(content[1]).toMatchObject({ result: "boom", isError: true });
    expect(content[1]).not.toHaveProperty("approval");
  });

  test("a denied call is an error with its settled refusal and no artifact, and its message keeps running", () => {
    const message = only(
      viewOf(
        [
          assistant({ type: "running" }, [
            {
              ...toolPart,
              state: "output-denied",
              approval: { id: "ap1", approved: false, reason: "no" },
            },
          ]),
        ],
        {
          t1: {
            status: "awaiting-consent",
            approval: { options: ["allow-once", "reject-once"] },
          },
        },
      ),
    );
    expect(message.status).toEqual({ type: "running" });
    expect(message.content[0]).toEqual({
      type: "tool-call",
      toolCallId: "t1",
      toolName: "setNetTitle",
      args: completeArgs({ title: "Net" }),
      result: "no",
      isError: true,
      approval: { id: "ap1", approved: false, reason: "no" },
    });
  });

  describe("a tool's output", () => {
    const metadata = { documentRevision: { before: "r1" }, marker: "kept" };
    const callWith = (output: unknown) =>
      only(
        viewOf(
          [
            assistant({ type: "complete" }, [
              {
                type: "dynamic-tool",
                toolName: "readNet",
                toolCallId: "t1",
                state: "output-available",
                input: {},
                output,
              },
            ]),
          ],
          { t1: { status: "done" } },
        ),
      ).content[0];
    const call = {
      type: "tool-call",
      toolCallId: "t1",
      toolName: "readNet",
      args: completeArgs({}),
    };

    test.for([
      ["an object output", { places: 3 }],
      ["a text output", "No compilation errors."],
      ["an array output", [{ id: "p1" }]],
    ] as const)(
      "in a browser envelope with metadata gives %s as the result and the metadata as the artifact",
      ([, output]) => {
        expect(
          callWith({ brunchBrowserResult: true, output, metadata }),
        ).toStrictEqual({ ...call, result: output, artifact: metadata });
      },
    );

    test("in a browser envelope with null metadata gives a null artifact", () => {
      expect(
        callWith({ brunchBrowserResult: true, output: "text", metadata: null }),
      ).toStrictEqual({ ...call, result: "text", artifact: null });
    });

    test("in a browser envelope with no metadata gives the result and no artifact", () => {
      expect(
        callWith({ brunchBrowserResult: true, output: { places: 3 } }),
      ).toStrictEqual({ ...call, result: { places: 3 } });
    });

    test("from a server tool is the result as it is, with no artifact", () => {
      expect(callWith({ committed: true })).toStrictEqual({
        ...call,
        result: { committed: true },
      });
    });
  });

  test("maps a data part by name", () => {
    const { content } = only(
      viewOf([
        assistant({ type: "complete" }, [
          { type: "data-chart", id: "c1", data: { points: [1] } },
        ]),
      ]),
    );
    expect(content[0]).toEqual({
      type: "data",
      name: "chart",
      id: "c1",
      data: { points: [1] },
    });
  });
});

describe("approvals", () => {
  const partWith = (
    message: ConversationAssistantMessage,
    calls: ConversationView["calls"] = {},
  ) => only(viewOf([message], calls));

  describe("the part's own approval, as upstream's adapter takes it", () => {
    test("approval-requested is pending and makes its message require action", () => {
      const message = partWith(
        assistant({ type: "running" }, [
          { ...toolPart, state: "approval-requested", approval: { id: "ap1" } },
        ]),
      );
      expect(message.status).toEqual({
        type: "requires-action",
        reason: "tool-calls",
      });
      expect(message.content[0]).toEqual({
        type: "tool-call",
        toolCallId: "t1",
        toolName: "setNetTitle",
        args: completeArgs({ title: "Net" }),
        approval: { id: "ap1" },
      });
    });

    test.each([true, false])(
      "approval-responded with approved %s is settled with its decision and reason",
      (approved) => {
        const message = partWith(
          assistant({ type: "running" }, [
            {
              ...toolPart,
              state: "approval-responded",
              approval: { id: "ap1", approved, reason: "because" },
            },
          ]),
        );
        expect(message.status).toEqual({ type: "running" });
        expect(message.content[0]).toEqual({
          type: "tool-call",
          toolCallId: "t1",
          toolName: "setNetTitle",
          args: completeArgs({ title: "Net" }),
          approval: { id: "ap1", approved, reason: "because" },
        });
      },
    );

    test("output-available keeps the approval it carries", () => {
      const { content } = partWith(
        assistant({ type: "complete" }, [
          {
            ...toolPart,
            state: "output-available",
            output: { applied: false, reason: "declined" },
            approval: { id: "ap1", approved: true },
          },
        ]),
      );
      expect(content[0]).toMatchObject({
        result: { applied: false, reason: "declined" },
        approval: { id: "ap1", approved: true },
      });
      expect(content[0]).not.toHaveProperty("isError");
    });

    test("output-error keeps the approval it carries", () => {
      const { content } = partWith(
        assistant({ type: "complete" }, [
          {
            ...toolPart,
            state: "output-error",
            errorText: "boom",
            approval: { id: "ap1", approved: true },
          },
        ]),
      );
      expect(content[0]).toMatchObject({
        result: "boom",
        isError: true,
        approval: { id: "ap1", approved: true },
      });
    });

    test("output-denied is an error whose result is the reason, with the settled refusal", () => {
      const { content } = partWith(
        assistant({ type: "complete" }, [
          {
            ...toolPart,
            state: "output-denied",
            approval: { id: "ap1", approved: false, reason: "Not now" },
          },
        ]),
      );
      expect(content[0]).toEqual({
        type: "tool-call",
        toolCallId: "t1",
        toolName: "setNetTitle",
        args: completeArgs({ title: "Net" }),
        result: "Not now",
        isError: true,
        approval: { id: "ap1", approved: false, reason: "Not now" },
      });
    });

    test("a denied call differs from a waiting one in result, isError and approved", () => {
      const [denied, waiting] = partWith(
        assistant({ type: "running" }, [
          {
            ...toolPart,
            state: "output-denied",
            approval: { id: "ap1", approved: false },
          },
          {
            ...toolPart,
            toolCallId: "t2",
            state: "approval-requested",
            approval: { id: "ap2" },
          },
        ]),
      ).content;
      expect(denied).toMatchObject({
        result: "Tool approval denied",
        isError: true,
        approval: { approved: false },
      });
      expect(waiting).not.toHaveProperty("result");
      expect(waiting).not.toHaveProperty("isError");
      expect(waiting).toHaveProperty("approval", { id: "ap2" });
    });

    test("the part's own approval wins over its call's entry", () => {
      const message = partWith(
        assistant({ type: "running" }, [
          {
            ...toolPart,
            state: "approval-responded",
            approval: { id: "ap1", approved: true },
          },
        ]),
        {
          t1: {
            status: "awaiting-consent",
            approval: { options: ["allow-once", "reject-once"] },
          },
        },
      );
      expect(message.status).toEqual({ type: "running" });
      expect(message.content[0]).toHaveProperty("approval", {
        id: "ap1",
        approved: true,
      });
    });
  });

  describe("a browser call's approval, from its entry", () => {
    test("an entry awaiting consent gives a pending approval with its options", () => {
      const message = partWith(assistant({ type: "running" }, [toolPart]), {
        t1: {
          status: "awaiting-consent",
          approval: { options: ["allow-once", "reject-once"] },
        },
      });
      expect(message.status).toEqual({
        type: "requires-action",
        reason: "tool-calls",
      });
      expect(message.content[0]).toHaveProperty("approval", {
        id: "t1",
        options: [
          { id: "allow-once", kind: "allow-once" },
          { id: "reject-once", kind: "reject-once" },
        ],
      });
    });

    test.each([true, false])(
      "an entry that says approved %s gives a settled approval",
      (approved) => {
        const message = partWith(
          assistant({ type: "complete" }, [
            {
              ...toolPart,
              state: "output-available",
              output: { applied: false, reason: "declined" },
            },
          ]),
          { t1: { status: "done", approved } },
        );
        expect(message.status).toEqual({ type: "complete", reason: "stop" });
        expect(message.content[0]).toHaveProperty("approval", {
          id: "t1",
          approved,
        });
      },
    );

    test("an allowed call still running is settled and its message runs", () => {
      const message = partWith(assistant({ type: "running" }, [toolPart]), {
        t1: { status: "running", approved: true },
      });
      expect(message.status).toEqual({ type: "running" });
      expect(message.content[0]).toHaveProperty("approval", {
        id: "t1",
        approved: true,
      });
    });

    test("an entry that does not say how the person answered gives none", () => {
      const message = partWith(assistant({ type: "running" }, [toolPart]), {
        t1: { status: "running" },
      });
      expect(message.content[0]).not.toHaveProperty("approval");
    });
  });
});

describe("calls the host hides", () => {
  const hidden = new Set(["layout_net"]);
  const message = assistant({ type: "running" }, [
    { type: "text", text: "Laid out.", state: "done" },
    {
      type: "dynamic-tool",
      toolName: "layout_net",
      toolCallId: "h1",
      state: "input-available",
      input: {},
    },
    { ...toolPart, toolCallId: "t2" },
  ]);

  test("are left out of the thread, so nothing draws or counts them", () => {
    const [converted] = toThreadMessages(viewOf([message]), {
      hiddenToolNames: hidden,
    });
    const parts = Array.isArray(converted?.content) ? converted.content : [];
    expect(
      parts.map((part) =>
        part.type === "tool-call" ? part.toolCallId : part.type,
      ),
    ).toEqual(["text", "t2"]);
  });

  test("are converted again when the hidden set changes", () => {
    const view = viewOf([message]);
    const [first] = toThreadMessages(view, { hiddenToolNames: hidden });
    expect(toThreadMessages(view, { hiddenToolNames: hidden })[0]).toBe(first);
    const [shown] = toThreadMessages(view);
    expect(shown?.content).toHaveLength(3);
  });
});

describe("a call awaiting the person's answer in the host", () => {
  const decision = {
    type: "dynamic-tool",
    toolName: "decide",
    toolCallId: "d1",
    state: "input-available",
    input: { question: "Apply?" },
  } as const satisfies ConversationAssistantMessage["parts"][number];
  const awaitsPerson = ({ toolName }: { toolName: string }) =>
    toolName === "decide";

  test.each([
    ["running", { type: "running" }],
    ["finished", { type: "complete" }],
  ] as const)(
    "makes a %s message require action until it has a result",
    (_name, status) => {
      expect(
        toThreadMessages(viewOf([assistant(status, [decision])]), {
          awaitsPerson,
        })[0]?.status,
      ).toEqual({ type: "requires-action", reason: "tool-calls" });
      expect(
        toThreadMessages(
          viewOf([
            assistant(status, [
              { ...decision, state: "output-available", output: {} },
            ]),
          ]),
          { awaitsPerson },
        )[0]?.status?.type,
      ).not.toBe("requires-action");
    },
  );

  test("leaves a stopped or failed message as it ended", () => {
    for (const reason of ["cancelled", "error"] as const) {
      expect(
        toThreadMessages(
          viewOf([assistant({ type: "incomplete", reason }, [decision])]),
          { awaitsPerson },
        )[0]?.status,
      ).toEqual({ type: "incomplete", reason });
    }
  });

  test("waits for the call's complete input", () => {
    expect(
      toThreadMessages(
        viewOf([
          assistant({ type: "running" }, [
            { ...decision, state: "input-streaming" },
          ]),
        ]),
        { awaitsPerson },
      )[0]?.status,
    ).toEqual({ type: "running" });
  });

  test("asks only of the latest reply: one a user message follows has ended", () => {
    const later: ConversationUserMessage = {
      id: "u2",
      role: "user",
      parts: [{ type: "text", text: "Carry on." }],
    };
    const [older] = toThreadMessages(
      viewOf([assistant({ type: "complete" }, [decision]), later]),
      { awaitsPerson },
    );
    expect(older?.status).toEqual({ type: "complete", reason: "stop" });
  });

  test("keeps a reply that is still writing its text running", () => {
    const [reply] = toThreadMessages(
      viewOf([
        assistant({ type: "running" }, [
          decision,
          { type: "text", text: "While you dec", state: "streaming" },
        ]),
      ]),
      { awaitsPerson },
    );
    expect(reply?.status).toEqual({ type: "running" });
  });
});

describe("reasoning with no text yet", () => {
  test.each([
    ["streaming", { type: "running" }],
    ["done", { type: "complete" }],
  ] as const)(
    "is left out while %s, so the thread's indicator says the reply works",
    (state, status) => {
      expect(
        only(
          viewOf([
            assistant(status, [
              { type: "text", text: "Looking.", state: "done" },
              { type: "reasoning", text: "", state },
            ]),
          ]),
        ).content.map((part) => part.type),
      ).toEqual(["text"]);
    },
  );
});

describe("reasoning timing", () => {
  const reasoningWith = (petrinaut?: Record<string, number>) =>
    only(
      viewOf([
        assistant({ type: "complete" }, [
          {
            type: "reasoning",
            text: "Thinking",
            state: "done",
            ...(petrinaut === undefined
              ? {}
              : { providerMetadata: { petrinaut } }),
          },
        ]),
      ]),
    ).content[0];

  test("carries the stamps a reasoning part was recorded with", () => {
    expect(reasoningWith({ startedAt: 1_000, finishedAt: 4_000 })).toEqual({
      type: "reasoning",
      text: "Thinking",
      status: { type: "complete" },
      timing: { startedAt: 1_000, completedAt: 4_000 },
    });
  });

  test("has only a start while the reasoning has not finished", () => {
    const part = reasoningWith({ startedAt: 1_000 });
    expect(part).toMatchObject({ timing: { startedAt: 1_000 } });
    expect(part).not.toHaveProperty("timing.completedAt");
  });

  test("has no timing in history recorded without stamps", () => {
    expect(reasoningWith()).not.toHaveProperty("timing");
    expect(reasoningWith({ finishedAt: 4_000 })).not.toHaveProperty("timing");
  });
});

describe("caching", () => {
  test("reuses a message until it or its calls change", () => {
    const message = assistant({ type: "running" }, [toolPart]);
    const offering = (options: ApprovalOptionKind[]) =>
      ({ t1: { status: "awaiting-consent", approval: { options } } }) as const;
    const onceOnly = offering(["allow-once", "reject-once"]);
    const [first] = toThreadMessages(viewOf([message], onceOnly));
    expect(toThreadMessages(viewOf([message], onceOnly))[0]).toBe(first);

    const withAlways = offering(["allow-once", "allow-always", "reject-once"]);
    const [second] = toThreadMessages(viewOf([message], withAlways));
    expect(second?.content[0]).toMatchObject({
      approval: {
        options: [
          { kind: "allow-once" },
          { kind: "allow-always" },
          { kind: "reject-once" },
        ],
      },
    });
    expect(toThreadMessages(viewOf([message], withAlways))[0]).toBe(second);
  });
});

describe("user messages", () => {
  test("text, file and data parts convert to the parts a user message takes", () => {
    const { content } = only(
      viewOf([
        {
          id: "u1",
          role: "user",
          parts: [
            { type: "text", text: "hi" },
            { type: "file", url: "data:,x", mediaType: "text/plain" },
            { type: "data-note", data: { body: "n" } },
          ],
        },
      ]),
    );
    expect(content.map((part) => part.type)).toEqual(["text", "file", "data"]);
  });

  test("a user message takes no reasoning, source or tool part", () => {
    const parts: ConversationUserMessage["parts"][] = [
      // @ts-expect-error assistant-ui rejects a reasoning part on a user message
      [{ type: "reasoning", text: "thinking" }],
      // @ts-expect-error assistant-ui rejects a source part on a user message
      [{ type: "source-url", sourceId: "s1", url: "https://example.com" }],
      // @ts-expect-error assistant-ui rejects a tool part on a user message
      [toolPart],
    ];
    expect(parts).toHaveLength(3);
  });
});

describe("a recorded browser result, from reopened history to the thread", () => {
  test("keeps a text output's revision metadata as the artifact", () => {
    const text = "No compilation errors.";
    const metadata = { documentRevision: { before: "r1" } };
    const [reopened] = canonicalBrunchFlueAdapter.reopen({
      messages: [
        {
          id: "assistant-1",
          role: "assistant",
          purpose: "assistant",
          display: "visible",
          parts: [
            {
              type: "dynamic-tool",
              toolCallId: "t1",
              toolName: "getNetCompilationErrors",
              state: "output-available",
              input: {},
              output: { brunchBrowserResult: true, output: text, metadata },
            },
          ],
        },
      ],
    });
    if (reopened?.role !== "assistant") {
      throw new Error("Expected the history to reopen as an assistant message");
    }

    const { content } = only(
      viewOf([assistant({ type: "complete" }, reopened.parts)], {
        t1: { status: "done" },
      }),
    );
    expect(content[0]).toStrictEqual({
      type: "tool-call",
      toolCallId: "t1",
      toolName: "getNetCompilationErrors",
      args: completeArgs({}),
      result: text,
      artifact: metadata,
    });
  });
});
