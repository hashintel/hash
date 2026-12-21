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

import { createJsonDocHandle } from "@hashintel/petrinaut-core";
import { FlueChatAdmissionError } from "@local/flue-aisdk-transport";

import { definePetrinautAiInteractiveTool } from "../../../tools/ai-interactive-tool";
import { Thread } from "../../chat/thread";
import { createTestEditorApi } from "../../testing/create-test-editor-api";
import { ConversationRuntimeProvider } from "../../thread-runtime";
import {
  toolCallsTakingTypedText,
  usePanelConversation,
} from "./use-panel-conversation";

import type {
  PetrinautAiMessage,
  PetrinautAiTransport,
} from "../../../hosts/petrinaut/chat-message";
import type { ConversationMessage } from "../../../thread/view";
import type { PetrinautAiAssistant } from "../petrinaut";
import type { UIMessageChunk } from "ai";

// The early edit check reads the editor's read-only state through a hook that
// needs the editor's providers; these tests have none and never edit.
vi.mock("../temporary-editor-compat", () => ({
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
  test("a dismissed stream failure stays dismissed in the view, across Clear, until another send fails", async () => {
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

describe("the thread over usePanelConversation", () => {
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

  const visibleHeight = 200;

  /** Lets the viewport's pending scroll and its content observers run. */
  const settle = () =>
    act(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve());
        }),
    );

  /** Lets the AI SDK's 80 ms hold on new messages pass. */
  const pastTheWindow = () =>
    act(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 120);
        }),
    );

  /**
   * The real hook under the real thread, with history mounted, followed
   * history arrived and the reader scrolled up from the end. By default the
   * host admits each send at once and hasn't started its reply, so admission
   * lands inside the 80 ms window that holds back the new user message.
   */
  const mountScrolledUp = async (
    aiAssistant: Partial<PetrinautAiAssistant> = {},
  ) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        public disconnect() {}
        public observe() {}
        public unobserve() {}
      },
    );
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
    const followMessages = { canReplace: () => true };
    const api = createTestEditorApi();
    const latest: { panel?: ReturnType<typeof usePanelConversation>["panel"] } =
      {};
    const Panel = ({ messages }: { messages: PetrinautAiMessage[] }) => {
      const conversation = usePanelConversation({
        aiAssistant: { transport, followMessages, ...aiAssistant, messages },
        api,
        isOpen: true,
      });
      useEffect(() => {
        latest.panel = conversation.panel;
      });
      return (
        <ConversationRuntimeProvider source={conversation.source}>
          <Thread sendCount={conversation.panel.sendCount} />
        </ConversationRuntimeProvider>
      );
    };
    const { rerender } = render(<Panel messages={history} />);
    await settle();

    // A scrolling geometry for jsdom's viewport, as the thread's own tests
    // give it.
    const viewport = screen.getByTestId("ai-transcript");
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
    const panel = () => {
      if (latest.panel === undefined) throw new Error("The panel never drew.");
      return latest.panel;
    };
    const follow = (messages: PetrinautAiMessage[]) => {
      height += 120;
      act(() => {
        rerender(<Panel messages={messages} />);
      });
    };

    readerScrollsTo(height - visibleHeight);
    readerScrollsTo(100);
    expect(
      screen.queryByRole("button", { name: "Scroll to latest" }),
    ).not.toBeNull();
    // Followed history arrives and leaves the reader where they are.
    follow(followed);
    await settle();
    expect(viewport.scrollTop).toBe(100);

    return {
      sendMessages,
      panel,
      follow,
      readerScrollsTo,
      scrollTop: () => viewport.scrollTop,
      bottom: () => height - visibleHeight,
    };
  };

  test("a send from outside the composer, admitted at once, takes the reader to the end", async () => {
    const thread = await mountScrolledUp();
    // A send from outside the composer, as a prompt chip makes.
    act(() => {
      thread.panel().submitUserText("Next");
    });
    await waitFor(() => expect(thread.sendMessages).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getAllByText("Next").length).toBeGreaterThan(0),
    );
    await settle();
    expect(thread.scrollTop()).toBe(thread.bottom());
  });

  test("the same send takes the reader to the end when the host's display leaves its message out", async () => {
    const thread = await mountScrolledUp({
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
      thread.panel().submitUserText("Next");
    });
    await waitFor(() => expect(thread.sendMessages).toHaveBeenCalledTimes(1));
    await pastTheWindow();
    await settle();
    expect(screen.queryByText("Next")).toBeNull();
    expect(thread.scrollTop()).toBe(thread.bottom());
  });

  test("followed history holding a message sent before a Clear leaves a reader scrolled up where they are", async () => {
    const thread = await mountScrolledUp();
    act(() => {
      thread.panel().submitUserText("Next");
    });
    await waitFor(() => expect(thread.sendMessages).toHaveBeenCalledTimes(1), {
      interval: 1,
    });
    // Cleared inside the window, before any view showed the message.
    act(() => {
      thread.panel().onClearMessages();
    });
    const sent = thread.sendMessages.mock.calls[0]?.[0].messages.at(-1);
    if (sent === undefined) throw new Error("The send carried no message.");

    thread.follow([...history]);
    await pastTheWindow();
    await settle();
    thread.readerScrollsTo(thread.bottom());
    thread.readerScrollsTo(100);
    thread.follow([...history, sent]);
    await pastTheWindow();
    await settle();
    expect(screen.getAllByText("Next").length).toBeGreaterThan(0);
    expect(thread.scrollTop()).toBe(100);
  });

  test("an automatic follow-up leaves a reader scrolled up where they are", async () => {
    const execute = vi.fn(() => ({ done: true as const }));
    const thread = await mountScrolledUp({
      documentHandle: createJsonDocHandle({
        id: "automatic-follow-up",
        initial: {
          places: [],
          transitions: [],
          types: [],
          parameters: [],
          differentialEquations: [],
          components: [],
          componentInstances: [],
        },
      }),
      automaticTools: [
        {
          toolName: "hostAutomatic",
          inputParser: { parse: (raw: unknown) => raw as { value: number } },
          outputParser: { parse: (raw: unknown) => raw as { done: true } },
          execute,
        },
      ],
    });
    let callTheTool = () => {};
    thread.sendMessages.mockImplementationOnce(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "start" });
            callTheTool = () => {
              for (const chunk of [
                { type: "start-step" },
                {
                  type: "tool-input-available",
                  dynamic: true,
                  toolCallId: "automatic-1",
                  toolName: "hostAutomatic",
                  input: { value: 1 },
                },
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
    thread.sendMessages.mockImplementationOnce(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            for (const chunk of [
              { type: "start-step" },
              { type: "text-start", id: "after" },
              { type: "text-delta", id: "after", delta: "Followed up" },
            ] satisfies UIMessageChunk[]) {
              controller.enqueue(chunk);
            }
          },
        }),
    );
    act(() => {
      thread.panel().submitUserText("Go");
    });
    await waitFor(() => expect(thread.sendMessages).toHaveBeenCalledTimes(1));
    await settle();
    expect(thread.scrollTop(), "the send itself goes to the end").toBe(
      thread.bottom(),
    );

    thread.readerScrollsTo(100);
    act(() => {
      callTheTool();
    });
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(thread.sendMessages).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getAllByText("Followed up").length).toBeGreaterThan(0),
    );
    await settle();
    expect(thread.scrollTop()).toBe(100);
    expect(thread.panel().sendCount, "the follow-up is no send").toBe(1);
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

  const leavesOutNext = (messages: PetrinautAiMessage[]) =>
    messages.filter(
      (message) =>
        !(
          message.role === "user" &&
          message.parts.some(
            (part) => part.type === "text" && part.text === "Next",
          )
        ),
    );

  test.each([
    ["when the host's display leaves the sent message out", leavesOutNext],
    ["when the display shows every message", undefined],
  ])(
    "the previous answer stays complete until the reply's first chunk, and the reply runs from it, %s",
    async (_display, mapMessagesForDisplay) => {
      let writeReply = (_chunks: UIMessageChunk[]) => {};
      const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
        async () =>
          new ReadableStream<UIMessageChunk>({
            start(controller) {
              writeReply = (chunks) => {
                for (const chunk of chunks) controller.enqueue(chunk);
              };
            },
          }),
      );
      const { result } = renderConversation({
        transport: { reconnectToStream: async () => null, sendMessages },
        messages: history,
        ...(mapMessagesForDisplay === undefined
          ? {}
          : { mapMessagesForDisplay }),
      });
      const published: ReturnType<typeof result.current.source.getView>[] = [];
      result.current.source.subscribe(() => {
        published.push(result.current.source.getView());
      });
      const previousAnswerStatuses = () =>
        published.flatMap((view) =>
          view.messages.flatMap((message) =>
            message.id === "a0" && message.role === "assistant"
              ? [message.status.type]
              : [],
          ),
        );

      act(() => {
        result.current.panel.submitUserText("Next");
      });
      await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(1));
      // Past the AI SDK's 80 ms hold, so the conversation's own messages hold
      // the send while its reply hasn't begun.
      await act(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(resolve, 120);
          }),
      );
      expect(result.current.panel.status).toBe("submitted");
      expect(previousAnswerStatuses()).not.toContain("running");
      expect(
        result.current.source
          .getView()
          .messages.find((message) => message.id === "a0"),
      ).toMatchObject({ status: { type: "complete" } });

      act(() => {
        writeReply([{ type: "start", messageId: "a1" }]);
      });
      await waitFor(() =>
        expect(lastMessageOf(result)).toMatchObject({
          id: "a1",
          role: "assistant",
          status: { type: "running" },
        }),
      );
      expect(previousAnswerStatuses()).not.toContain("running");
      expect(
        result.current.source
          .getView()
          .messages.find((message) => message.id === "a0"),
      ).toMatchObject({ status: { type: "complete" } });
    },
  );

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
    expect(
      result.current.panel.sendCount,
      "the message and the typed answer are each a send",
    ).toBe(2);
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
    expect(
      result.current.panel.sendCount,
      "the failed send and its retry are each a send",
    ).toBe(2);
  });

  test("a carded answer to a pending tool keeps the reply it continues running", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>();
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
      void result.current.panel.onInteractiveToolSubmit({
        toolCallId: "question-1",
        toolName: "answerQuestion",
        output: { answer: "Production" },
      });
    });
    await waitFor(() =>
      expect(textOf(lastMessageOf(result))).toEqual(["Production it is"]),
    );
    expect(lastMessageOf(result)).toMatchObject({
      id: reply?.id,
      status: { type: "running" },
    });
    expect(
      result.current.panel.sendCount,
      "the message and the carded answer are each a send",
    ).toBe(2);
    act(() => {
      result.current.panel.onClearMessages();
    });
    expect(result.current.panel.sendCount, "Clear is no send").toBe(2);
  });
});

