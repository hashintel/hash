/**
 * @vitest-environment jsdom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { FlueChatAdmissionError } from "@local/flue-aisdk-transport";

import { ConversationRuntimeProvider } from "../../conversation-runtime";
import { definePetrinautAiInteractiveTool } from "../ai-interactive-tool";
import { createTestEditorApi } from "../testing/create-test-editor-api";
import { Thread } from "../thread";
import { usePanelConversation } from "./use-panel-conversation";

import type { ConversationMessage } from "../../../client/conversation/conversation-view";
import type { PetrinautAiAssistant } from "../petrinaut";
import type { PetrinautAiMessage, PetrinautAiTransport } from "./types";
import type { UIMessageChunk } from "ai";

// The early edit check reads the editor's read-only state through a hook that
// needs the editor's providers; these tests have none and never edit.
vi.mock("../../temporary-editor-compat", () => ({
  useTemporaryEditRefusal: () => () => null,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A stream that starts a reply, then fails once the reply is read. */
const failingStream = (message: string) =>
  new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of [
        { type: "start" },
        { type: "start-step" },
        { type: "text-start", id: "partial" },
        { type: "text-delta", id: "partial", delta: "Partly" },
      ] satisfies UIMessageChunk[]) {
        controller.enqueue(chunk);
      }
    },
    pull(controller) {
      controller.error(new Error(message));
    },
  });

/** A stream that answers with one complete text reply. */
const replyStream = (text: string) =>
  new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of [
        { type: "start" },
        { type: "start-step" },
        { type: "text-start", id: "reply" },
        { type: "text-delta", id: "reply", delta: text },
        { type: "text-end", id: "reply" },
        { type: "finish-step" },
        { type: "finish" },
      ] satisfies UIMessageChunk[]) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

const renderConversation = (aiAssistant: PetrinautAiAssistant) =>
  renderHook(
    (props: { aiAssistant: PetrinautAiAssistant }) =>
      usePanelConversation({
        aiAssistant: props.aiAssistant,
        api: createTestEditorApi(),
        isOpen: true,
      }),
    { initialProps: { aiAssistant } },
  );

const lastMessageOf = (
  result: ReturnType<typeof renderConversation>["result"],
) => result.current.source.getView().messages.at(-1);

describe("usePanelConversation's notice", () => {
  test("a dismissed stream failure stays dismissed in the view and the panel, across Clear, until another send fails", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      failingStream("The stream was lost."),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
    });

    act(() => {
      result.current.source.actions.send({ text: "Hello" });
    });
    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        "The stream was lost.",
      ),
    );

    act(() => {
      result.current.source.actions.dismissNotice();
    });
    expect(result.current.source.getView().notice).toBeUndefined();
    expect(
      result.current.panel.error,
      "the panel draws no error the view's notice dismissed",
    ).toBeUndefined();
    expect(
      lastMessageOf(result),
      "the dismissal hides only the notice, not the failed reply's ending",
    ).toMatchObject({
      role: "assistant",
      status: { type: "incomplete", reason: "error" },
    });

    act(() => {
      result.current.panel.onClearMessages();
    });
    expect(
      result.current.source.getView().notice,
      "Clear brings no dismissed notice back while `useChat` keeps its error",
    ).toBeUndefined();
    expect(result.current.panel.error).toBeUndefined();

    sendMessages.mockImplementation(async () =>
      failingStream("The stream was lost again."),
    );
    act(() => {
      result.current.source.actions.send({ text: "Again" });
    });
    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        "The stream was lost again.",
      ),
    );
    expect(result.current.panel.error?.message).toBe(
      "The stream was lost again.",
    );
  });
});

