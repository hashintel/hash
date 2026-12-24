/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { createJsonDocHandle } from "@hashintel/petrinaut-core";
import { Petrinaut } from "@hashintel/petrinaut/ui";

import { replaceComposerText } from "../../../../testing/composer-field";
import { createFlueServerAdapter } from "../../../flue/server-adapter";
import { createSessionStore } from "../../../session/store";
import { sourceFromStore } from "../../../session/store-source";
import { definePetrinautAiInteractiveTool } from "../../../tools/ai-interactive-tool";
import { fixedBrunchAssistant } from "../../testing/fixed-brunch-assistant";
import { brunchPlugin, BrunchAssistantContext } from "../editor-api-plugin";

import type { BrunchPanelSession } from "../petrinaut";
import type {
  AgentConversationObservation,
  AgentConversationObservationSnapshot,
  FlueClient,
} from "@flue/sdk";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../../../../testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

beforeAll(async () => {
  // Settle the real editor's import and theme setup before mounting so errors
  // cannot race the history assertions or escape after the test finishes.
  const monaco = await import("monaco-editor");
  monaco.editor.setTheme("vs");
}, 30_000);

const conversationId = "voice-continuity";
const voiceAnswerToolName = "answerQuestion";
const voiceAnswerTool = definePetrinautAiInteractiveTool({
  component: ({ result, toolCallId }) => (
    <span>{`${toolCallId}: ${result?.answer}`}</span>
  ),
  inputParser: {
    parse: (raw: unknown) => raw as { question: string },
  },
  outputParser: {
    parse: (raw: unknown) => raw as { answer: string },
  },
  toolName: voiceAnswerToolName,
});
const emptyDefinition = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};
const inertWorker = () => ({
  addEventListener() {},
  postMessage() {},
  removeEventListener() {},
  terminate() {},
});