describe("usePanelConversation's endings while a run settles", () => {
  type Recorded = {
    readonly view: ReturnType<
      ReturnType<
        typeof renderConversation
      >["result"]["current"]["source"]["getView"]
    >;
    readonly awaitingReplyToSend: boolean;
  };

  /**
   * Published views that show this turn's reply ended while the send still
   * counts as awaiting its reply: the thread would draw its working row
   * under that ending. Each test here has one turn, so any ended reply is
   * this turn's.
   */
  const endedWhileAwaitingReply = (records: readonly Recorded[]) =>
    records.filter(
      ({ view, awaitingReplyToSend }) =>
        view.isRunning &&
        awaitingReplyToSend &&
        view.messages.some(
          (message) =>
            message.role === "assistant" &&
            message.status.type === "incomplete",
        ),
    );

  /** A reply that has started streaming text, and the means to end it. */
  const streamingReply = () => {
    let controls: ReadableStreamDefaultController<UIMessageChunk> | undefined;
    const stream = new ReadableStream<UIMessageChunk>({
      start(controller) {
        controls = controller;
        for (const chunk of [
          { type: "start" },
          { type: "start-step" },
          { type: "text-start", id: "reply" },
          { type: "text-delta", id: "reply", delta: "Working" },
        ] satisfies UIMessageChunk[]) {
          controller.enqueue(chunk);
        }
      },
    });
    const write = (chunks: UIMessageChunk[]) => {
      for (const chunk of chunks) controls?.enqueue(chunk);
    };
    return {
      stream,
      markStopped: () => {
        write([
          { type: "message-metadata", messageMetadata: { stopped: true } },
        ]);
      },
      markFailed: () => {
        write([
          { type: "message-metadata", messageMetadata: { failed: true } },
        ]);
      },
      end: () => {
        write([{ type: "finish" }]);
        controls?.close();
      },
      finish: () => {
        write([
          { type: "text-end", id: "reply" },
          { type: "finish-step" },
          { type: "finish" },
        ]);
        controls?.close();
      },
    };
  };

  /** Each published view, with whether the send awaited its reply then. */
  const recorded = (
    aiAssistant: PetrinautAiAssistant,
  ): ReturnType<typeof renderConversation> & { records: Recorded[] } => {
    const rendered = renderConversation(aiAssistant);
    const records: Recorded[] = [];
    rendered.result.current.source.subscribe(() => {
      records.push({
        view: rendered.result.current.source.getView(),
        awaitingReplyToSend: rendered.result.current.panel.awaitingReplyToSend,
      });
    });
    return { ...rendered, records };
  };

  const settled = async (
    result: ReturnType<typeof renderConversation>["result"],
  ) =>
    waitFor(() =>
      expect(result.current.source.getView().isRunning).toBe(false),
    );

  test("a Stop the host accepts while a reply streams", async () => {
    const reply = streamingReply();
    const { result, records } = recorded({
      transport: {
        reconnectToStream: async () => null,
        sendMessages: async () => reply.stream,
      },
      requestStop: async () => "stop-requested",
    });
    act(() => {
      result.current.source.actions.send({ text: "Go" });
    });
    await waitFor(() => expect(lastMessageOf(result)?.role).toBe("assistant"));
    act(() => {
      result.current.source.actions.stop();
    });
    await settled(result);
    expect(lastMessageOf(result)).toMatchObject({
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(endedWhileAwaitingReply(records)).toEqual([]);
  });

  test("a Stop the host ends on the record while the reply streams", async () => {
    const reply = streamingReply();
    const { result, records } = recorded({
      transport: {
        reconnectToStream: async () => null,
        sendMessages: async () => reply.stream,
      },
      requestStop: async () => "already-settled",
    });
    act(() => {
      result.current.source.actions.send({ text: "Go" });
    });
    await waitFor(() => expect(lastMessageOf(result)?.role).toBe("assistant"));
    await act(async () => {
      result.current.source.actions.stop();
      await Promise.resolve();
    });
    // The record marks the reply stopped before its stream ends.
    act(() => {
      reply.markStopped();
    });
    await act(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 120);
        }),
    );
    act(() => {
      reply.end();
    });
    await settled(result);
    expect(lastMessageOf(result)).toMatchObject({
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(
      records.some(({ view }) => {
        const last = view.messages.at(-1);
        return (
          view.isRunning &&
          view.stopPending &&
          last?.role === "assistant" &&
          last.status.type === "incomplete"
        );
      }),
      "the record's ending shows while the run settles, under its pending Stop",
    ).toBe(true);
    expect(endedWhileAwaitingReply(records)).toEqual([]);
  });

  test.each([
    ["stopped", "cancelled", "markStopped"],
    ["failed", "error", "markFailed"],
  ] as const)(
    "the host ends the reply %s on its own while the stream stays open",
    async (_ending, reason, markEnded) => {
      const reply = streamingReply();
      const { result, records } = recorded({
        transport: {
          reconnectToStream: async () => null,
          sendMessages: async () => reply.stream,
        },
      });
      act(() => {
        result.current.source.actions.send({ text: "Go" });
      });
      await waitFor(() =>
        expect(lastMessageOf(result)?.role).toBe("assistant"),
      );
      expect(
        result.current.panel.awaitingReplyToSend,
        "the reply has begun",
      ).toBe(false);
      act(() => {
        reply[markEnded]();
      });
      await waitFor(() =>
        expect(lastMessageOf(result)).toMatchObject({
          status: { type: "incomplete", reason },
        }),
      );
      // The stream stays open past the AI SDK's 80 ms hold.
      await act(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(resolve, 120);
          }),
      );
      expect(result.current.source.getView()).toMatchObject({
        isRunning: true,
        stopPending: false,
      });
      expect(result.current.panel.awaitingReplyToSend).toBe(false);
      act(() => {
        reply.end();
      });
      await settled(result);
      expect(
        records.some(({ view, awaitingReplyToSend }) => {
          const last = view.messages.at(-1);
          return (
            view.isRunning &&
            !view.stopPending &&
            !awaitingReplyToSend &&
            last?.role === "assistant" &&
            last.status.type === "incomplete"
          );
        }),
        "the host's ending shows while the run stays open, with no Stop and no send awaiting",
      ).toBe(true);
      expect(endedWhileAwaitingReply(records)).toEqual([]);
    },
  );

  test("a Stop before any reply", async () => {
    const { result, records } = recorded({
      transport: {
        reconnectToStream: async () => null,
        sendMessages: async () => new ReadableStream<UIMessageChunk>(),
      },
    });
    act(() => {
      result.current.source.actions.send({ text: "Go" });
    });
    await waitFor(() => expect(lastMessageOf(result)?.role).toBe("user"));
    act(() => {
      result.current.source.actions.stop();
    });
    await settled(result);
    expect(lastMessageOf(result)).toMatchObject({
      role: "assistant",
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(endedWhileAwaitingReply(records)).toEqual([]);
  });

  test("a refused Stop, after which the reply finishes", async () => {
    const reply = streamingReply();
    const { result, records } = recorded({
      transport: {
        reconnectToStream: async () => null,
        sendMessages: async () => reply.stream,
      },
      requestStop: () => Promise.reject(new Error("Durable stop failed")),
    });
    act(() => {
      result.current.source.actions.send({ text: "Go" });
    });
    await waitFor(() => expect(lastMessageOf(result)?.role).toBe("assistant"));
    await act(async () => {
      result.current.source.actions.stop();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(result.current.source.getView().notice?.message).toBe(
        "Durable stop failed",
      ),
    );
    act(() => {
      reply.finish();
    });
    await settled(result);
    expect(endedWhileAwaitingReply(records)).toEqual([]);
  });

  test("a failure that ends a reply", async () => {
    const { result, records } = recorded({
      transport: {
        reconnectToStream: async () => null,
        sendMessages: async () => failingStream("The stream was lost."),
      },
    });
    act(() => {
      result.current.source.actions.send({ text: "Go" });
    });
    await waitFor(() =>
      expect(lastMessageOf(result)).toMatchObject({
        role: "assistant",
        status: { type: "incomplete", reason: "error" },
      }),
    );
    await settled(result);
    expect(endedWhileAwaitingReply(records)).toEqual([]);
  });
});

describe("typed text answers only a pending tool the thread still shows", () => {
  const answerTool = definePetrinautAiInteractiveTool({
    toolName: "answerQuestion",
    inputParser: { parse: (raw: unknown) => raw as { question: string } },
    outputParser: { parse: (raw: unknown) => raw as { answer: string } },
    fromComposerText: ({ text }) => ({ answer: text }),
    component: () => null,
  });

  const userMessage = (id: string, text: string): PetrinautAiMessage => ({
    id,
    role: "user",
    parts: [{ type: "text", text }],
  });
  const askingReply = (id: string, toolCallId: string): PetrinautAiMessage => ({
    id,
    role: "assistant",
    parts: [
      {
        type: "dynamic-tool",
        toolCallId,
        toolName: "answerQuestion",
        state: "input-available",
        input: { question: "Which environment?" },
      },
    ],
  });
  const textReply = (id: string, text: string): PetrinautAiMessage => ({
    id,
    role: "assistant",
    parts: [{ type: "text", text }],
  });

  const callIdsOf = (calls: ReturnType<typeof toolCallsTakingTypedText>) =>
    calls.map(({ part }) => part.toolCallId);

  test("a call on a reply a later message follows is not taken", () => {
    const messages = [
      userMessage("u1", "Ask me"),
      askingReply("a1", "question-1"),
      userMessage("u2", "Something else"),
      textReply("a2", "Sure"),
    ];
    expect(
      callIdsOf(
        toolCallsTakingTypedText({
          messages,
          displayedMessages: messages,
          interactiveTools: [answerTool],
          deliveredHere: () => true,
        }),
      ),
    ).toEqual([]);
  });

  test("a call on the latest reply is taken", () => {
    const messages = [
      userMessage("u1", "Ask me"),
      askingReply("a1", "question-1"),
    ];
    expect(
      callIdsOf(
        toolCallsTakingTypedText({
          messages,
          displayedMessages: messages,
          interactiveTools: [answerTool],
          deliveredHere: () => true,
        }),
      ),
    ).toEqual(["question-1"]);
  });

  test("a call whose input its tool's parser rejects is not taken", () => {
    const strictTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => {
          if (
            typeof (raw as { scenarioId?: unknown }).scenarioId !== "string"
          ) {
            throw new Error("Expected a scenarioId");
          }
          return raw as { scenarioId: string };
        },
      },
      outputParser: { parse: (raw: unknown) => raw as { answer: string } },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: () => null,
    });
    const messages = [
      userMessage("u1", "Ask me"),
      askingReply("a1", "question-1"),
    ];
    expect(
      callIdsOf(
        toolCallsTakingTypedText({
          messages,
          displayedMessages: messages,
          interactiveTools: [strictTool],
          deliveredHere: () => true,
        }),
      ),
    ).toEqual([]);
  });

  test("a call the display puts behind a later user line is not taken", () => {
    const messages = [
      userMessage("u1", "Ask me"),
      askingReply("a1", "question-1"),
    ];
    expect(
      callIdsOf(
        toolCallsTakingTypedText({
          messages,
          displayedMessages: [...messages, userMessage("v1", "Spoken")],
          interactiveTools: [answerTool],
          deliveredHere: () => true,
        }),
      ),
    ).toEqual([]);
  });

  const renderSeeded = (
    messages: PetrinautAiMessage[],
    extra: Partial<PetrinautAiAssistant> = {},
  ) => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      replyStream("Noted"),
    );
    const rendered = renderConversation({
      transport: { reconnectToStream: async () => null, sendMessages },
      interactiveTools: [answerTool],
      messages,
      ...extra,
    });
    return { ...rendered, sendMessages };
  };

  const lastSentText = (
    sendMessages: ReturnType<typeof renderSeeded>["sendMessages"],
  ) =>
    sendMessages.mock.calls
      .at(-1)?.[0]
      .messages.at(-1)
      ?.parts.flatMap((part) => (part.type === "text" ? [part.text] : []));

  test("with no followed history, a card on a reply a later message follows takes no typed text, which is sent as a message", async () => {
    const { result, sendMessages } = renderSeeded([
      userMessage("u1", "Ask me"),
      askingReply("a1", "question-1"),
      userMessage("u2", "Something else"),
      textReply("a2", "Sure"),
    ]);
    await waitFor(() => expect(result.current.panel.messages).toHaveLength(4));
    expect(result.current.panel.typedTextAnswersTool).toBe(false);

    act(() => {
      result.current.panel.submitUserText("Production");
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(1));
    expect(lastSentText(sendMessages)).toEqual(["Production"]);
  });

  test("a card the display puts behind a later user line takes no typed text, which is sent as a message", async () => {
    const { result, sendMessages } = renderSeeded(
      [userMessage("u1", "Ask me"), askingReply("a1", "question-1")],
      {
        mapMessagesForDisplay: (messages) => [
          ...messages,
          userMessage("v1", "Spoken"),
        ],
      },
    );
    await waitFor(() => expect(result.current.panel.messages).toHaveLength(2));
    expect(result.current.panel.typedTextAnswersTool).toBe(false);

    act(() => {
      result.current.panel.submitUserText("Production");
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(1));
    expect(lastSentText(sendMessages)).toEqual(["Production"]);
  });

  test("with no followed history, a card on the latest reply takes typed text", async () => {
    const { result } = renderSeeded([
      userMessage("u1", "Ask me"),
      askingReply("a1", "question-1"),
    ]);
    await waitFor(() => expect(result.current.panel.messages).toHaveLength(2));
    expect(result.current.panel.typedTextAnswersTool).toBe(true);
  });
});