describe("usePanelConversation's failed turn", () => {
  /** Sends one turn the host answers in full, then returns the reply's view. */
  const completeOneTurn = async (
    result: ReturnType<typeof renderConversation>["result"],
  ) => {
    act(() => {
      result.current.source.actions.send({ text: "First" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "complete" },
      }),
    );
    const reply = lastMessageOf(result);
    if (reply === undefined) throw new Error("The first turn left no reply.");
    return reply;
  };

  test("a refused send leaves the earlier reply complete and shows the notice", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      replyStream("Fine."),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
    });
    const reply = await completeOneTurn(result);

    const refusal = new FlueChatAdmissionError({
      kind: "rejected",
      status: 403,
    });
    sendMessages.mockImplementation(() => Promise.reject(refusal));
    act(() => {
      result.current.source.actions.send({ text: "Refused" });
    });
    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        refusal.message,
      ),
    );

    const { messages } = result.current.source.getView();
    expect(messages.map(({ role }) => role)).toEqual(["user", "assistant"]);
    expect(messages.at(-1)).toMatchObject({
      id: reply.id,
      status: { type: "complete" },
    });
  });

  test("a failure in the middle of a reply marks that reply failed", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      replyStream("Fine."),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
    });
    const earlier = await completeOneTurn(result);

    sendMessages.mockImplementation(async () =>
      failingStream("The stream was lost."),
    );
    act(() => {
      result.current.source.actions.send({ text: "Second" });
    });
    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        "The stream was lost.",
      ),
    );

    const assistants = result.current.source
      .getView()
      .messages.filter(({ role }) => role === "assistant");
    expect(assistants).toHaveLength(2);
    expect(assistants[0]).toMatchObject({
      id: earlier.id,
      status: { type: "complete" },
    });
    expect(assistants[1]).toMatchObject({
      status: { type: "incomplete", reason: "error" },
    });
  });

  test("a failure before any reply marks no earlier reply", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      replyStream("Fine."),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
    });
    const reply = await completeOneTurn(result);

    // The host may have taken this one, so the panel keeps its message.
    sendMessages.mockImplementation(() =>
      Promise.reject(new FlueChatAdmissionError({ kind: "ambiguous" })),
    );
    act(() => {
      result.current.source.actions.send({ text: "Maybe" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "user",
        sendState: "unconfirmed",
      }),
    );

    expect(result.current.source.getView().notice).toBeDefined();
    expect(
      result.current.source
        .getView()
        .messages.find((message) => message.id === reply.id),
    ).toMatchObject({ status: { type: "complete" } });
  });
});

describe("usePanelConversation's failed turn under followed history", () => {
  const followedText = (id: string, role: "user" | "assistant") =>
    ({
      id,
      role,
      parts: [{ type: "text", text: id }],
    }) satisfies PetrinautAiMessage;

  const renderFollowing = () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      replyStream("Fine."),
    );
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages,
    };
    const followMessages = { canReplace: () => true };
    const view = renderConversation({
      transport,
      followMessages,
      messages: [],
    });
    const follow = (messages: PetrinautAiMessage[]) =>
      view.rerender({
        aiAssistant: { transport, followMessages, messages },
      });
    return { ...view, sendMessages, follow };
  };

  const statusOf = (
    result: ReturnType<typeof renderConversation>["result"],
    messageId: string,
  ) =>
    result.current.source
      .getView()
      .messages.find((message) => message.id === messageId);

  test("a snapshot ending in the earlier reply does not give it a failure that ended no reply", async () => {
    const { result, sendMessages, follow } = renderFollowing();
    act(() => {
      result.current.source.actions.send({ text: "First" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "complete" },
      }),
    );
    const completedTurn = [...result.current.panel.messages];
    const reply = completedTurn.at(-1);
    if (reply === undefined) throw new Error("The first turn left no reply.");

    sendMessages.mockImplementation(() =>
      Promise.reject(new FlueChatAdmissionError({ kind: "ambiguous" })),
    );
    act(() => {
      result.current.source.actions.send({ text: "Maybe" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "user",
        sendState: "unconfirmed",
      }),
    );

    follow(completedTurn);
    await waitFor(() => expect(lastMessageOf(result)?.id).toBe(reply.id));
    expect(result.current.source.getView().notice).toBeDefined();
    expect(statusOf(result, reply.id)).toMatchObject({
      status: { type: "complete" },
    });
  });

  test("a snapshot ending in a later reply leaves the failure on the reply that failed", async () => {
    const { result, sendMessages, follow } = renderFollowing();
    sendMessages.mockImplementation(async () =>
      failingStream("The stream was lost."),
    );
    act(() => {
      result.current.source.actions.send({ text: "First" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "incomplete", reason: "error" },
      }),
    );
    const failedTurn = [...result.current.panel.messages];
    const failed = failedTurn.at(-1);
    if (failed === undefined) throw new Error("The failed turn left no reply.");

    follow([
      ...failedTurn,
      followedText("elsewhere-user", "user"),
      followedText("elsewhere-reply", "assistant"),
    ]);
    await waitFor(() =>
      expect(lastMessageOf(result)?.id).toBe("elsewhere-reply"),
    );
    expect(statusOf(result, "elsewhere-reply")).toMatchObject({
      status: { type: "complete" },
    });
    expect(statusOf(result, failed.id)).toMatchObject({
      status: { type: "incomplete", reason: "error" },
    });
  });
});