const createConversationHarness = (
  initialSnapshot: AgentConversationObservationSnapshot,
  onSend: () => void,
  onAbort: () => void,
) => {
  let snapshot = initialSnapshot;
  const activeListeners = new Set<Set<() => void>>();
  const observe = vi.fn((): AgentConversationObservation => {
    const listeners = new Set<() => void>();
    activeListeners.add(listeners);
    return {
      close: () => activeListeners.delete(listeners),
      getSnapshot: () => snapshot,
      refresh: vi.fn(),
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  });
  const send = vi.fn<FlueClient["send"]>(async () => {
    onSend();
    return {
      offset: "after-send",
      streamUrl: "http://brunch.test/stream",
      submissionId: "stop-submission",
      uid: "stop-uid",
    };
  });
  const abort = vi.fn<FlueClient["abort"]>(async () => {
    onAbort();
    return { aborted: true };
  });
  const client = {
    url: `http://brunch.test/agents/petrinaut/${conversationId}`,
    observe,
    send,
    abort,
  } as unknown as FlueClient;
  return {
    client,
    observe,
    send,
    abort,
    publish(nextSnapshot: AgentConversationObservationSnapshot) {
      snapshot = nextSnapshot;
      for (const listeners of activeListeners) {
        for (const listener of listeners) listener();
      }
    },
  };
};

const ContinuityPanel = ({
  client,
  handleId,
}: {
  client: FlueClient;
  handleId: string;
}) => {
  const [handle] = useState(() =>
    createJsonDocHandle({
      id: handleId,
      initial: emptyDefinition,
    }),
  );
  const [session] = useState(() => {
    const serverAdapter = createFlueServerAdapter({
      client,
      liveToolStream: {
        fetch: async () =>
          new Response(new ReadableStream({ start: (c) => c.close() }), {
            headers: { "content-type": "text/event-stream" },
          }),
        headers: {},
      },
      tools: { clientToolNames: new Set([voiceAnswerToolName]) },
      actorKey: "voice-continuity-owner",
      binding: { conversationId, documentId: handleId },
      browserCalls: {
        metadataFor: () => undefined,
        prepareInput: () => {},
        acceptsRevision: () => true,
        admit: async () => ({ admitted: true }),
      },
    });
    const tools = {
      runsInBrowser: () => false,
      releasesDocumentLane: () => false,
    };
    const store = createSessionStore({
      serverAdapter,
      tools,
      execute: async () => ({ applied: false }),
      restoreDraft: () => {},
      report: () => {},
    });
    const source = sourceFromStore(store, { tools });
    const noCalls = new Set<string>();
    const noExperiments = {};
    const ignore = () => {};
    const panelSession: BrunchPanelSession = {
      source,
      ownCalls: { subscribe: () => ignore, getSnapshot: () => noCalls },
      experiments: {
        subscribe: () => ignore,
        getSnapshot: () => noExperiments,
        cancel: ignore,
      },
      send: (turn) => store.sendFromHost(turn),
      registerComposer: () => ignore,
    };
    return {
      panelSession,
      close: () => {
        store.close();
        serverAdapter.close();
      },
    };
  });
  useEffect(() => () => session.close(), [session]);

  return (
    <BrunchAssistantContext
      value={fixedBrunchAssistant({
        interactiveTools: [voiceAnswerTool],
        session: session.panelSession,
      })}
    >
      <Petrinaut
        handle={handle}
        lspWorkerFactory={inertWorker}
        plugins={[brunchPlugin]}
      />
    </BrunchAssistantContext>
  );
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("projects typed, in-band tool, and stopped committed history after remount without mounting Voice", async () => {
  const storageEntries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return storageEntries.size;
    },
    clear: () => storageEntries.clear(),
    getItem: (key: string) => storageEntries.get(key) ?? null,
    key: (index: number) => [...storageEntries.keys()].at(index) ?? null,
    removeItem: (key: string) => storageEntries.delete(key),
    setItem: (key: string, value: string) => storageEntries.set(key, value),
  } satisfies Storage);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const initialSnapshot: AgentConversationObservationSnapshot = {
    conversation: {
      conversationId,
      messages: [
        {
          display: "visible",
          id: "typed-user",
          parts: [{ state: "done", text: "Typed planning note", type: "text" }],
          purpose: "user",
          role: "user",
        },
        {
          display: "hidden",
          id: "hidden-internal",
          parts: [
            { state: "done", text: "Internal hidden note", type: "text" },
          ],
          purpose: "assistant",
          role: "assistant",
          submissionId: "voice-submission",
        },
        {
          display: "visible",
          id: "voice-tool-response",
          parts: [
            {
              input: { question: "Who approves this?" },
              output: {
                brunchBrowserResult: true,
                output: { answer: "The supervisor" },
              },
              state: "output-available",
              toolCallId: "voice-tool-1",
              toolName: voiceAnswerToolName,
              type: "dynamic-tool",
            },
          ],
          purpose: "assistant",
          role: "assistant",
          submissionId: "voice-submission",
        },
      ],
      settlements: [{ outcome: "completed", submissionId: "voice-submission" }],
    },
    error: undefined,
    offset: "before-stop",
    phase: "live",
  };
  const runningSnapshot: AgentConversationObservationSnapshot = {
    conversation: {
      conversationId,
      messages: [
        ...initialSnapshot.conversation!.messages,
        {
          display: "visible",
          id: "stop-user",
          parts: [
            {
              state: "done",
              text: "Start a stoppable response",
              type: "text",
            },
          ],
          purpose: "user",
          role: "user",
          submissionId: "stop-submission",
        },
        {
          display: "visible",
          id: "stopped-response",
          parts: [
            {
              state: "streaming",
              text: "Durably interrupted response",
              type: "text",
            },
          ],
          purpose: "assistant",
          role: "assistant",
          submissionId: "stop-submission",
        },
      ],
      settlements: [...initialSnapshot.conversation!.settlements],
    },
    error: undefined,
    offset: "during-stop",
    phase: "live",
  };
  const stoppedSnapshot: AgentConversationObservationSnapshot = {
    conversation: {
      conversationId,
      messages: [
        ...initialSnapshot.conversation!.messages,
        {
          display: "visible",
          id: "stop-user",
          parts: [
            {
              state: "done",
              text: "Start a stoppable response",
              type: "text",
            },
          ],
          purpose: "user",
          role: "user",
          submissionId: "stop-submission",
        },
        {
          display: "visible",
          id: "stopped-response",
          parts: [
            {
              state: "done",
              text: "Durably interrupted response",
              type: "text",
            },
          ],
          purpose: "assistant",
          role: "assistant",
          submissionId: "stop-submission",
        },
      ],
      settlements: [
        ...initialSnapshot.conversation!.settlements,
        { outcome: "aborted", submissionId: "stop-submission" },
      ],
    },
    error: undefined,
    offset: "after-stop",
    phase: "live",
  };
  const harness = createConversationHarness(
    initialSnapshot,
    () => harness.publish(runningSnapshot),
    () => harness.publish(stoppedSnapshot),
  );

  const firstMount = render(
    <ContinuityPanel
      client={harness.client}
      handleId="voice-continuity-mount-a"
    />,
  );
  const showFirstPanel = await screen.findByRole("button", {
    name: "Show AI assistant",
  });
  await act(async () => fireEvent.click(showFirstPanel));
  expect(screen.queryByRole("button", { name: /voice/i })).toBeNull();
  const composer = await screen.findByRole("textbox", {
    name: "Message AI assistant",
  });
  await replaceComposerText(composer, "Start a stoppable response");
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await screen.findByText("Durably interrupted response");
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" })),
  );
  await waitFor(() => expect(harness.abort).toHaveBeenCalledOnce());
  firstMount.unmount();

  render(
    <ContinuityPanel
      client={harness.client}
      handleId="voice-continuity-mount-b"
    />,
  );
  const showSecondPanel = await screen.findByRole("button", {
    name: "Show AI assistant",
  });
  await act(async () => fireEvent.click(showSecondPanel));
  await screen.findByText("Typed planning note");
  expect(harness.observe).toHaveBeenCalledTimes(2);
  expect(screen.getByText("voice-tool-1: The supervisor")).not.toBeNull();
  expect(screen.getByText("Durably interrupted response")).not.toBeNull();
  expect(screen.getByText("Response stopped")).not.toBeNull();
  expect(screen.queryByText("Internal hidden note")).toBeNull();
});
