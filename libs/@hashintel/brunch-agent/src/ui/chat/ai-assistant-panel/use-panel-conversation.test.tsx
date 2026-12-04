/**
 * @vitest-environment jsdom
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { createTestEditorApi } from "../testing/create-test-editor-api";
import { usePanelConversation } from "./use-panel-conversation";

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
  test("a dismissed stream failure stays dismissed, across Clear, until another send fails", async () => {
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
    // The failed reply keeps its ending: the dismissal hides only the notice.
    expect(lastMessageOf(result)).toMatchObject({
      role: "assistant",
      status: { type: "incomplete", reason: "error" },
    });

    // `useChat` keeps its error until the next submit; Clear doesn't bring the
    // dismissed notice back.
    act(() => {
      result.current.panel.onClearMessages();
    });
    expect(result.current.source.getView().notice).toBeUndefined();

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

    act(() => {
      result.current.panel.onInputChange("A new draft");
    });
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
    expect(result.current.panel.input).toBe("A new draft");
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