describe("usePanelConversation's refused Stop", () => {
  const stopFailure = new Error("Durable stop failed");

  /** A reply the test finishes when it chooses. */
  const openReply = () => {
    let finish = () => {};
    const stream = new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const chunk of [
          { type: "start" },
          { type: "start-step" },
          { type: "text-start", id: "reply" },
          { type: "text-delta", id: "reply", delta: "Working" },
        ] satisfies UIMessageChunk[]) {
          controller.enqueue(chunk);
        }
        finish = () => {
          for (const chunk of [
            { type: "text-end", id: "reply" },
            { type: "finish-step" },
            { type: "finish" },
          ] satisfies UIMessageChunk[]) {
            controller.enqueue(chunk);
          }
          controller.close();
        };
      },
    });
    return { stream, finish: () => finish() };
  };

  test("a Stop refused after its reply finished leaves that reply and a later one complete", async () => {
    const reply = openReply();
    let refuseStop = (_error: Error) => {};
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages: async () => reply.stream,
    };
    const followMessages = { canReplace: () => true };
    const requestStop = () =>
      new Promise<never>((_resolve, reject) => {
        refuseStop = reject;
      });
    const { result, rerender } = renderConversation({
      transport,
      followMessages,
      messages: [],
      requestStop,
    });

    act(() => {
      result.current.source.actions.send({ text: "Start" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "running" },
      }),
    );
    const stopped = lastMessageOf(result);
    if (stopped === undefined) throw new Error("The reply never started.");
    act(() => {
      result.current.source.actions.stop();
    });
    act(() => {
      reply.finish();
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        id: stopped.id,
        status: { type: "complete" },
      }),
    );

    rerender({
      aiAssistant: {
        transport,
        followMessages,
        requestStop,
        messages: [
          ...result.current.panel.messages,
          {
            id: "elsewhere-user",
            role: "user",
            parts: [{ type: "text", text: "Elsewhere" }],
          },
          {
            id: "elsewhere-reply",
            role: "assistant",
            parts: [{ type: "text", text: "Elsewhere" }],
          },
        ],
      },
    });
    await waitFor(() =>
      expect(lastMessageOf(result)?.id).toBe("elsewhere-reply"),
    );
    await act(async () => {
      refuseStop(stopFailure);
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        stopFailure.message,
      ),
    );
    const { messages } = result.current.source.getView();
    expect(messages.find(({ id }) => id === "elsewhere-reply")).toMatchObject({
      status: { type: "complete" },
    });
    expect(messages.find(({ id }) => id === stopped.id)).toMatchObject({
      status: { type: "complete" },
    });
  });

  test("a Stop refused before the reply's first part marks no reply", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      replyStream("Fine."),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
      requestStop: () => Promise.reject(stopFailure),
    });
    act(() => {
      result.current.source.actions.send({ text: "First" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "complete" },
      }),
    );
    const earlier = lastMessageOf(result);
    if (earlier === undefined) throw new Error("The first turn left no reply.");

    sendMessages.mockImplementation(
      async () => new ReadableStream<UIMessageChunk>(),
    );
    act(() => {
      result.current.source.actions.send({ text: "Second" });
    });
    await waitFor(() => expect(lastMessageOf(result)?.role).toBe("user"));
    await act(async () => {
      result.current.source.actions.stop();
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        stopFailure.message,
      ),
    );
    expect(
      result.current.source
        .getView()
        .messages.filter(
          (message) =>
            message.role === "assistant" && message.status.type !== "complete",
        ),
    ).toEqual([]);
    expect(
      result.current.source
        .getView()
        .messages.find(({ id }) => id === earlier.id),
    ).toMatchObject({ status: { type: "complete" } });
  });

  test("a Stop refused after its reply failed leaves that reply failed", async () => {
    let refuseStop = (_error: Error) => {};
    let loseStream = () => {};
    const { result } = renderConversation({
      transport: {
        reconnectToStream: async () => null,
        sendMessages: async () =>
          new ReadableStream<UIMessageChunk>({
            start(controller) {
              for (const chunk of [
                { type: "start" },
                { type: "start-step" },
                { type: "text-start", id: "partial" },
                { type: "text-delta", id: "partial", delta: "Partly" },
              ] satisfies UIMessageChunk[]) {
                controller.enqueue(chunk);
              }
              loseStream = () =>
                controller.error(new Error("The stream was lost."));
            },
          }),
      },
      requestStop: () =>
        new Promise<never>((_resolve, reject) => {
          refuseStop = reject;
        }),
    });

    act(() => {
      result.current.source.actions.send({ text: "Start" });
    });
    await waitFor(() => expect(lastMessageOf(result)?.role).toBe("assistant"));
    act(() => {
      result.current.source.actions.stop();
    });
    act(() => {
      loseStream();
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        status: { type: "incomplete", reason: "error" },
      }),
    );
    const failed = lastMessageOf(result);

    await act(async () => {
      refuseStop(stopFailure);
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        stopFailure.message,
      ),
    );
    expect(lastMessageOf(result)).toMatchObject({
      id: failed?.id,
      status: { type: "incomplete", reason: "error" },
    });
  });

  test("a failure in one turn marks nothing in the next, even when a Stop is refused there", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      failingStream("The stream was lost."),
    );
    let refuseStop = (_error: Error) => {};
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
      requestStop: () =>
        new Promise<never>((_resolve, reject) => {
          refuseStop = reject;
        }),
    });

    act(() => {
      result.current.source.actions.send({ text: "First" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "incomplete", reason: "error" },
      }),
    );

    const reply = openReply();
    sendMessages.mockImplementation(async () => reply.stream);
    act(() => {
      result.current.source.actions.send({ text: "Second" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "running" },
      }),
    );
    act(() => {
      result.current.source.actions.stop();
    });
    act(() => {
      reply.finish();
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        status: { type: "complete" },
      }),
    );

    await act(async () => {
      refuseStop(stopFailure);
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        stopFailure.message,
      ),
    );
    expect(
      result.current.source
        .getView()
        .messages.filter(
          (message) =>
            message.role === "assistant" &&
            message.status.type === "incomplete",
        ),
    ).toEqual([]);
  });
});

describe("usePanelConversation's layout consent after a failure", () => {
  test("the answer's follow-up clears the earlier failure, so a refused Stop leaves the continued reply complete", async () => {
    const stopFailure = new Error("Durable stop failed");
    let finishFollowUp = () => {};
    let refuseStop = (_error: Error) => {};
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            for (const chunk of [
              { type: "start" },
              { type: "start-step" },
              {
                type: "tool-input-available",
                toolCallId: "layout",
                toolName: "applyAutoLayout",
                input: { askUserFirst: true },
              },
              { type: "finish-step" },
            ] satisfies UIMessageChunk[]) {
              controller.enqueue(chunk);
            }
          },
          pull(controller) {
            controller.error(new Error("The stream was lost."));
          },
        }),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
      requestStop: () =>
        new Promise<never>((_resolve, reject) => {
          refuseStop = reject;
        }),
    });

    act(() => {
      result.current.source.actions.send({ text: "Lay it out" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "incomplete", reason: "error" },
      }),
    );
    const reply = lastMessageOf(result);

    sendMessages.mockImplementation(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "start-step" });
            finishFollowUp = () => {
              for (const chunk of [
                { type: "text-start", id: "after" },
                { type: "text-delta", id: "after", delta: "Left as is." },
                { type: "text-end", id: "after" },
                { type: "finish-step" },
                { type: "finish" },
              ] satisfies UIMessageChunk[]) {
                controller.enqueue(chunk);
              }
              controller.close();
            };
          },
        }),
    );
    act(() => {
      void result.current.panel.onInteractiveToolSubmit({
        toolCallId: "layout",
        toolName: "applyAutoLayout",
        output: { applied: false },
      });
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        id: reply?.id,
        status: { type: "running" },
      }),
    );
    act(() => {
      result.current.source.actions.stop();
    });
    act(() => {
      finishFollowUp();
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        status: { type: "complete" },
      }),
    );

    await act(async () => {
      refuseStop(stopFailure);
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        stopFailure.message,
      ),
    );
    expect(lastMessageOf(result)).toMatchObject({
      id: reply?.id,
      status: { type: "complete" },
    });
  });
});

describe("usePanelConversation's retry", () => {
  test("retrySend resends the kept message under its id and keeps the draft", async () => {
    // A send the host never accepted may not have reached the record, so the
    // panel keeps its message to retry.
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.reject(new Error("The network was down.")),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
    });
    // Stands in for the composer, which holds the draft under the provider.
    let draft = "";
    result.current.composerHandleRef.current = {
      getText: () => draft,
      setText: (text) => {
        draft = text;
      },
    };

    act(() => {
      result.current.source.actions.send({ text: "Keep me" });
    });
    await waitFor(() =>
      expect(
        result.current.source
          .getView()
          .messages.find((message) => message.role === "user"),
      ).toMatchObject({ sendState: "unconfirmed" }),
    );
    const kept = result.current.source
      .getView()
      .messages.find((message) => message.role === "user");
    if (kept === undefined) throw new Error("The failed send kept no message.");

    draft = "A new draft";
    sendMessages.mockImplementation(async () => replyStream("Got it."));
    act(() => {
      result.current.source.actions.retrySend(kept.id);
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(2));

    const resent = sendMessages.mock.calls[1]?.[0].messages as
      | PetrinautAiMessage[]
      | undefined;
    const resentUsers = resent?.filter((message) => message.role === "user");
    expect(resentUsers).toHaveLength(1);
    expect(resentUsers?.[0]).toMatchObject({
      id: kept.id,
      parts: [{ type: "text", text: "Keep me" }],
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "complete" },
      }),
    );
    expect(draft).toBe("A new draft");
  });

  // The refusal answers only the retry: the first attempt may have arrived.
  test.each([429, 401])(
    "a refused retrySend (%i) keeps the message unconfirmed and retryable",
    async (status) => {
      const sendMessages = vi
        .fn<PetrinautAiTransport["sendMessages"]>()
        .mockRejectedValueOnce(
          new FlueChatAdmissionError({ kind: "ambiguous" }),
        )
        .mockRejectedValueOnce(
          new FlueChatAdmissionError({ kind: "rejected", status }),
        )
        .mockImplementation(async () => replyStream("Got it."));
      const { result } = renderConversation({
        transport: { reconnectToStream: async () => null, sendMessages },
      });
      const userMessages = () =>
        result.current.source
          .getView()
          .messages.filter((message) => message.role === "user");

      act(() => {
        result.current.source.actions.send({ text: "Maybe" });
      });
      await waitFor(() =>
        expect(userMessages()).toMatchObject([{ sendState: "unconfirmed" }]),
      );
      const kept = userMessages()[0];
      if (kept === undefined)
        throw new Error("The failed send kept no message.");

      act(() => {
        result.current.source.actions.retrySend(kept.id);
      });
      await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(userMessages()).toMatchObject([
          { id: kept.id, sendState: "unconfirmed" },
        ]),
      );

      act(() => {
        result.current.source.actions.retrySend(kept.id);
      });
      await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(3));
      await waitFor(() =>
        expect(lastMessageOf(result)).toMatchObject({
          role: "assistant",
          status: { type: "complete" },
        }),
      );
      expect(userMessages()).toHaveLength(1);
      expect(userMessages()[0]).not.toHaveProperty("sendState");
    },
  );

  test("retrySend sends nothing for a message that is not unconfirmed", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      replyStream("Got it."),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
    });

    act(() => {
      result.current.source.actions.send({ text: "Delivered" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "complete" },
      }),
    );
    const delivered = result.current.source
      .getView()
      .messages.find((message) => message.role === "user");
    if (delivered === undefined) throw new Error("The send kept no message.");
    expect(delivered).not.toHaveProperty("sendState");

    act(() => {
      result.current.source.actions.retrySend(delivered.id);
    });
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    expect(sendMessages).toHaveBeenCalledTimes(1);
  });
});

describe("usePanelConversation's staleness", () => {
  test("outOfDate follows the host's messagesOutOfDate", () => {
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages: async () => replyStream("Unused"),
    };
    const { result, rerender } = renderConversation({
      transport,
      messagesOutOfDate: true,
    });
    expect(result.current.source.getView().outOfDate).toBe(true);
    rerender({ aiAssistant: { transport, messagesOutOfDate: false } });
    expect(result.current.source.getView().outOfDate).toBe(false);
  });
});

describe("usePanelConversation's sending mark", () => {
  const history: PetrinautAiMessage[] = [
    { id: "u0", role: "user", parts: [{ type: "text", text: "Hi" }] },
    { id: "a0", role: "assistant", parts: [{ type: "text", text: "Hello" }] },
  ];

  /** History from another page, which opens the window when it arrives. */
  const followed: PetrinautAiMessage[] = [
    ...history,
    {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "From elsewhere" }],
    },
  ];

  /**
   * A host that admits a send at once and hasn't started its reply, so
   * admission lands inside the 80 ms window that holds back the new user
   * message when history has just been published.
   */
  const admittingAtOnce = () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "start" });
          },
        }),
    );
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages,
    };
    return {
      sendMessages,
      transport,
      followMessages: { canReplace: () => true },
    };
  };

  test("a send the host admits before the next message publication is still published marked as sending", async () => {
    const { sendMessages, transport, followMessages } = admittingAtOnce();
    const { result, rerender } = renderConversation({
      transport,
      followMessages,
      messages: history,
    });
    const published: ReturnType<typeof result.current.source.getView>[] = [];
    result.current.source.subscribe(() => {
      published.push(result.current.source.getView());
    });

    // Followed history arrives, opening the window; a send from outside the
    // composer follows inside it.
    act(() => {
      rerender({
        aiAssistant: { transport, followMessages, messages: followed },
      });
    });
    act(() => {
      result.current.panel.submitUserText("Next");
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        result.current.source
          .getView()
          .messages.filter((message) => message.role === "user"),
        "the two followed user messages and the new one",
      ).toHaveLength(3),
    );

    const seen = published.map((view) =>
      view.messages.flatMap((message) =>
        message.role === "user"
          ? [`${message.id}:${message.sendState ?? "-"}`]
          : [],
      ),
    );
    const sentId = result.current.source
      .getView()
      .messages.findLast((message) => message.role === "user")?.id;
    expect(
      published.some((view) =>
        view.messages.some(
          (message) =>
            message.role === "user" &&
            message.id === sentId &&
            message.sendState === "sending",
        ),
      ),
      `no published view showed the new message sending: ${JSON.stringify(seen)}`,
    ).toBe(true);
    expect(
      published.flatMap((view) =>
        view.messages.flatMap((message) =>
          message.id === "a0" && message.role === "assistant"
            ? [message.status.type]
            : [],
        ),
      ),
      "the previous answer never runs while the send isn't shown",
    ).not.toContain("running");
    await waitFor(() =>
      expect(
        result.current.source.getView().messages.at(-1),
        "the mark goes once a view has shown it",
      ).not.toHaveProperty("sendState"),
    );
  });

  test("the thread takes a reader scrolled up to the end on such a send", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        public disconnect() {}
        public observe() {}
        public unobserve() {}
      },
    );
    const { sendMessages, transport, followMessages } = admittingAtOnce();
    const props = {
      aiAssistant: {
        transport,
        followMessages,
        messages: history,
      },
    };
    // A send from outside the composer, as a prompt chip makes.
    let sendFromOutside: ((text: string) => void) | undefined;
    const keepSend = (send: (text: string) => void) => {
      sendFromOutside = send;
    };
    const Panel = ({
      aiAssistant,
      onSendReady,
    }: typeof props & { onSendReady: typeof keepSend }) => {
      const conversation = usePanelConversation({
        aiAssistant,
        api: createTestEditorApi(),
        isOpen: true,
      });
      const { submitUserText } = conversation.panel;
      useEffect(() => {
        onSendReady(submitUserText);
      });
      return (
        <ConversationRuntimeProvider source={conversation.source}>
          <Thread />
        </ConversationRuntimeProvider>
      );
    };
    const settle = () =>
      act(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => resolve());
          }),
      );
    const { rerender } = render(<Panel {...props} onSendReady={keepSend} />);
    await settle();

    // A scrolling geometry for jsdom's viewport, as the thread's own tests
    // give it, with the reader scrolled up from the end.
    const viewport = screen.getByTestId("ai-transcript");
    const visibleHeight = 200;
    let height = 1000;
    Object.defineProperty(viewport, "scrollHeight", {
      configurable: true,
      get: () => height,
    });
    Object.defineProperty(viewport, "clientHeight", {
      configurable: true,
      value: visibleHeight,
    });
    viewport.scrollTo = ((options?: ScrollToOptions) => {
      viewport.scrollTop = Math.min(options?.top ?? 0, height - visibleHeight);
    }) as typeof viewport.scrollTo;
    const readerScrollsTo = (scrollTop: number) =>
      act(() => {
        viewport.scrollTop = scrollTop;
        fireEvent.scroll(viewport);
      });

    readerScrollsTo(height - visibleHeight);
    readerScrollsTo(100);
    expect(
      screen.queryByRole("button", { name: "Scroll to latest" }),
    ).not.toBeNull();

    // Followed history arrives, leaving the reader where they are, and the
    // send follows inside the window it opens.
    height += 120;
    act(() => {
      rerender(
        <Panel
          aiAssistant={{
            transport,
            followMessages,
            messages: followed,
          }}
          onSendReady={keepSend}
        />,
      );
    });
    expect(viewport.scrollTop).toBe(100);
    act(() => {
      sendFromOutside?.("Next");
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getAllByText("Next").length).toBeGreaterThan(0),
    );
    await settle();
    expect(viewport.scrollTop).toBe(height - visibleHeight);
  });
});

describe("usePanelConversation's response while a send is out", () => {
  const history: PetrinautAiMessage[] = [
    { id: "u0", role: "user", parts: [{ type: "text", text: "Hi" }] },
    { id: "a0", role: "assistant", parts: [{ type: "text", text: "Hello" }] },
  ];

  /** A stream that writes `chunks` and stays open, as a reply still running. */
  const openStream = (chunks: UIMessageChunk[]) =>
    new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
      },
    });

  const streamingText = (text: string): UIMessageChunk[] => [
    { type: "start" },
    { type: "start-step" },
    { type: "text-start", id: "reply" },
    { type: "text-delta", id: "reply", delta: text },
  ];

  const textOf = (message: ConversationMessage | undefined) =>
    message?.parts.flatMap((part) => (part.type === "text" ? [part.text] : []));

  test("a send admitted at once leaves the previous answer complete in every published view", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      openStream([{ type: "start" }]),
    );
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages,
    };
    const followMessages = { canReplace: () => true };
    const { result, rerender } = renderConversation({
      transport,
      followMessages,
      messages: history,
    });
    const published: ReturnType<typeof result.current.source.getView>[] = [];
    result.current.source.subscribe(() => {
      published.push(result.current.source.getView());
    });

    // Followed history arrives, so the AI SDK holds the next message back,
    // and the send follows inside that window.
    act(() => {
      rerender({
        aiAssistant: {
          transport,
          followMessages,
          messages: [
            ...history,
            {
              id: "u1",
              role: "user",
              parts: [{ type: "text", text: "From elsewhere" }],
            },
          ],
        },
      });
    });
    act(() => {
      result.current.panel.submitUserText("Next");
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(textOf(lastMessageOf(result))).toEqual(["Next"]),
    );
    expect(
      published.flatMap((view) =>
        view.messages.flatMap((message) =>
          message.id === "a0" && message.role === "assistant"
            ? [message.status.type]
            : [],
        ),
      ),
      "the previous answer never runs while the send isn't in the messages",
    ).not.toContain("running");
  });

  test("the reply runs while it streams when the host's display leaves the sent message out", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      openStream(streamingText("Fresh reply")),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
      messages: history,
      mapMessagesForDisplay: (messages) =>
        messages.filter(
          (message) =>
            !(
              message.role === "user" &&
              message.parts.some(
                (part) => part.type === "text" && part.text === "Next",
              )
            ),
        ),
    });

    act(() => {
      result.current.panel.submitUserText("Next");
    });
    await waitFor(() =>
      expect(textOf(lastMessageOf(result))).toEqual(["Fresh reply"]),
    );
    expect(lastMessageOf(result)).toMatchObject({
      role: "assistant",
      status: { type: "running" },
    });
  });

  test("a typed answer to a pending tool keeps the reply it continues running", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      replyStream("Unused"),
    );
    sendMessages.mockImplementationOnce(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            for (const chunk of [
              { type: "start" },
              { type: "start-step" },
              {
                type: "tool-input-available",
                dynamic: true,
                toolCallId: "question-1",
                toolName: "answerQuestion",
                input: { question: "Which environment?" },
              },
              { type: "finish-step" },
              { type: "finish" },
            ] satisfies UIMessageChunk[]) {
              controller.enqueue(chunk);
            }
            controller.close();
          },
        }),
    );
    sendMessages.mockImplementationOnce(async () =>
      openStream([
        { type: "start-step" },
        { type: "text-start", id: "after" },
        { type: "text-delta", id: "after", delta: "Production it is" },
      ]),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
      interactiveTools: [
        definePetrinautAiInteractiveTool({
          toolName: "answerQuestion",
          inputParser: {
            parse: (raw: unknown) => raw as { question: string },
          },
          outputParser: { parse: (raw: unknown) => raw as { answer: string } },
          fromComposerText: ({ text }) => ({ answer: text }),
          component: () => null,
        }),
      ],
    });

    act(() => {
      result.current.panel.submitUserText("Ask me");
    });
    await waitFor(() => expect(result.current.panel.status).toBe("ready"));
    const reply = lastMessageOf(result);
    act(() => {
      result.current.panel.submitUserText("Production");
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(textOf(lastMessageOf(result))).toEqual(["Production it is"]),
    );
    expect(lastMessageOf(result)).toMatchObject({
      id: reply?.id,
      status: { type: "running" },
    });
  });

  test("retrySend's reply runs while it streams", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.reject(new Error("The network was down.")),
    );
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
      messages: history,
    });
    act(() => {
      result.current.panel.submitUserText("Keep me");
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({ sendState: "unconfirmed" }),
    );
    const kept = lastMessageOf(result);
    if (kept === undefined) throw new Error("The failed send kept no message.");

    sendMessages.mockImplementation(async () =>
      openStream(streamingText("Got it")),
    );
    act(() => {
      result.current.source.actions.retrySend(kept.id);
    });
    await waitFor(() =>
      expect(textOf(lastMessageOf(result))).toEqual(["Got it"]),
    );
    expect(lastMessageOf(result)).toMatchObject({
      role: "assistant",
      status: { type: "running" },
    });
  });

  test("a send whose turn ends before its message arrives doesn't hold back a later run's reply", async () => {
    // A host that refuses the send outright: the message never reaches the
    // conversation's messages.
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.reject(
        new FlueChatAdmissionError({ kind: "rejected", status: 400 }),
      ),
    );
    const consent: PetrinautAiMessage = {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-applyAutoLayout",
          toolCallId: "layout",
          state: "input-available",
          input: { askUserFirst: true },
        } as PetrinautAiMessage["parts"][number],
      ],
    };
    const { result } = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
      messages: [...history, consent],
    });
    act(() => {
      result.current.panel.submitUserText("Next");
    });
    await waitFor(() => expect(result.current.panel.status).toBe("error"));

    sendMessages.mockImplementation(async () =>
      openStream([
        { type: "start-step" },
        { type: "text-start", id: "after" },
        { type: "text-delta", id: "after", delta: "Left as is" },
      ]),
    );
    act(() => {
      void result.current.panel.onInteractiveToolSubmit({
        toolCallId: "layout",
        toolName: "applyAutoLayout",
        output: { applied: false },
      });
    });
    await waitFor(() =>
      expect(textOf(lastMessageOf(result))).toContain("Left as is"),
    );
    expect(lastMessageOf(result)).toMatchObject({
      id: "a1",
      status: { type: "running" },
    });
  });
});
