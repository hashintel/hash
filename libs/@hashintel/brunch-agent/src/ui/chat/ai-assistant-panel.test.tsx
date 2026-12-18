/**
 * @vitest-environment jsdom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { StrictMode, use, useEffect, useState } from "react";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import {
  brunchTools,
  canonicalContent,
  foldCommits,
  hashProcessEditorId,
} from "@hashintel/brunch-agent";
import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  canonicalizePetrinautIds,
  createJsonDocHandle,
  type PetrinautExperimentHost,
  type PetrinautExperimentRequest,
  type PetrinautExperimentResult,
  createPetrinaut,
  getLatestNetDefinitionToolName,
  petrinautExperimentRequestSchema,
  setNetTitleToolName,
  type LanguageClient,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import {
  NotificationsContext,
  NotificationsProvider,
} from "@hashintel/petrinaut/react";
import { FlueChatAdmissionError } from "@local/flue-aisdk-transport";

import { createInBandBrowserCalls } from "../../client/tools/in-band-browser-call";
import {
  createBrunchMutationAdmission,
  createBrunchMutationApprovalComponents,
  createBrunchMutationApprovalCoordinator,
  createBrunchMutationApprovalInteractiveTools,
} from "../tools/brunch-mutation-approval";
import { hashPetrinautHostTools } from "../tools/hash-petrinaut-host-tools";
import { createHashPetrinautSaveTool } from "../tools/hash-petrinaut-save";
import {
  addMappedToolOutput,
  AiAssistantPanel,
  getVoiceToolCallIds,
  safelyAddToolOutput,
} from "./ai-assistant-panel";
import { preloadMarkdown } from "./ai-assistant-panel/ai-assistant-contents/shared/markdown";
import { definePetrinautAiAutomaticTool } from "./ai-automatic-tool";
import {
  definePetrinautAiInteractiveTool,
  type PetrinautAiInteractiveToolWidgetProps,
} from "./ai-interactive-tool";
import { createTestEditorApi } from "./testing/create-test-editor-api";
import { TestAssistantPanel } from "./testing/test-assistant-panel";

import type { BrunchHostSave } from "../tools/brunch-mutation-approval";
import type {
  PetrinautAiComposerControlContext,
  PetrinautAiInputMode,
  PetrinautAiVoiceModeContext,
} from "./ai-assistant-composer-control";
import type {
  PetrinautAiMessage,
  PetrinautAiTransport,
} from "./ai-assistant-panel/types";
import type { PetrinautAiAssistant } from "./petrinaut";
import type { FlueClient } from "@flue/sdk";
import type { AddNotificationInput } from "@hashintel/petrinaut/ui/plugin";
import type { UIMessageChunk } from "ai";

// The chat reads the assistant panel through the plugin API; a renderer
// stand-in provides it here. `ai-assistant-panel.in-editor.test.tsx` renders
// the chat in the real editor's panel.
// The stand-in loads inside the factory, which runs before this file's imports.
vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("./testing/test-assistant-panel")).assistantPanelMocks,
}));

// The early edit check reads the editor's read-only state through a hook that
// needs the editor's providers; this suite has none, so it sets the answer.
// `ai-assistant-panel.in-editor.test.tsx` reads the real editor.
const temporaryEditRefusal = vi.hoisted(() => ({
  reason: null as { readonly kind: "host-readonly" } | null,
}));
vi.mock("../temporary-editor-compat", () => ({
  useTemporaryEditRefusal: () => () => temporaryEditRefusal.reason,
}));

// Counts the panel's requests to load the Markdown renderer, still loading it.
vi.mock(
  "./ai-assistant-panel/ai-assistant-contents/shared/markdown",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("./ai-assistant-panel/ai-assistant-contents/shared/markdown")
      >();
    return { ...actual, preloadMarkdown: vi.fn(actual.preloadMarkdown) };
  },
);

/** What the built-in panel's tests read from the editor's error tracker. */
type ErrorTracker = {
  captureException: (
    error: unknown,
    context?: Parameters<
      ReturnType<typeof createTestEditorApi>["errors"]["capture"]
    >[1],
  ) => void;
};

/**
 * The assistant panel's state, named as the built-in panel's editor context
 * named it: open, and the setter its Close called.
 */
type EditorContextValue = {
  isAiAssistantOpen: boolean;
  setAiAssistantOpen: (open: boolean) => void;
};

let voiceModeMounts = 0;
let voiceModeUnmounts = 0;

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public disconnect() {}
      public observe() {}
      public unobserve() {}
    },
  );
});

const emptySDCPN: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  components: [],
  componentInstances: [],
};

const nonEmptySDCPN: SDCPN = {
  ...emptySDCPN,
  places: [
    {
      id: "place-1",
      name: "PlaceOne",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
};

const editorContextValue: EditorContextValue = {
  isAiAssistantOpen: true,
  setAiAssistantOpen: () => {},
};

const streamChunks = (
  chunks: UIMessageChunk[],
): ReadableStream<UIMessageChunk> =>
  new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

const textChunks = (id: string, text: string): UIMessageChunk[] => [
  { type: "start-step" },
  { type: "text-start", id },
  { type: "text-delta", id, delta: text },
  { type: "text-end", id },
];

const createPendingVoiceQuestionMessage = ({
  id = "assistant-voice-questions",
  metadata,
  toolCallIds,
}: {
  id?: string;
  metadata?: PetrinautAiMessage["metadata"];
  toolCallIds: string[];
}): PetrinautAiMessage =>
  ({
    id,
    ...(metadata ? { metadata } : {}),
    parts: toolCallIds.map((toolCallId) => ({
      input: { question: `Question for ${toolCallId}` },
      state: "input-available",
      toolCallId,
      toolName: "answerQuestion",
      type: "dynamic-tool",
    })),
    role: "assistant",
  }) as unknown as PetrinautAiMessage;

const createTestMessageStore = (initialMessage: PetrinautAiMessage) => {
  let messages = [initialMessage];

  return {
    getMessages: () => messages,
    setMessages: (nextMessages: PetrinautAiMessage[]) => {
      messages = nextMessages;
    },
    updateMessages: (
      updater: (currentMessages: PetrinautAiMessage[]) => PetrinautAiMessage[],
    ) => {
      messages = updater(messages);
    },
  };
};

const SubmitForSecondConversation = ({
  conversationId,
  submitText,
}: Pick<
  PetrinautAiComposerControlContext,
  "conversationId" | "submitText"
>) => {
  useEffect(() => {
    if (conversationId === "conversation-2") {
      void submitText({ id: "second-turn", text: "Second conversation" });
    }
  }, [conversationId, submitText]);

  return null;
};

const testInstances: ReturnType<typeof createPetrinaut>[] = [];

/**
 * Renders the chat with a plugin `api` over a core instance and a stand-in
 * assistant panel. The options name what the built-in panel read from the
 * editor's contexts; each maps to the plugin API member that replaces it.
 * Shell geometry and canvas insets are the editor panel's, tested there.
 */
const renderTestPanel = ({
  aiAssistant,
  editorContext = editorContextValue,
  errorTracker = { captureException: () => {} },
  initialMessage,
  petriNetDefinition = emptySDCPN,
  strictMode = false,
  titleEditable,
  requestDiagnostics = async () => ({
    byUri: new Map(),
    total: 0,
    errorCount: 0,
  }),
  experimentHost,
  readOnly = false,
  readOnlyAfterPreflight = false,
}: {
  aiAssistant: PetrinautAiAssistant;
  editorContext?: EditorContextValue;
  errorTracker?: ErrorTracker;
  initialMessage?: string;
  petriNetDefinition?: SDCPN;
  strictMode?: boolean;
  titleEditable?: boolean;
  requestDiagnostics?: LanguageClient["requestDiagnostics"];
  experimentHost?: PetrinautExperimentHost;
  /** The editor is read-only: the early check and every edit refuse. */
  readOnly?: boolean;
  /**
   * The early check allows the call but the edit refuses it, as when the
   * editor turns read-only between the two.
   */
  readOnlyAfterPreflight?: boolean;
}) => {
  temporaryEditRefusal.reason = readOnly ? { kind: "host-readonly" } : null;
  const handle = createJsonDocHandle({
    id: "ai-assistant-panel-test",
    initial: petriNetDefinition,
  });
  const instance = createPetrinaut({ document: handle });
  testInstances.push(instance);
  // The plugin's notifications reach the editor's toaster, as in the editor.
  const toaster = { add: (_input: AddNotificationInput): string => "" };
  const ToasterBridge = () => {
    toaster.add = use(NotificationsContext).addNotification;
    return null;
  };
  const api = createTestEditorApi(instance, {
    notify: (input) => toaster.add(input),
    refusal: () =>
      readOnly || readOnlyAfterPreflight ? { kind: "host-readonly" } : null,
    title: "AI assistant panel test",
    ...(titleEditable === true ? { setTitle: () => {} } : {}),
    requestDiagnostics,
    capture: (error, context) => errorTracker.captureException(error, context),
    runExperiment:
      experimentHost?.runExperiment ??
      (() => Promise.reject(new Error("Experiment host unavailable"))),
  });

  const renderPanel = (
    nextAiAssistant: PetrinautAiAssistant,
    nextEditorContext: EditorContextValue,
    nextInitialMessage = initialMessage,
  ) => (
    <NotificationsProvider>
      <ToasterBridge />
      <TestAssistantPanel
        isOpen={nextEditorContext.isAiAssistantOpen}
        close={() => nextEditorContext.setAiAssistantOpen(false)}
      >
        <AiAssistantPanel
          aiAssistant={{ documentHandle: handle, ...nextAiAssistant }}
          api={api}
          initialMessage={nextInitialMessage}
        />
      </TestAssistantPanel>
    </NotificationsProvider>
  );
  const rendered = render(renderPanel(aiAssistant, editorContext), {
    wrapper: ({ children }) =>
      strictMode ? <StrictMode>{children}</StrictMode> : children,
  });

  return {
    ...rendered,
    instance,
    rerenderPanel: (
      nextAiAssistant: PetrinautAiAssistant,
      nextEditorContext = editorContext,
    ) => rendered.rerender(renderPanel(nextAiAssistant, nextEditorContext)),
    rerenderPanelWithInitialMessage: (nextInitialMessage: string) =>
      rendered.rerender(
        renderPanel(aiAssistant, editorContext, nextInitialMessage),
      ),
  };
};

afterEach(() => {
  cleanup();
  temporaryEditRefusal.reason = null;
  for (const instance of testInstances.splice(0)) {
    instance.dispose();
  }
});

describe("AiAssistantPanel composer submissions", () => {
  test("uses the latest host transport without replacing the conversation", async () => {
    const firstSend = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.resolve(streamChunks([...textChunks("first", "First reply")])),
    );
    const secondSend = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.resolve(streamChunks([...textChunks("second", "Second reply")])),
    );
    const transport = (
      sendMessages: PetrinautAiTransport["sendMessages"],
    ): PetrinautAiTransport => ({
      sendMessages,
      reconnectToStream: async () => null,
    });
    const mounted = renderTestPanel({
      aiAssistant: {
        conversationId: "stable-host-transport",
        transport: transport(firstSend),
      },
    });
    const textarea = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "First" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(firstSend).toHaveBeenCalledOnce());
    await screen.findByText("First reply");

    mounted.rerenderPanel({
      conversationId: "stable-host-transport",
      transport: transport(secondSend),
    });
    fireEvent.change(textarea, { target: { value: "Second" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(secondSend).toHaveBeenCalledOnce());
    expect(firstSend).toHaveBeenCalledOnce();
  });

  test("a tool's Result shows a browser result's own output, without its envelope or metadata", async () => {
    renderTestPanel({
      aiAssistant: {
        messages: [
          {
            id: "assistant-metadata",
            role: "assistant",
            metadata: { stopped: true },
            parts: [
              {
                type: "dynamic-tool",
                toolName: "readNet",
                toolCallId: "read-1",
                state: "output-available",
                input: {},
                output: {
                  brunchBrowserResult: true,
                  output: { title: "Read the net", places: 3 },
                  metadata: { marker: "hidden-marker" },
                },
              },
            ],
          },
        ],
        transport: {
          reconnectToStream: async () => null,
          sendMessages: async () => new ReadableStream<UIMessageChunk>(),
        },
      },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Stopped after 1 tool" }),
    );
    const row = await screen.findByRole("button", { name: /Read the net/u });
    fireEvent.click(row);
    await waitFor(() => expect(row.getAttribute("aria-expanded")).toBe("true"));
    expect(screen.getByText(/"places": 3/u)).not.toBeNull();
    expect(screen.queryByText(/hidden-marker|brunchBrowserResult/u)).toBeNull();
  });

  test("host display projection never changes canonical composer history", async () => {
    const canonical: PetrinautAiMessage = {
      id: "voice-brief",
      role: "user",
      parts: [{ type: "text", text: "Prepared brief: compare staffing" }],
    };
    let context: PetrinautAiComposerControlContext | undefined;
    const onMessages = vi.fn();
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>();
    renderTestPanel({
      aiAssistant: {
        messages: [canonical],
        transport: { reconnectToStream: async () => null, sendMessages },
        onMessages,
        mapMessagesForDisplay: (messages) =>
          messages.map((message) => ({
            ...message,
            parts: [
              { type: "text", text: "Could we compare two to eight agents?" },
            ],
          })),
        renderComposerControl: (next) => {
          context = next;
          return null;
        },
      },
    });
    expect(
      await screen.findByText("Could we compare two to eight agents?"),
    ).toBeTruthy();
    expect(context?.messages).toEqual([canonical]);
    expect(onMessages).not.toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          parts: [
            { type: "text", text: "Could we compare two to eight agents?" },
          ],
        }),
      ]),
    );
    expect(sendMessages).not.toHaveBeenCalled();
  });

  test("reports a read-only refusal of a static mutation without changing the net", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    toolCallId: "read-only-place",
                    toolName: "addPlace",
                    input: {
                      id: "queue",
                      name: "Queue",
                      colorId: null,
                      dynamicsEnabled: false,
                      x: 0,
                      y: 0,
                    },
                  },
                ]
              : [...textChunks("done", "The net was not changed.")],
          ),
        );
      }),
    };

    const executeMutation = vi.fn<
      NonNullable<PetrinautAiAssistant["executeMutation"]>
    >(({ execute }) => execute());
    const { instance } = renderTestPanel({
      aiAssistant: { transport, executeMutation },
      initialMessage: "Add a queue",
      readOnly: true,
    });

    await screen.findByText("The net was not changed.");
    // The early refusal comes before the host's mutation boundary.
    expect(executeMutation).not.toHaveBeenCalled();
    expect(
      requestMessages[1]?.flatMap((message) => message.parts),
    ).toContainEqual(
      expect.objectContaining({
        toolCallId: "read-only-place",
        output: {
          applied: false,
          blocked: "host-readonly",
          reason: expect.any(String) as string,
        },
      }),
    );
    expect(instance.definition.get().places).toEqual([]);
  });

  test("refuses layout on a read-only net before asking for consent", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    toolCallId: "read-only-layout",
                    toolName: "applyAutoLayout",
                    input: { askUserFirst: true },
                  },
                ]
              : [...textChunks("done", "The layout was not changed.")],
          ),
        );
      }),
    };

    const { instance } = renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Tidy the layout",
      readOnly: true,
    });
    const applyLayout = vi.spyOn(instance.commands, "applyAutoLayout");

    // As the built-in panel did, the refusal comes before the widget asks.
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    await screen.findByText("The layout was not changed.");
    expect(applyLayout).not.toHaveBeenCalled();
    expect(
      requestMessages[1]?.flatMap((message) => message.parts),
    ).toContainEqual(
      expect.objectContaining({
        toolCallId: "read-only-layout",
        output: {
          applied: false,
          blocked: "host-readonly",
          reason: expect.any(String) as string,
        },
      }),
    );
  });

  test("refuses layout at Apply when the editor turns read-only after consent was offered", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    toolCallId: "read-only-layout",
                    toolName: "applyAutoLayout",
                    input: { askUserFirst: true },
                  },
                ]
              : [...textChunks("done", "The layout was not changed.")],
          ),
        );
      }),
    };

    const { instance } = renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Tidy the layout",
      readOnlyAfterPreflight: true,
    });
    const applyLayout = vi.spyOn(instance.commands, "applyAutoLayout");

    // Eligible when the call arrived, so consent shows; the edit itself
    // refuses at Apply, as the built-in panel's submit guard did.
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await screen.findByText("The layout was not changed.");
    expect(applyLayout).not.toHaveBeenCalled();
    expect(
      requestMessages[1]?.flatMap((message) => message.parts),
    ).toContainEqual(
      expect.objectContaining({
        toolCallId: "read-only-layout",
        output: {
          applied: false,
          blocked: "host-readonly",
          reason: expect.any(String) as string,
        },
      }),
    );
  });

  test("declines setNetTitle when the host omits title editing", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    toolCallId: "set-title-1",
                    toolName: setNetTitleToolName,
                    input: { title: "Renamed" },
                  },
                ]
              : [...textChunks("done", "Title was not changed.")],
          ),
        );
      }),
    };

    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Rename the net",
    });

    await waitFor(() =>
      expect(transport.sendMessages).toHaveBeenCalledTimes(2),
    );
    expect(
      requestMessages[1]?.flatMap((message) => message.parts),
    ).toContainEqual(
      expect.objectContaining({
        toolCallId: "set-title-1",
        output: {
          applied: false,
          reason: "The host application does not provide title editing.",
        },
      }),
    );
  });
  test("normalizes current and legacy voice tool origins", () => {
    expect(
      getVoiceToolCallIds({
        source: "voice",
        toolCallId: "legacy-question",
        voiceToolCallIds: [
          "current-question",
          "legacy-question",
          "current-question",
        ],
      }),
    ).toEqual(["current-question", "legacy-question"]);
    expect(getVoiceToolCallIds({ toolCallId: "legacy-question" })).toEqual([]);
  });

  test("forwards a host tab through the production panel without submitting a turn", () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>();
    renderTestPanel({
      aiAssistant: {
        conversationId: "host-tab",
        additionalTab: { label: "Workpiece", content: <p>Saved workpiece</p> },
        transport: { sendMessages, reconnectToStream: async () => null },
      },
    });
    const hostTab = screen.getByRole("tab", { name: "Workpiece" });
    screen.getByRole("tab", { name: "AI" }).focus();
    fireEvent.keyDown(screen.getByRole("tab", { name: "AI" }), {
      key: "ArrowRight",
    });
    expect(document.activeElement).toBe(hostTab);
    expect(hostTab.getAttribute("aria-selected")).toBe("true");
    expect(
      screen.getByRole("tabpanel", { name: "Workpiece" }).textContent,
    ).toContain("Saved workpiece");
    fireEvent.keyDown(hostTab, { key: "Home" });
    expect(
      screen.getByRole("tab", { name: "AI" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(sendMessages).not.toHaveBeenCalled();
  });

  test("baselines, deduplicates, caps and acknowledges host activity", async () => {
    const transport = {
      sendMessages: vi.fn<PetrinautAiTransport["sendMessages"]>(),
      reconnectToStream: async () => null,
    };
    const config = (activityIdentities: readonly string[]) => ({
      conversationId: "host-attention",
      primaryLabel: "Chat",
      additionalTab: {
        label: "Ledger",
        content: <p>Ledger body</p>,
        activityIdentities,
      },
      transport,
    });
    const mounted = renderTestPanel({ aiAssistant: config(["baseline"]) });
    expect(screen.queryByText("9+")).toBeNull();

    mounted.rerenderPanel(
      config([
        "baseline",
        ...Array.from({ length: 11 }, (_, index) => `revision-${index}`),
      ]),
    );
    expect(await screen.findByText("9+")).not.toBeNull();
    mounted.rerenderPanel(
      config([
        "baseline",
        ...Array.from({ length: 11 }, (_, index) => `revision-${index}`),
      ]),
    );
    const ledgerTab = screen.getByRole("tab", { name: "Ledger" });
    expect(ledgerTab.querySelector('[aria-hidden="true"]')).not.toBeNull();

    fireEvent.click(ledgerTab);
    await waitFor(() => expect(screen.queryByText("9+")).toBeNull());

    mounted.rerenderPanel(config(["baseline", "revision-0"]), {
      ...editorContextValue,
      isAiAssistantOpen: false,
    });
    mounted.rerenderPanel(
      config(["baseline", "revision-0", "closed-revision"]),
      {
        ...editorContextValue,
        isAiAssistantOpen: false,
      },
    );
    expect(await screen.findByText("1")).not.toBeNull();
    expect(
      document.querySelector('[role="tab"][aria-label="Ledger"]'),
    ).not.toBeNull();
  });

  test("clears live text after a tick so an identical announcement can fire later", async () => {
    const transport = {
      sendMessages: vi.fn<PetrinautAiTransport["sendMessages"]>(),
      reconnectToStream: async () => null,
    };
    const config = (activityIdentities: readonly string[]) => ({
      conversationId: "repeat-announcement",
      primaryLabel: "Chat",
      additionalTab: {
        label: "Ledger",
        content: <p>Ledger body</p>,
        activityIdentities,
      },
      transport,
    });
    const mounted = renderTestPanel({ aiAssistant: config(["baseline"]) });

    mounted.rerenderPanel(config(["baseline", "revision-1"]));
    const attentionAnnouncement = screen.getByText("1 unseen Ledger update");
    expect(attentionAnnouncement.getAttribute("role")).toBe("status");
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(attentionAnnouncement.textContent).toBe("");

    fireEvent.click(screen.getByRole("tab", { name: "Ledger" }));
    fireEvent.click(screen.getByRole("tab", { name: "Chat" }));
    mounted.rerenderPanel(config(["baseline", "revision-1", "revision-2"]));
    expect(screen.getByText("1 unseen Ledger update")).toBe(
      attentionAnnouncement,
    );
  });

  test("marks the labelled chat when a response terminates behind the host tab", async () => {
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages: async () =>
        streamChunks([
          { type: "start-step" },
          { type: "text-start", id: "reply" },
          { type: "text-delta", id: "reply", delta: "Finished" },
          { type: "text-end", id: "reply" },
          { type: "finish-step" },
        ]),
    };
    renderTestPanel({
      aiAssistant: {
        primaryLabel: "Chat",
        additionalTab: {
          label: "Ledger",
          content: <p>Ledger body</p>,
          activityIdentities: [],
        },
        transport,
      },
    });
    const textarea = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Continue" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    fireEvent.click(screen.getByRole("tab", { name: "Ledger" }));
    const chatTab = await screen.findByRole("tab", { name: "Chat" });
    await waitFor(() =>
      expect(chatTab.querySelector("[data-attention]")).not.toBeNull(),
    );
    fireEvent.click(chatTab);
    await waitFor(() =>
      expect(chatTab.querySelector("[data-attention]")).toBeNull(),
    );
  });

  test("marks the labelled chat when a response errors behind the host tab", async () => {
    renderTestPanel({
      aiAssistant: {
        primaryLabel: "Chat",
        additionalTab: {
          label: "Ledger",
          content: <p>Ledger body</p>,
          activityIdentities: [],
        },
        transport: {
          reconnectToStream: async () => null,
          sendMessages: async () => {
            throw new Error("Response failed");
          },
        },
      },
    });
    const textarea = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Continue" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    fireEvent.click(screen.getByRole("tab", { name: "Ledger" }));
    const chatTab = await screen.findByRole("tab", { name: "Chat" });
    await waitFor(() =>
      expect(chatTab.querySelector("[data-attention]")).not.toBeNull(),
    );
  });

  test("reports a failed submission stream to the host error tracker at its source", async () => {
    const captureException = vi.fn<ErrorTracker["captureException"]>();
    const failure = new Error("Brunch rejected the message before admission.");
    renderTestPanel({
      aiAssistant: {
        transport: {
          reconnectToStream: async () => null,
          sendMessages: async () => {
            throw failure;
          },
        },
      },
      errorTracker: { captureException },
    });
    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(
      await screen.findByText("Brunch rejected the message before admission."),
    ).not.toBeNull();
    await waitFor(() => expect(captureException).toHaveBeenCalledOnce());
    expect(captureException).toHaveBeenCalledWith(failure, {
      source: "ai-assistant.stream",
    });
  });

  test("does not offer a message again once the transport has accepted it", async () => {
    renderTestPanel({
      aiAssistant: {
        transport: {
          reconnectToStream: async () => null,
          sendMessages: async () =>
            new ReadableStream<UIMessageChunk>({
              start(controller) {
                controller.error(new Error("The stream was lost."));
              },
            }),
        },
      },
    });
    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Send this once" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    expect(await screen.findByText("The stream was lost.")).not.toBeNull();
    expect(textarea.value).toBe("");
  });

  // The refusal answers only the retry: the first attempt may have arrived.
  test.each([429, 401])(
    "keeps an uncertain message whose retry is refused (%i)",
    async (status) => {
      const sendMessages = vi
        .fn<PetrinautAiTransport["sendMessages"]>()
        .mockRejectedValueOnce(
          new FlueChatAdmissionError({ kind: "ambiguous" }),
        )
        .mockRejectedValueOnce(
          new FlueChatAdmissionError({ kind: "rejected", status }),
        );
      let latest: PetrinautAiComposerControlContext | undefined;
      renderTestPanel({
        aiAssistant: {
          transport: { reconnectToStream: async () => null, sendMessages },
          renderComposerControl: (context) => {
            latest = context;
            return null;
          },
        },
      });
      const userMessageIds = () =>
        latest?.messages
          .filter((message) => message.role === "user")
          .map((message) => message.id);

      const sendAndFail = async (attempt: number) => {
        await act(async () => {
          await latest
            ?.submitText({ id: "uncertain-message", text: "Hello" })
            .catch(() => undefined);
        });
        await waitFor(() =>
          expect(sendMessages).toHaveBeenCalledTimes(attempt),
        );
        await waitFor(() => expect(latest?.status).toBe("error"));
      };
      await sendAndFail(1);
      await sendAndFail(2);

      expect(userMessageIds()).toEqual(["uncertain-message"]);
    },
  );

  test("still removes a message whose first send is refused", async () => {
    let latest: PetrinautAiComposerControlContext | undefined;
    renderTestPanel({
      aiAssistant: {
        transport: {
          reconnectToStream: async () => null,
          sendMessages: async () => {
            throw new FlueChatAdmissionError({ kind: "rejected", status: 429 });
          },
        },
        renderComposerControl: (context) => {
          latest = context;
          return null;
        },
      },
    });

    await act(async () => {
      await latest
        ?.submitText({ id: "refused-message", text: "Hello" })
        .catch(() => undefined);
    });

    await waitFor(() =>
      expect(
        latest?.messages.some((message) => message.id === "refused-message"),
      ).toBe(false),
    );
  });

  test("keeps an expected composer refusal as UI state without capturing it", async () => {
    const captureException = vi.fn<ErrorTracker["captureException"]>();
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>();
    let latest: PetrinautAiComposerControlContext | undefined;
    renderTestPanel({
      aiAssistant: {
        transport: { reconnectToStream: async () => null, sendMessages },
        renderComposerControl: (context) => {
          latest = context;
          return null;
        },
      },
      errorTracker: { captureException },
    });

    await expect(
      act(async () => {
        await latest?.submitText({ text: "   " });
      }),
    ).rejects.toThrow("AI assistant text must not be empty.");

    expect(sendMessages).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
  });

  test("runs the host mutation boundary once before matching output insertion and continuation in StrictMode", async () => {
    let boundInstance: ReturnType<typeof createPetrinaut> | undefined;
    const observedNames: (string | undefined)[] = [];
    const executeMutation = vi.fn<
      NonNullable<PetrinautAiAssistant["executeMutation"]>
    >((call) => {
      expect(call.toolCallId).toBe("a3-panel-call");
      expect(call.toolName).toBe("updatePlace");
      observedNames.push(boundInstance?.definition.get().places[0]?.name);
      const output = call.execute();
      observedNames.push(boundInstance?.definition.get().places[0]?.name);
      return output;
    });
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      async ({ messages }) => {
        expect(observedNames).toEqual(["PlaceOne", "ObservedPlace"]);
        expect(messages.flatMap((message) => message.parts)).toContainEqual(
          expect.objectContaining({
            toolCallId: "a3-panel-call",
            state: "output-available",
            output: expect.objectContaining({ applied: true }) as unknown,
          }),
        );
        return streamChunks([
          ...textChunks("a3-reply", "Continued after observation."),
          { type: "finish", finishReason: "stop" },
        ]);
      },
    );
    const { instance } = renderTestPanel({
      strictMode: true,
      petriNetDefinition: nonEmptySDCPN,
      aiAssistant: {
        conversationId: "a3-panel-conversation",
        executeMutation,
        messages: [
          {
            id: "a3-panel-message",
            role: "assistant",
            parts: [
              {
                type: "tool-updatePlace",
                toolCallId: "a3-panel-call",
                state: "input-available",
                input: {
                  placeId: "place-1",
                  update: { name: "ObservedPlace" },
                },
              },
            ],
          },
        ],
        transport: { reconnectToStream: async () => null, sendMessages },
      },
    });
    boundInstance = instance;
    await waitFor(() => expect(executeMutation).toHaveBeenCalledOnce());
    expect(observedNames).toEqual(["PlaceOne", "ObservedPlace"]);
    // The production diagnostics wrapper can wait one second before sending.
    await waitFor(() => expect(sendMessages).toHaveBeenCalledOnce(), {
      timeout: 5_000,
    });
    expect(
      await screen.findByText("Continued after observation."),
    ).not.toBeNull();
  });

  test("disables Clear when the host owns canonical conversation history", () => {
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: async () => new ReadableStream<UIMessageChunk>(),
    };

    renderTestPanel({
      aiAssistant: {
        canClearMessages: false,
        messages: [
          {
            id: "assistant-canonical",
            role: "assistant",
            parts: [{ type: "text", text: "Canonical history" }],
          },
        ],
        transport,
      },
    });

    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "New conversation",
      }).disabled,
    ).toBe(true);
  });

  test("follows external messages in place only when the exact host snapshot is eligible", async () => {
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages: vi.fn(async () =>
        streamChunks([
          { type: "start", messageId: "local-answer" },
          ...textChunks("local", "Complete local answer"),
          { type: "finish", finishReason: "stop" },
        ]),
      ),
    };
    let eligible = false;
    const followMessages = { canReplace: () => eligible };
    let control: PetrinautAiComposerControlContext | undefined;
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: {
        conversationId: "follow-one",
        transport,
        followMessages,
        renderComposerControl: (context) => {
          control = context;
          return null;
        },
      },
    });
    await act(async () => {
      await control?.submitText({
        id: "local-question",
        text: "Local question",
      });
    });
    await screen.findByText("Complete local answer");
    const partial: PetrinautAiMessage[] = [
      {
        id: "local-answer",
        role: "assistant",
        parts: [{ type: "text", text: "Same ID but incomplete" }],
      },
    ];
    rerenderPanel({
      conversationId: "follow-one",
      transport,
      followMessages,
      messages: partial,
    });
    await act(async () => {});
    expect(screen.getByText("Complete local answer")).not.toBeNull();
    expect(screen.queryByText("Same ID but incomplete")).toBeNull();
    const caughtUp: PetrinautAiMessage[] = [
      {
        id: "local-answer",
        role: "assistant",
        parts: [{ type: "text", text: "Complete local answer" }],
      },
      {
        id: "external-user",
        role: "user",
        parts: [{ type: "text", text: "External qualification" }],
      },
      {
        id: "external-answer",
        role: "assistant",
        parts: [{ type: "text", text: "Canonical external reply" }],
      },
    ];
    rerenderPanel({
      conversationId: "follow-one",
      transport,
      followMessages,
      messages: caughtUp,
    });
    await act(async () => {});
    expect(screen.queryByText("Canonical external reply")).toBeNull();
    eligible = true;
    // Same array, newly eligible. A rejected candidate must not be latched.
    rerenderPanel({
      conversationId: "follow-one",
      transport,
      followMessages: { canReplace: () => eligible },
      messages: caughtUp,
    });
    await screen.findByText("Canonical external reply");
    expect(screen.getAllByText("Complete local answer")).toHaveLength(1);
    expect(screen.getByText("External qualification")).not.toBeNull();
    rerenderPanel({
      conversationId: "follow-two",
      transport,
      followMessages,
      messages: [
        {
          id: "other",
          role: "assistant",
          parts: [{ type: "text", text: "Other conversation" }],
        },
      ],
    });
    await screen.findByText("Other conversation");
    expect(screen.queryByText("Canonical external reply")).toBeNull();
    expect(transport.sendMessages).toHaveBeenCalledOnce();
  });

  test("following does not replace a locally streaming response even when the host offers a snapshot", async () => {
    let controller: ReadableStreamDefaultController<UIMessageChunk> | undefined;
    let eligible = true;
    const followMessages = { canReplace: () => eligible };
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages: vi.fn(
        async () =>
          new ReadableStream<UIMessageChunk>({
            start: (stream) => {
              controller = stream;
              stream.enqueue({ type: "start", messageId: "streamed-answer" });
              stream.enqueue({ type: "text-start", id: "streamed-text" });
              stream.enqueue({
                type: "text-delta",
                id: "streamed-text",
                delta: "Local stream in progress",
              });
            },
          }),
      ),
    };
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: {
        conversationId: "following-stream",
        transport,
        followMessages,
      },
      initialMessage: "Start local response",
    });
    await screen.findByText("Local stream in progress");
    rerenderPanel({
      conversationId: "following-stream",
      transport,
      followMessages,
      messages: [
        {
          id: "external",
          role: "assistant",
          parts: [{ type: "text", text: "Offered host snapshot" }],
        },
      ],
    });
    await act(async () => {});
    expect(screen.getByText("Local stream in progress")).not.toBeNull();
    expect(screen.queryByText("Offered host snapshot")).toBeNull();
    eligible = false;
    await act(async () => {
      controller?.enqueue({ type: "text-end", id: "streamed-text" });
      controller?.enqueue({ type: "finish", finishReason: "stop" });
      controller?.close();
    });
    expect(screen.getByText("Local stream in progress")).not.toBeNull();
    expect(screen.queryByText("Offered host snapshot")).toBeNull();
  });

  test("following never executes observed pending tools, on arrival, rerender, local idle or reload", async () => {
    const executeMutation = vi.fn<
      NonNullable<PetrinautAiAssistant["executeMutation"]>
    >((call) => call.execute());
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([
        { type: "start", messageId: "local-finished" },
        ...textChunks("local", "Local idle again"),
        { type: "finish", finishReason: "stop" },
      ]),
    );
    const transport = { reconnectToStream: async () => null, sendMessages };
    const observed: PetrinautAiMessage[] = [
      {
        id: "observed",
        role: "assistant",
        parts: [
          {
            type: "tool-updatePlace",
            toolCallId: "observed-mutation",
            state: "input-available",
            input: { placeId: "place-1", update: { name: "MustNotApply" } },
          },
        ],
      },
    ];
    let canReplace = true;
    let control: PetrinautAiComposerControlContext | undefined;
    const config: PetrinautAiAssistant = {
      conversationId: "observed-only",
      transport,
      executeMutation,
      followMessages: { canReplace: () => canReplace },
      renderComposerControl: (context) => {
        control = context;
        return null;
      },
    };
    const mounted = renderTestPanel({
      aiAssistant: config,
      petriNetDefinition: nonEmptySDCPN,
      strictMode: true,
    });
    mounted.rerenderPanel({ ...config, messages: observed });
    await act(async () => {});
    mounted.rerenderPanel({ ...config, messages: [...observed] });
    await act(async () => {});
    expect(executeMutation).not.toHaveBeenCalled();
    expect(sendMessages).not.toHaveBeenCalled();
    canReplace = false;
    await act(async () => {
      await control?.submitText({ id: "local-user", text: "Continue locally" });
    });
    await screen.findByText("Local idle again");
    expect(executeMutation).not.toHaveBeenCalled();
    expect(sendMessages).toHaveBeenCalledOnce();
    expect(mounted.instance.definition.get().places[0]?.name).toBe("PlaceOne");
    mounted.unmount();
    canReplace = true;
    const reopened = renderTestPanel({
      aiAssistant: { ...config, messages: observed },
      petriNetDefinition: nonEmptySDCPN,
      strictMode: true,
    });
    await act(async () => {});
    expect(executeMutation).not.toHaveBeenCalled();
    expect(sendMessages).toHaveBeenCalledOnce();
    expect(reopened.instance.definition.get().places[0]?.name).toBe("PlaceOne");
  });

  test("following still executes locally streamed static tools and continues exactly once", async () => {
    const executeMutation = vi.fn<
      NonNullable<PetrinautAiAssistant["executeMutation"]>
    >((call) => call.execute());
    const sendMessages = vi
      .fn<PetrinautAiTransport["sendMessages"]>()
      .mockResolvedValueOnce(
        streamChunks([
          { type: "start", messageId: "local-tool-message" },
          { type: "start-step" },
          {
            type: "tool-input-available",
            toolName: "updatePlace",
            toolCallId: "local-mutation",
            input: { placeId: "place-1", update: { name: "LocallyApplied" } },
          },
          { type: "finish-step" },
          { type: "finish", finishReason: "tool-calls" },
        ]),
      )
      .mockResolvedValueOnce(
        streamChunks([
          ...textChunks("continued", "Local mutation continued"),
          { type: "finish", finishReason: "stop" },
        ]),
      );
    const mounted = renderTestPanel({
      aiAssistant: {
        conversationId: "local-tools-follow",
        transport: { reconnectToStream: async () => null, sendMessages },
        executeMutation,
        followMessages: { canReplace: () => false },
      },
      petriNetDefinition: nonEmptySDCPN,
      initialMessage: "Change the name",
    });
    await screen.findByText("Local mutation continued", {}, { timeout: 5_000 });
    expect(executeMutation).toHaveBeenCalledOnce();
    expect(sendMessages).toHaveBeenCalledTimes(2);
    expect(mounted.instance.definition.get().places[0]?.name).toBe(
      "LocallyApplied",
    );
  });

  test("following keeps observed interactive tools display-only during ordinary composer continuation", async () => {
    const requests: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages: vi.fn(async ({ messages }) => {
        requests.push(structuredClone(messages));
        return streamChunks(textChunks("reply", "Synthetic continuation"));
      }),
    };
    const mapText = vi.fn(({ text }: { text: string }) => ({ answer: text }));
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: { parse: (raw: unknown) => raw as { question: string } },
      outputParser: { parse: (raw: unknown) => raw as { answer: string } },
      fromComposerText: mapText,
      component: ({ input }) => <span>{input.question}</span>,
    });
    let control: PetrinautAiComposerControlContext | undefined;
    renderTestPanel({
      aiAssistant: {
        conversationId: "external-interactive",
        transport,
        interactiveTools: [hostTool],
        followMessages: { canReplace: () => true },
        messages: [
          {
            id: "external",
            role: "assistant",
            parts: [
              {
                type: "dynamic-tool",
                toolName: "answerQuestion",
                toolCallId: "external-question",
                state: "input-available",
                input: { question: "External question" },
              },
            ],
          },
        ],
        renderComposerControl: (context) => {
          control = context;
          return null;
        },
      },
    });
    await screen.findByText("External question");
    await act(async () => {
      await control?.submitText({ text: "An ordinary local continuation" });
    });
    expect(mapText).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.at(-1)).toMatchObject({
      role: "user",
      parts: [{ type: "text", text: "An ordinary local continuation" }],
    });
    expect(requests[0]?.[0]?.parts[0]).toMatchObject({
      state: "input-available",
    });
  });

  test("following refuses external interactive widget completion on arrival and reload", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>();
    const ExternalQuestion = ({
      submitAndWait,
    }: PetrinautAiInteractiveToolWidgetProps<
      { question: string },
      { answer: string }
    >) => {
      const [completion, setCompletion] = useState("pending");
      return (
        <>
          <button
            type="button"
            onClick={() => {
              if (!submitAndWait) {
                setCompletion("unavailable");
                return;
              }
              void submitAndWait({ answer: "Must not submit" }).then(
                () => setCompletion("authorized"),
                () => setCompletion("rejected"),
              );
            }}
          >
            Complete external question
          </button>
          <span>{completion}</span>
        </>
      );
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: { parse: (raw: unknown) => raw as { question: string } },
      outputParser: { parse: (raw: unknown) => raw as { answer: string } },
      component: ExternalQuestion,
    });
    const config: PetrinautAiAssistant = {
      conversationId: "external-widget",
      transport: { reconnectToStream: async () => null, sendMessages },
      interactiveTools: [hostTool],
      followMessages: { canReplace: () => true },
      messages: [
        {
          id: "external",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "answerQuestion",
              toolCallId: "external-question",
              state: "input-available",
              input: { question: "External question" },
            },
          ],
        },
      ],
    };
    const mounted = renderTestPanel({
      aiAssistant: { ...config, messages: [] },
    });
    mounted.rerenderPanel(config);
    await screen.findByRole("button", { name: "Complete external question" });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Complete external question" }),
      );
    });
    expect(screen.getByText("rejected")).not.toBeNull();
    expect(sendMessages).not.toHaveBeenCalled();
    mounted.unmount();
    renderTestPanel({ aiAssistant: config });
    await screen.findByRole("button", { name: "Complete external question" });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Complete external question" }),
      );
    });
    expect(screen.getByText("rejected")).not.toBeNull();
    expect(sendMessages).not.toHaveBeenCalled();
  });

  test("following refuses observed built-in layout completion before executing a command", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>();
    const { instance } = renderTestPanel({
      aiAssistant: {
        conversationId: "observed-layout-consent",
        transport: { reconnectToStream: async () => null, sendMessages },
        followMessages: { canReplace: () => true },
        messages: [
          {
            id: "external-layout",
            role: "assistant",
            parts: [
              {
                type: "tool-applyAutoLayout",
                toolCallId: "external-layout",
                state: "input-available",
                input: { askUserFirst: true },
              },
            ],
          },
        ],
      },
    });
    const applyLayout = vi.spyOn(instance.commands, "applyAutoLayout");
    await screen.findByRole("button", { name: "Allow" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Allow" }));
      fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    });
    expect(applyLayout).not.toHaveBeenCalled();
    expect(sendMessages).not.toHaveBeenCalled();
  });

  test.each([
    { following: false, completion: "composer" },
    { following: true, completion: "composer" },
    { following: false, completion: "widget" },
    { following: true, completion: "widget" },
  ])(
    "local interactive tools remain usable: $following / $completion",
    async ({ following, completion }) => {
      const sendMessages = vi
        .fn<PetrinautAiTransport["sendMessages"]>()
        .mockResolvedValueOnce(
          streamChunks([
            { type: "start", messageId: "local-question" },
            { type: "start-step" },
            {
              type: "tool-input-available",
              dynamic: true,
              toolName: "answerQuestion",
              toolCallId: "local-question-tool",
              input: { question: "Local question" },
            },
            { type: "finish-step" },
            { type: "finish", finishReason: "tool-calls" },
          ]),
        )
        .mockResolvedValueOnce(
          streamChunks(textChunks("reply", "Local question continued")),
        );
      const mapText = vi.fn(({ text }: { text: string }) => ({ answer: text }));
      const hostTool = definePetrinautAiInteractiveTool({
        toolName: "answerQuestion",
        inputParser: { parse: (raw: unknown) => raw as { question: string } },
        outputParser: { parse: (raw: unknown) => raw as { answer: string } },
        fromComposerText: mapText,
        component: ({ input, submit }) => (
          <button
            type="button"
            onClick={() => submit({ answer: "Local answer" })}
          >
            {input.question}
          </button>
        ),
      });
      let control: PetrinautAiComposerControlContext | undefined;
      renderTestPanel({
        aiAssistant: {
          conversationId: "local-interactive",
          transport: { reconnectToStream: async () => null, sendMessages },
          interactiveTools: [hostTool],
          ...(following ? { followMessages: { canReplace: () => false } } : {}),
          renderComposerControl: (context) => {
            control = context;
            return null;
          },
        },
        initialMessage: "Start local question",
      });
      await screen.findByRole("button", { name: "Local question" });
      await act(async () => {
        if (completion === "composer")
          await control?.submitText({ text: "Local answer" });
        else
          fireEvent.click(
            screen.getByRole("button", { name: "Local question" }),
          );
      });
      await screen.findByText("Local question continued");
      expect(sendMessages).toHaveBeenCalledTimes(2);
      expect(mapText).toHaveBeenCalledTimes(completion === "composer" ? 1 : 0);
      expect(sendMessages.mock.calls[1]?.[0].messages.at(-1)?.parts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            toolCallId: "local-question-tool",
            state: "output-available",
            output: { answer: "Local answer" },
          }),
        ]),
      );
    },
  );

  test("hydrates asynchronous host messages once for each conversation", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      async () => new ReadableStream<UIMessageChunk>(),
    );
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages,
    };
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: {
        conversationId: "conversation-1",
        transport,
      },
    });

    expect(screen.queryByText("Rehydrated first conversation")).toBeNull();

    rerenderPanel({
      conversationId: "conversation-1",
      messages: [
        {
          id: "assistant-history-1",
          role: "assistant",
          parts: [{ type: "text", text: "Rehydrated first conversation" }],
        },
      ],
      transport,
    });

    expect(
      await screen.findByText("Rehydrated first conversation"),
    ).not.toBeNull();
    expect(sendMessages).not.toHaveBeenCalled();

    rerenderPanel({
      conversationId: "conversation-2",
      messages: [
        {
          id: "assistant-history-2",
          role: "assistant",
          parts: [{ type: "text", text: "Rehydrated second conversation" }],
        },
      ],
      transport,
    });

    expect(
      await screen.findByText("Rehydrated second conversation"),
    ).not.toBeNull();
    expect(screen.queryByText("Rehydrated first conversation")).toBeNull();
    expect(sendMessages).not.toHaveBeenCalled();
  });

  test("replays StrictMode effects without stranding an initially recovered tool", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([
        ...textChunks("reply", "Done."),
        { type: "finish", finishReason: "stop" },
      ]),
    );
    renderTestPanel({
      strictMode: true,
      aiAssistant: {
        conversationId: "strict-history",
        messages: [
          {
            id: "strict-call",
            role: "assistant",
            parts: [
              {
                type: "tool-readPetrinautDoc",
                toolCallId: "strict-read",
                state: "input-available",
                input: { doc: "ai-assistant" },
              },
            ],
          },
        ],
        transport: { reconnectToStream: async () => null, sendMessages },
      },
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledOnce());
  });

  test("does not carry a stopped browser generation into a different conversation", async () => {
    let latest: PetrinautAiComposerControlContext | undefined;
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([
        ...textChunks("reply", "Done."),
        { type: "finish", finishReason: "stop" },
      ]),
    );
    const config = (conversationId: string): PetrinautAiAssistant => ({
      conversationId,
      messages: [
        {
          id: `${conversationId}-call`,
          role: "assistant",
          parts: [
            {
              type: "tool-readPetrinautDoc",
              toolCallId: `${conversationId}-read`,
              state: "input-available",
              input: { doc: "ai-assistant" },
            },
          ],
        },
      ],
      transport: { reconnectToStream: async () => null, sendMessages },
      requestStop: async () => "already-settled",
      renderComposerControl: (context) => {
        latest = context;
        return null;
      },
    });
    const { rerenderPanel } = renderTestPanel({ aiAssistant: config("first") });
    await act(async () => {
      await latest?.stop();
    });
    await waitFor(() => expect(latest?.stopped).toBe(true));
    expect(sendMessages).not.toHaveBeenCalled();
    rerenderPanel(config("second"));
    await waitFor(() => expect(sendMessages).toHaveBeenCalledOnce());
    expect(sendMessages.mock.calls[0]?.[0].chatId).toBe("second");
  });

  test("does not deliver a previous conversation's asynchronous browser result into its replacement", async () => {
    let releaseLayout: (() => void) | undefined;
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([
        ...textChunks("reply", "Done."),
        { type: "finish", finishReason: "stop" },
      ]),
    );
    const transport: PetrinautAiTransport = {
      reconnectToStream: async () => null,
      sendMessages,
    };
    const { instance, rerenderPanel } = renderTestPanel({
      aiAssistant: {
        conversationId: "old-layout",
        messages: [
          {
            id: "layout-call",
            role: "assistant",
            parts: [
              {
                type: "tool-applyAutoLayout",
                toolCallId: "old-layout",
                state: "input-available",
                input: { askUserFirst: false },
              },
            ],
          },
        ],
        transport,
      },
    });
    const applyAutoLayout = instance.commands.applyAutoLayout.bind(
      instance.commands,
    );
    const layout = vi
      .spyOn(instance.commands, "applyAutoLayout")
      .mockImplementation(async () => {
        await new Promise<void>((resolve) => {
          releaseLayout = resolve;
        });
        return applyAutoLayout();
      });
    await waitFor(() => expect(releaseLayout).toBeDefined());
    rerenderPanel({
      conversationId: "replacement",
      messages: [
        {
          id: "replacement-history",
          role: "assistant",
          parts: [{ type: "text", text: "Settled replacement" }],
        },
      ],
      transport,
    });
    await act(async () => {
      releaseLayout?.();
      await layout.mock.results[0]?.value;
      // Drain the explicit continuation timer following the awaited command.
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 20);
      });
    });
    expect(sendMessages).not.toHaveBeenCalled();
  });

  test("executes a canonical built-in with an empty host tool catalogue", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      ({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks([
            { type: "start-step" },
            { type: "text-start", id: "resumed" },
            {
              type: "text-delta",
              id: "resumed",
              delta: "Live net received.",
            },
            { type: "text-end", id: "resumed" },
          ]),
        );
      },
    );
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages,
    };
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: {
        automaticTools: [],
        conversationId: "conversation-with-pending-tool",
        messages: [],
        transport,
      },
      petriNetDefinition: nonEmptySDCPN,
    });
    const pendingMessages: PetrinautAiMessage[] = [
      {
        id: "assistant-pending-net-read",
        role: "assistant",
        parts: [
          {
            type: "tool-getLatestNetDefinition",
            state: "input-available",
            toolCallId: "pending-net-read",
            input: {},
          },
        ],
      },
    ];

    rerenderPanel({
      automaticTools: [],
      conversationId: "conversation-with-pending-tool",
      messages: pendingMessages,
      transport,
    });

    expect(await screen.findByText("Live net received.")).not.toBeNull();
    await waitFor(() => expect(sendMessages).toHaveBeenCalledOnce());
    const submittedTool = requestMessages[0]?.[0]?.parts[0];
    expect(submittedTool).toMatchObject({
      type: "tool-getLatestNetDefinition",
      state: "output-available",
      toolCallId: "pending-net-read",
      output: {
        title: "AI assistant panel test",
        definition: canonicalizePetrinautIds(nonEmptySDCPN),
        extensions: DEFAULT_PETRINAUT_EXTENSIONS,
      },
    });

    rerenderPanel({
      automaticTools: [],
      conversationId: "conversation-with-pending-tool",
      messages: pendingMessages,
      transport,
    });
    expect(sendMessages).toHaveBeenCalledOnce();
  });

  test("continues through consecutive automatic client tools", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      ({ messages }) => {
        requestMessages.push(structuredClone(messages));
        if (requestMessages.length <= 2) {
          const toolCallId = `automatic-net-read-${requestMessages.length}`;
          return Promise.resolve(
            streamChunks([
              { type: "start-step" },
              {
                type: "tool-input-available",
                toolCallId,
                toolName: getLatestNetDefinitionToolName,
                input: {},
              },
              { type: "finish-step" },
              { type: "finish", finishReason: "tool-calls" },
            ]),
          );
        }
        return Promise.resolve(
          streamChunks(
            textChunks("automatic-complete", "Construction complete"),
          ),
        );
      },
    );

    renderTestPanel({
      aiAssistant: {
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
      initialMessage: "Construct the net",
      petriNetDefinition: nonEmptySDCPN,
    });

    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(3));
    expect(await screen.findByText("Construction complete")).not.toBeNull();
    expect(
      requestMessages[1]?.flatMap((message) => message.parts),
    ).toContainEqual(
      expect.objectContaining({
        state: "output-available",
        toolCallId: "automatic-net-read-1",
      }),
    );
    expect(
      requestMessages[2]?.flatMap((message) => message.parts),
    ).toContainEqual(
      expect.objectContaining({
        state: "output-available",
        toolCallId: "automatic-net-read-2",
      }),
    );
  });

  test("submits multiple automatic tool outputs in one continuation", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      ({ messages }) => {
        requestMessages.push(structuredClone(messages));
        if (requestMessages.length === 1) {
          return Promise.resolve(
            streamChunks([
              { type: "start-step" },
              {
                type: "tool-input-available",
                toolCallId: "batched-net-read-1",
                toolName: getLatestNetDefinitionToolName,
                input: {},
              },
              {
                type: "tool-input-available",
                toolCallId: "batched-net-read-2",
                toolName: getLatestNetDefinitionToolName,
                input: {},
              },
              { type: "finish-step" },
              { type: "finish", finishReason: "tool-calls" },
            ]),
          );
        }
        return Promise.resolve(
          streamChunks(textChunks("batch-complete", "Both reads received")),
        );
      },
    );

    renderTestPanel({
      aiAssistant: {
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
      initialMessage: "Read the net twice",
      petriNetDefinition: nonEmptySDCPN,
    });

    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Both reads received")).not.toBeNull();
    const continuationParts = requestMessages[1]?.flatMap(
      (message) => message.parts,
    );
    expect(continuationParts).toContainEqual(
      expect.objectContaining({
        state: "output-available",
        toolCallId: "batched-net-read-1",
      }),
    );
    expect(continuationParts).toContainEqual(
      expect.objectContaining({
        state: "output-available",
        toolCallId: "batched-net-read-2",
      }),
    );
  });

  test("does not continue while a sibling automatic tool is pending", async () => {
    let releaseLayout: (() => void) | undefined;
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.resolve(
        streamChunks([
          { type: "start-step" },
          {
            type: "tool-input-available",
            toolCallId: "staggered-net-read",
            toolName: getLatestNetDefinitionToolName,
            input: {},
          },
          {
            type: "tool-input-available",
            toolCallId: "staggered-layout",
            toolName: "applyAutoLayout",
            input: { askUserFirst: false },
          },
          { type: "finish-step" },
          { type: "finish", finishReason: "tool-calls" },
        ]),
      ),
    );

    renderTestPanel({
      aiAssistant: {
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
      initialMessage: "Read and lay out the net",
      petriNetDefinition: nonEmptySDCPN,
    });
    const instance = testInstances.at(-1);
    if (instance === undefined) {
      throw new Error("Expected the panel to create a Petrinaut instance.");
    }
    const layout = vi
      .spyOn(instance.commands, "applyAutoLayout")
      .mockImplementation(async () => {
        await new Promise<void>((resolve) => {
          releaseLayout = resolve;
        });
        return { commitCount: 0 };
      });

    await waitFor(() => expect(releaseLayout).toBeDefined());
    await act(
      () =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 20);
        }),
    );
    expect(sendMessages).toHaveBeenCalledOnce();

    await act(async () => {
      releaseLayout?.();
      await layout.mock.results[0]?.value;
    });
  });

  test("invalidates registered Voice controls before typed submit while active publication is pending", async () => {
    const events: string[] = [];
    let finishVoiceEnd: (() => void) | undefined;
    const endVoice = vi.fn(() => {
      events.push("end");
      return new Promise<void>((resolve) => {
        finishVoiceEnd = resolve;
      });
    });
    const sendMessages = vi.fn(() => {
      events.push("submit");
      return Promise.resolve(
        streamChunks(
          textChunks("pending-active-handoff", "Pending handoff accepted"),
        ),
      );
    });
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      const { registerVoiceModeControls } = context;

      useEffect(
        () =>
          registerVoiceModeControls({
            end: endVoice,
            pause: vi.fn(),
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [registerVoiceModeControls],
      );

      return (
        <button type="button" onClick={() => context.setInputMode("voice")}>
          Select voice before active publication
        </button>
      );
    };

    renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => <VoiceMode context={context} />,
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Select voice before active publication",
      }),
    );
    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, {
      target: { value: "Typed during activation" },
    });
    const sendButton = screen.getByRole("button", { name: "Send message" });
    fireEvent.click(sendButton);
    fireEvent.click(sendButton);
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(events).toEqual(["end"]);
    expect(sendMessages).not.toHaveBeenCalled();

    await act(async () => finishVoiceEnd?.());
    await screen.findByText("Pending handoff accepted");

    expect(events).toEqual(["end", "submit"]);
    expect(endVoice).toHaveBeenCalledOnce();
    expect(sendMessages).toHaveBeenCalledOnce();
  });

  test("invalidates active Voice mode before submitting initial CTA text", async () => {
    const events: string[] = [];
    let finishVoiceEnd: (() => void) | undefined;
    const endVoice = vi.fn(() => {
      events.push("end");
      return new Promise<void>((resolve) => {
        finishVoiceEnd = resolve;
      });
    });
    const sendMessages = vi.fn(() => {
      events.push("submit");
      return Promise.resolve(
        streamChunks(textChunks("cta-handoff", "CTA handoff accepted")),
      );
    });
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      const {
        inputMode,
        registerVoiceModeControls,
        setVoiceActive: publishVoiceActive,
      } = context;

      useEffect(
        () =>
          registerVoiceModeControls({
            end: endVoice,
            pause: vi.fn(),
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [registerVoiceModeControls],
      );
      useEffect(() => {
        if (inputMode === "voice") {
          publishVoiceActive(true);
        }
      }, [inputMode, publishVoiceActive]);

      return <div>{`Voice mode ${inputMode}`}</div>;
    };
    const aiAssistant: PetrinautAiAssistant = {
      renderVoiceMode: (context) => <VoiceMode context={context} />,
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages,
      },
    };
    const rendered = renderTestPanel({ aiAssistant, strictMode: true });
    fireEvent.click(screen.getByRole("button", { name: "Start voice mode" }));
    await screen.findByText("Voice mode voice");

    rendered.rerenderPanelWithInitialMessage("Create the support workflow");

    expect(events).toEqual(["end"]);
    expect(sendMessages).not.toHaveBeenCalled();

    await act(async () => finishVoiceEnd?.());
    await screen.findByText("CTA handoff accepted");

    expect(events).toEqual(["end", "submit"]);
    expect(endVoice).toHaveBeenCalledOnce();
    expect(sendMessages).toHaveBeenCalledOnce();
  });

  test("sends each request with the panel's input mode at that moment", async () => {
    const sentModes: unknown[] = [];
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      ({ body }) => {
        sentModes.push(
          body !== undefined && "inputMode" in body ? body.inputMode : null,
        );
        return Promise.resolve(
          streamChunks(
            textChunks(`reply-${sentModes.length}`, "Typed text accepted"),
          ),
        );
      },
    );
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      const { submitText } = context;
      return (
        <>
          <div>{`Voice mode ${context.inputMode}`}</div>
          <button
            type="button"
            onClick={() => {
              void submitText({ text: "Typed during Voice" });
            }}
          >
            Type during Voice
          </button>
        </>
      );
    };
    const rendered = renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => <VoiceMode context={context} />,
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
    });
    // Voice is chosen but no session is active, as while it asks consent.
    fireEvent.click(screen.getByRole("button", { name: "Start voice mode" }));
    await screen.findByText("Voice mode voice");

    // Text sent while Voice is chosen gets Voice's allowance.
    fireEvent.click(screen.getByRole("button", { name: "Type during Voice" }));
    await screen.findByText("Typed text accepted");
    expect(sentModes).toEqual(["voice"]);

    // The empty-net prompt returns the panel to text in the same pass that
    // sends its message, and the request says so.
    rendered.rerenderPanelWithInitialMessage("Model a queue");
    await vi.waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(2));
    expect(sentModes).toEqual(["voice", "text"]);
    expect(screen.getByText("Voice mode text")).not.toBeNull();
  });

  test("sends Voice input and its automatic follow-up with Voice's input mode", async () => {
    const sentModes: unknown[] = [];
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      ({ body }) => {
        sentModes.push(
          body !== undefined && "inputMode" in body ? body.inputMode : null,
        );
        if (sentModes.length === 1) {
          // The reply calls a browser tool, so the panel sends its result in
          // a follow-up of its own.
          return Promise.resolve(
            streamChunks([
              { type: "start-step" },
              {
                type: "tool-input-available",
                toolCallId: "voice-net-read",
                toolName: getLatestNetDefinitionToolName,
                input: {},
              },
              { type: "finish-step" },
              { type: "finish", finishReason: "tool-calls" },
            ]),
          );
        }
        return Promise.resolve(
          streamChunks(textChunks("voice-follow-up", "Voice turn complete")),
        );
      },
    );
    let latestVoiceContext: PetrinautAiVoiceModeContext | undefined;
    renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => {
          latestVoiceContext = context;
          return <div>{`Voice mode ${context.inputMode}`}</div>;
        },
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
      petriNetDefinition: nonEmptySDCPN,
    });
    fireEvent.click(screen.getByRole("button", { name: "Start voice mode" }));
    await screen.findByText("Voice mode voice");

    await act(async () => {
      await latestVoiceContext?.submitVoiceInput({
        selection: [],
        text: "Read the net",
      });
    });
    await screen.findByText("Voice turn complete");

    expect(sendMessages).toHaveBeenCalledTimes(2);
    expect(sentModes).toEqual(["voice", "voice"]);
  });

  test("invalidates active Voice mode before submitting typed text exactly once", async () => {
    const events: string[] = [];
    let finishVoiceEnd: (() => void) | undefined;
    let latestVoiceContext: PetrinautAiVoiceModeContext | undefined;
    const endVoice = vi.fn(() => {
      events.push("end");
      return new Promise<void>((resolve) => {
        finishVoiceEnd = resolve;
      });
    });
    const sendMessages = vi.fn(() => {
      events.push("submit");
      return Promise.resolve(
        streamChunks(textChunks("typed-handoff", "Typed handoff accepted")),
      );
    });
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      const { registerVoiceModeControls } = context;

      useEffect(
        () =>
          registerVoiceModeControls({
            end: endVoice,
            pause: vi.fn(),
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [registerVoiceModeControls],
      );

      return (
        <button
          type="button"
          onClick={() => {
            context.setVoiceActive(true);
            context.setInputMode("voice");
          }}
        >
          Activate voice session
        </button>
      );
    };

    renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => {
          latestVoiceContext = context;
          return <VoiceMode context={context} />;
        },
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Activate voice session" }),
    );
    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Typed takeover" } });
    const sendButton = screen.getByRole("button", { name: "Send message" });
    fireEvent.click(sendButton);
    fireEvent.click(sendButton);
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(events).toEqual(["end"]);
    expect(sendMessages).not.toHaveBeenCalled();
    expect(textarea.value).toBe("Typed takeover");
    expect(textarea.disabled).toBe(true);
    expect(latestVoiceContext?.inputMode).toBe("text");

    await act(async () => finishVoiceEnd?.());
    await screen.findByText("Typed handoff accepted");

    expect(events).toEqual(["end", "submit"]);
    expect(sendMessages).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(textarea);
  });

  test("preserves typed text when Voice invalidation throws synchronously", async () => {
    let latestVoiceContext: PetrinautAiVoiceModeContext | undefined;
    const endVoice = vi.fn(() => {
      throw new Error("Voice invalidation failed.");
    });
    const sendMessages = vi.fn(() =>
      Promise.resolve(
        streamChunks(textChunks("unexpected-handoff", "Unexpected submit")),
      ),
    );
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      const { registerVoiceModeControls } = context;

      useEffect(
        () =>
          registerVoiceModeControls({
            end: endVoice,
            pause: vi.fn(),
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [registerVoiceModeControls],
      );

      return (
        <button
          type="button"
          onClick={() => {
            context.setVoiceActive(true);
            context.setInputMode("voice");
          }}
        >
          Activate failing voice session
        </button>
      );
    };

    renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => {
          latestVoiceContext = context;
          return <VoiceMode context={context} />;
        },
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Activate failing voice session" }),
    );
    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Keep this draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await act(async () => {});

    expect(endVoice).toHaveBeenCalledOnce();
    expect(sendMessages).not.toHaveBeenCalled();
    expect(textarea.value).toBe("Keep this draft");
    expect(textarea.disabled).toBe(false);
    expect(latestVoiceContext?.inputMode).toBe("voice");
    expect(
      await screen.findByText("Voice invalidation failed."),
    ).not.toBeNull();
  });

  test("restores a typed draft when its post-Voice message submission rejects", async () => {
    let finishVoiceEnd: (() => void) | undefined;
    let rejectSubmission: ((reason: Error) => void) | undefined;
    const endVoice = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishVoiceEnd = resolve;
        }),
    );
    const sendMessages = vi.fn(
      () =>
        new Promise<ReadableStream<UIMessageChunk>>((_resolve, reject) => {
          rejectSubmission = reject;
        }),
    );
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      useEffect(
        () =>
          context.registerVoiceModeControls({
            end: endVoice,
            pause: vi.fn(),
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [context],
      );

      return (
        <button
          type="button"
          onClick={() => {
            context.setVoiceActive(true);
            context.setInputMode("voice");
          }}
        >
          Activate Voice for rejected message
        </button>
      );
    };

    renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => <VoiceMode context={context} />,
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Activate Voice for rejected message",
      }),
    );
    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Recover this draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await act(async () => finishVoiceEnd?.());
    await waitFor(() => expect(sendMessages).toHaveBeenCalledOnce());

    await act(async () => {
      rejectSubmission?.(new Error("Typed handoff rejected."));
    });

    expect(await screen.findByText("Typed handoff rejected.")).not.toBeNull();
    expect(textarea.value).toBe("Recover this draft");
    expect(textarea.disabled).toBe(false);
    expect(endVoice).toHaveBeenCalledOnce();
  });

  test("does not replace newer composer input when a Voice handoff rejects", async () => {
    let finishVoiceEnd: (() => void) | undefined;
    let rejectSubmission: ((reason: Error) => void) | undefined;
    const endVoice = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishVoiceEnd = resolve;
        }),
    );
    const sendMessages = vi.fn(
      () =>
        new Promise<ReadableStream<UIMessageChunk>>((_resolve, reject) => {
          rejectSubmission = reject;
        }),
    );
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      useEffect(
        () =>
          context.registerVoiceModeControls({
            end: endVoice,
            pause: vi.fn(),
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [context],
      );

      return (
        <button type="button" onClick={() => context.setInputMode("voice")}>
          Select Voice for newer draft
        </button>
      );
    };

    renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => <VoiceMode context={context} />,
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Select Voice for newer draft" }),
    );
    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Original draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await act(async () => finishVoiceEnd?.());
    await waitFor(() => expect(sendMessages).toHaveBeenCalledOnce());
    fireEvent.change(textarea, { target: { value: "Unrelated newer input" } });

    await act(async () => {
      rejectSubmission?.(new Error("Late handoff rejection."));
    });

    expect(textarea.value).toBe("Unrelated newer input");
    expect(textarea.disabled).toBe(false);
  });

  test("restores a typed draft when its post-Voice tool submission rejects", async () => {
    let finishVoiceEnd: (() => void) | undefined;
    const endVoice = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishVoiceEnd = resolve;
        }),
    );
    const sendMessages = vi.fn(() =>
      Promise.reject(new Error("Mapped handoff rejected.")),
    );
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ input }) => <span>{input.question}</span>,
    });
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      useEffect(
        () =>
          context.registerVoiceModeControls({
            end: endVoice,
            pause: vi.fn(),
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [context],
      );

      return (
        <button type="button" onClick={() => context.setInputMode("voice")}>
          Select Voice for mapped handoff
        </button>
      );
    };

    renderTestPanel({
      aiAssistant: {
        interactiveTools: [hostTool],
        messages: [
          {
            id: "assistant-pending-question",
            parts: [
              {
                input: { question: "Which environment?" },
                state: "input-available",
                toolCallId: "pending-question",
                toolName: "answerQuestion",
                type: "dynamic-tool",
              },
            ],
            role: "assistant",
          } as unknown as PetrinautAiMessage,
        ],
        renderVoiceMode: (context) => <VoiceMode context={context} />,
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Select Voice for mapped handoff" }),
    );
    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Production" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await act(async () => finishVoiceEnd?.());

    expect(await screen.findByText("Mapped handoff rejected.")).not.toBeNull();
    expect(textarea.value).toBe("Production");
    expect(textarea.disabled).toBe(false);
    expect(endVoice).toHaveBeenCalledOnce();
  });

  test("orders prompt-chip submission after Voice invalidation exactly once", async () => {
    const events: string[] = [];
    let finishVoiceEnd: (() => void) | undefined;
    const endVoice = vi.fn(() => {
      events.push("end");
      return new Promise<void>((resolve) => {
        finishVoiceEnd = resolve;
      });
    });
    const sendMessages = vi.fn(() => {
      events.push("submit");
      return Promise.resolve(
        streamChunks(textChunks("prompt-response", "Prompt accepted")),
      );
    });
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      useEffect(
        () =>
          context.registerVoiceModeControls({
            end: endVoice,
            pause: vi.fn(),
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [context],
      );

      return (
        <button type="button" onClick={() => context.setInputMode("voice")}>
          Select Voice before prompt
        </button>
      );
    };

    renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => <VoiceMode context={context} />,
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
      petriNetDefinition: {
        ...emptySDCPN,
        places: [
          {
            colorId: null,
            dynamicsEnabled: false,
            id: "place__review",
            name: "Review",
            x: 0,
            y: 0,
          },
        ],
      },
    });

    const promptChip = screen.getByRole("button", {
      name: /Suggest improvements/u,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Select Voice before prompt" }),
    );
    fireEvent.click(promptChip);
    fireEvent.click(promptChip);

    expect(events).toEqual(["end"]);
    expect(sendMessages).not.toHaveBeenCalled();

    await act(async () => finishVoiceEnd?.());
    await screen.findByText("Prompt accepted");

    expect(events).toEqual(["end", "submit"]);
    expect(endVoice).toHaveBeenCalledOnce();
    expect(sendMessages).toHaveBeenCalledOnce();
  });

  test("pauses active Voice mode once the panel closes and does not resume on reopen", () => {
    const pauseVoice = vi.fn();
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      const { registerVoiceModeControls } = context;

      useEffect(
        () =>
          registerVoiceModeControls({
            end: async () => undefined,
            pause: pauseVoice,
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [registerVoiceModeControls],
      );

      return (
        <button type="button" onClick={() => context.setVoiceActive(true)}>
          Activate voice session
        </button>
      );
    };
    const setAiAssistantOpen = vi.fn();
    const openEditorContext = {
      ...editorContextValue,
      setAiAssistantOpen,
    };
    const aiAssistant: PetrinautAiAssistant = {
      renderVoiceMode: (context) => <VoiceMode context={context} />,
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages: vi.fn(),
      },
    };
    const rendered = renderTestPanel({
      aiAssistant,
      editorContext: openEditorContext,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Activate voice session" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close AI assistant" }));
    expect(setAiAssistantOpen).toHaveBeenCalledWith(false);
    expect(pauseVoice).not.toHaveBeenCalled();

    // The content stays mounted while the panel is closed and pauses Voice
    // when it sees the panel close.
    rendered.rerenderPanel(aiAssistant, {
      ...openEditorContext,
      isAiAssistantOpen: false,
    });
    expect(pauseVoice).toHaveBeenCalledOnce();

    rendered.rerenderPanel(aiAssistant, openEditorContext);

    expect(pauseVoice).toHaveBeenCalledOnce();
  });

  test("pauses registered Voice controls on close while active publication is pending", () => {
    const pauseVoice = vi.fn();
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      const { registerVoiceModeControls } = context;

      useEffect(
        () =>
          registerVoiceModeControls({
            end: async () => undefined,
            pause: pauseVoice,
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [registerVoiceModeControls],
      );

      return (
        <button type="button" onClick={() => context.setInputMode("voice")}>
          Select pending voice session
        </button>
      );
    };
    const aiAssistant: PetrinautAiAssistant = {
      renderVoiceMode: (context) => <VoiceMode context={context} />,
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages: vi.fn(),
      },
    };
    const rendered = renderTestPanel({
      aiAssistant,
      editorContext: editorContextValue,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Select pending voice session" }),
    );
    rendered.rerenderPanel(aiAssistant, {
      ...editorContextValue,
      isAiAssistantOpen: false,
    });

    expect(pauseVoice).toHaveBeenCalledOnce();
  });

  test("exposes provider-neutral voice mode state and stable controls", () => {
    const inputModes: PetrinautAiInputMode[] = [];
    const setInputModeReferences = new Set<unknown>();
    const setVoiceActiveReferences = new Set<unknown>();
    const submitVoiceInputReferences = new Set<unknown>();
    const aiAssistant: PetrinautAiAssistant = {
      renderVoiceMode: (context) => {
        inputModes.push(context.inputMode);
        setInputModeReferences.add(context.setInputMode);
        setVoiceActiveReferences.add(context.setVoiceActive);
        submitVoiceInputReferences.add(context.submitVoiceInput);

        return (
          <button type="button" onClick={() => context.setInputMode("voice")}>
            {context.isAiAssistantOpen
              ? "Open voice mode"
              : "Closed voice mode"}
          </button>
        );
      },
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages: vi.fn(),
      },
    };
    const rendered = renderTestPanel({ aiAssistant });

    fireEvent.click(screen.getByRole("button", { name: "Open voice mode" }));
    expect(inputModes.at(-1)).toBe("voice");

    rendered.rerenderPanel(aiAssistant, {
      ...editorContextValue,
      isAiAssistantOpen: false,
    });

    expect(screen.getByText("Closed voice mode")).not.toBeNull();
    expect(setInputModeReferences.size).toBe(1);
    expect(setVoiceActiveReferences.size).toBe(1);
    expect(submitVoiceInputReferences.size).toBe(1);
  });

  test("keeps one mounted voice mode when the panel closes and reopens", () => {
    voiceModeMounts = 0;
    voiceModeUnmounts = 0;
    const VoiceMode = ({ isOpen }: { isOpen: boolean }) => {
      useEffect(() => {
        voiceModeMounts += 1;
        return () => {
          voiceModeUnmounts += 1;
        };
      }, []);
      return <div>{`Voice mode ${isOpen ? "open" : "closed"}`}</div>;
    };
    const aiAssistant: PetrinautAiAssistant = {
      renderVoiceMode: ({ isAiAssistantOpen }) => (
        <VoiceMode isOpen={isAiAssistantOpen} />
      ),
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages: vi.fn(),
      },
    };
    const rendered = renderTestPanel({ aiAssistant });

    expect(screen.getByText("Voice mode open")).not.toBeNull();
    rendered.rerenderPanel(aiAssistant, {
      ...editorContextValue,
      isAiAssistantOpen: false,
    });
    expect(screen.getByText("Voice mode closed")).not.toBeNull();
    rendered.rerenderPanel(aiAssistant, editorContextValue);

    expect(screen.getByText("Voice mode open")).not.toBeNull();
    expect(voiceModeMounts).toBe(1);
    expect(voiceModeUnmounts).toBe(0);
  });

  test("forwards optional host Voice actions to the production dock", async () => {
    const takeTurn = vi.fn();
    const repeatQuestion = vi.fn();
    const readFullResponse = vi.fn();
    const setSpeakerMuted = vi.fn();
    const setSpeakerVolume = vi.fn();
    const VoiceMode = ({
      context,
      replayAllowed,
    }: {
      context: PetrinautAiVoiceModeContext;
      replayAllowed: boolean;
    }) => {
      const { registerVoiceModeControls, reportVoiceSessionState } = context;

      useEffect(
        () =>
          registerVoiceModeControls({
            end: async () => undefined,
            pause: vi.fn(),
            readFullResponse,
            reconnect: vi.fn(),
            repeatQuestion,
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
            setSpeakerMuted,
            setSpeakerVolume,
            takeTurn,
          }),
        [registerVoiceModeControls],
      );
      useEffect(() => {
        reportVoiceSessionState({
          canReadFullResponse: replayAllowed,
          canRepeatQuestion: replayAllowed,
          canTakeTurn: true,
          errorMessage: null,
          microphoneLevel: 0,
          microphoneMuted: false,
          phase: "speaking",
          speakerMuted: false,
          speakerVolume: 0.25,
        });
        return () => reportVoiceSessionState(null);
      }, [replayAllowed, reportVoiceSessionState]);

      return null;
    };
    const aiAssistant = (replayAllowed: boolean): PetrinautAiAssistant => ({
      renderVoiceMode: (context) => (
        <VoiceMode context={context} replayAllowed={replayAllowed} />
      ),
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages: vi.fn(),
      },
    });

    const rendered = renderTestPanel({ aiAssistant: aiAssistant(true) });

    fireEvent.click(await screen.findByRole("button", { name: "Your turn" }));
    expect(takeTurn).toHaveBeenCalledOnce();

    const audioOptions = screen.getByRole("button", {
      name: "Audio options",
    });
    expect(audioOptions.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(audioOptions);
    await waitFor(() =>
      expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(
        true,
      ),
    );
    const repeatQuestionItem = screen.getByRole("button", {
      name: "Repeat question",
    });
    expect((repeatQuestionItem as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(repeatQuestionItem);
    expect(repeatQuestion).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Mute speaker" }));
    expect(setSpeakerMuted).toHaveBeenCalledWith(true);
    const volume = screen.getByRole("slider", { name: "Speaker volume" });
    volume.focus();
    fireEvent.keyDown(volume, { key: "ArrowRight" });
    await waitFor(() => expect(setSpeakerVolume).toHaveBeenCalledWith(0.3));

    const readFullResponseItem = screen.getByRole("button", {
      name: "Read full reply",
    });
    expect((readFullResponseItem as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(readFullResponseItem);
    expect(readFullResponse).toHaveBeenCalledOnce();

    fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });
    await waitFor(() => {
      expect(audioOptions.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(audioOptions);
    });
    rendered.rerenderPanel(aiAssistant(false), editorContextValue);
    fireEvent.click(audioOptions);
    expect(
      (
        await screen.findByRole("button", { name: "Repeat question" })
      ).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Read full reply",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  test("retires missing and unmounted optional host Voice actions", async () => {
    const setSpeakerMuted = vi.fn();
    const setSpeakerVolume = vi.fn();
    const VoiceMode = ({
      context,
      speakerControls,
    }: {
      context: PetrinautAiVoiceModeContext;
      speakerControls: boolean;
    }) => {
      const { registerVoiceModeSessionControls, reportVoiceSessionState } =
        context;

      useEffect(() => {
        if (!registerVoiceModeSessionControls) return;
        return registerVoiceModeSessionControls({
          end: async () => undefined,
          pause: vi.fn(),
          ...(speakerControls ? { setSpeakerMuted, setSpeakerVolume } : {}),
        });
      }, [registerVoiceModeSessionControls, speakerControls]);
      useEffect(() => {
        reportVoiceSessionState({
          canReadFullResponse: true,
          canRepeatQuestion: true,
          canTakeTurn: true,
          errorMessage: null,
          microphoneLevel: 0,
          microphoneMuted: false,
          phase: "speaking",
          speakerMuted: false,
          speakerVolume: 0.5,
        });
        return () => reportVoiceSessionState(null);
      }, [reportVoiceSessionState]);

      return null;
    };
    const aiAssistant = (
      mounted: boolean,
      speakerControls: boolean,
    ): PetrinautAiAssistant => ({
      renderVoiceMode: (context) =>
        mounted ? (
          <VoiceMode context={context} speakerControls={speakerControls} />
        ) : null,
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages: vi.fn(),
      },
    });
    const rendered = renderTestPanel({
      aiAssistant: aiAssistant(true, true),
    });

    expect(screen.queryByRole("button", { name: "Your turn" })).toBeNull();
    await screen.findByRole("region", { name: "Voice session" });
    fireEvent.click(screen.getByRole("button", { name: "Audio options" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Mute speaker" }),
    );
    expect(setSpeakerMuted).toHaveBeenCalledWith(true);
    fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });

    rendered.rerenderPanel(aiAssistant(true, false), editorContextValue);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Audio options" }),
      ).toBeNull(),
    );
    expect(
      screen.queryByRole("button", { name: "Mute microphone" }),
    ).toBeNull();

    rendered.rerenderPanel(aiAssistant(false, false), editorContextValue);

    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Voice session" }),
      ).toBeNull(),
    );
  });

  test("ends active Voice mode when the unified composer returns to text", () => {
    voiceModeMounts = 0;
    voiceModeUnmounts = 0;
    const endVoice = vi.fn(async () => undefined);
    const VoiceMode = (context: PetrinautAiVoiceModeContext) => {
      const { inputMode, registerVoiceModeControls, setVoiceActive } = context;
      useEffect(() => {
        voiceModeMounts += 1;
        return () => {
          voiceModeUnmounts += 1;
        };
      }, []);
      useEffect(
        () =>
          registerVoiceModeControls({
            end: endVoice,
            pause: vi.fn(),
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [registerVoiceModeControls],
      );
      useEffect(() => {
        if (inputMode === "voice") {
          setVoiceActive(true);
        }
      }, [inputMode, setVoiceActive]);
      return (
        <button type="button" onClick={() => context.setInputMode("text")}>
          {`Voice mode ${inputMode}`}
        </button>
      );
    };
    const sendMessages = vi.fn();
    const aiAssistant: PetrinautAiAssistant = {
      renderVoiceMode: (context) => <VoiceMode {...context} />,
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages,
      },
    };

    renderTestPanel({ aiAssistant });

    fireEvent.click(screen.getByRole("button", { name: "Start voice mode" }));
    expect(screen.getByText("Voice mode voice")).not.toBeNull();
    expect(
      screen.getByRole("textbox", { name: "Message AI assistant" }),
    ).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Voice mode voice" }));

    expect(screen.getByPlaceholderText("Continue iterating...")).not.toBeNull();
    expect(endVoice).toHaveBeenCalledOnce();
    expect(voiceModeMounts).toBe(1);
    expect(voiceModeUnmounts).toBe(0);
    expect(sendMessages).not.toHaveBeenCalled();
  });

  test("falls back to text when Voice becomes unavailable", () => {
    let latestInputMode = "text";
    const aiAssistant: PetrinautAiAssistant = {
      renderVoiceMode: (context) => {
        latestInputMode = context.inputMode;
        return <div>Voice mode</div>;
      },
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages: vi.fn(),
      },
    };
    const rendered = renderTestPanel({ aiAssistant });
    fireEvent.click(screen.getByRole("button", { name: "Start voice mode" }));
    expect(latestInputMode).toBe("voice");

    const unavailableAssistant: PetrinautAiAssistant = {
      transport: aiAssistant.transport,
    };
    rendered.rerenderPanel(unavailableAssistant, editorContextValue);

    expect(screen.queryByText("Voice mode")).toBeNull();
    expect(screen.getByPlaceholderText("Continue iterating...")).not.toBeNull();
  });

  test("ends Voice from its dock and leaves the panel open", async () => {
    const events: string[] = [];
    const endVoice = vi.fn(async () => {
      events.push("end");
    });
    const pauseVoice = vi.fn(() => events.push("pause"));
    const setAiAssistantOpen = vi.fn(() => events.push("close"));
    const VoiceMode = ({
      context,
    }: {
      context: PetrinautAiVoiceModeContext;
    }) => {
      const {
        inputMode,
        registerVoiceModeControls,
        reportVoiceSessionState,
        setVoiceActive,
      } = context;

      useEffect(
        () =>
          registerVoiceModeControls({
            end: endVoice,
            pause: pauseVoice,
            reconnect: vi.fn(),
            resume: vi.fn(),
            setMicrophoneMuted: vi.fn(),
          }),
        [registerVoiceModeControls],
      );
      useEffect(() => {
        if (inputMode !== "voice") {
          return;
        }
        setVoiceActive(true);
        reportVoiceSessionState({
          errorMessage: null,
          microphoneLevel: 0,
          microphoneMuted: false,
          phase: "listening",
        });
      }, [inputMode, reportVoiceSessionState, setVoiceActive]);

      return null;
    };

    renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => <VoiceMode context={context} />,
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages: vi.fn(),
        },
      },
      editorContext: {
        ...editorContextValue,
        setAiAssistantOpen,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start voice mode" }));

    const dock = await screen.findByRole("region", { name: "Voice session" });
    fireEvent.click(
      within(dock).getByRole("button", { name: "End voice mode" }),
    );

    expect(events).toEqual(["end"]);
    expect(endVoice).toHaveBeenCalledOnce();
    expect(pauseVoice).not.toHaveBeenCalled();
    expect(setAiAssistantOpen).not.toHaveBeenCalled();
  });

  test("accepts one voice input while generic chat is streaming and submits it after settlement", async () => {
    let firstStreamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    let secondStreamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    const requests: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requests.push(structuredClone(messages));
        if (requests.length === 1) {
          return Promise.resolve(
            new ReadableStream({
              start(controller) {
                firstStreamController = controller;
                controller.enqueue({ type: "start-step" });
                controller.enqueue({
                  type: "tool-input-available",
                  dynamic: true,
                  toolCallId: "queued-question",
                  toolName: "answerQuestion",
                  input: { question: "Who approves it?" },
                });
              },
            }),
          );
        }
        if (requests.length === 2) {
          return Promise.resolve(
            new ReadableStream({
              start(controller) {
                secondStreamController = controller;
                for (const chunk of textChunks(
                  "acknowledgement",
                  "Answer accepted",
                )) {
                  controller.enqueue(chunk);
                }
              },
            }),
          );
        }
        return Promise.resolve(
          streamChunks(textChunks("next-answer", "Next answer accepted")),
        );
      }),
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ input }) => <span>{input.question}</span>,
    });
    let latestVoiceContext: PetrinautAiVoiceModeContext | undefined;

    renderTestPanel({
      aiAssistant: {
        interactiveTools: [hostTool],
        renderVoiceMode: (context) => {
          latestVoiceContext = context;
          return (
            <button
              type="button"
              onClick={() => {
                void (context.status === "ready"
                  ? context.submitText({ text: "Begin" })
                  : context.submitVoiceInput({
                      selection: [],
                      text: "Queued voice input",
                    }));
              }}
            >
              {context.status === "ready" ? "Begin" : "Answer now"}
            </button>
          );
        },
        transport,
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Begin" }));
    await screen.findByRole("button", { name: "Answer now" });
    expect(latestVoiceContext?.canAcceptVoiceInput).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Answer now" }));
    await waitFor(() =>
      expect(latestVoiceContext?.canAcceptVoiceInput).toBe(false),
    );
    expect(requests).toHaveLength(1);

    await act(async () => firstStreamController?.close());
    await screen.findByText("Answer accepted");

    expect(requests).toHaveLength(2);
    expect(latestVoiceContext?.status).toBe("streaming");
    expect(latestVoiceContext?.canAcceptVoiceInput).toBe(true);
    expect(requests[1]?.at(-1)).toMatchObject({
      metadata: {
        source: "voice",
        voiceToolCallIds: ["queued-question"],
      },
      role: "assistant",
    });
    expect(
      requests[1]?.some(
        (message) =>
          message.role === "user" &&
          message.parts.some(
            (part) =>
              part.type === "text" && part.text === "Queued voice input",
          ),
      ),
    ).toBe(false);

    void latestVoiceContext?.submitVoiceInput({
      selection: [],
      text: "Next voice input",
    });
    await waitFor(() =>
      expect(latestVoiceContext?.canAcceptVoiceInput).toBe(false),
    );
    expect(requests).toHaveLength(2);

    await act(async () => secondStreamController?.close());
    await screen.findByText("Next answer accepted");
    expect(requests).toHaveLength(3);
    expect(requests[2]?.at(-1)).toMatchObject({
      metadata: { source: "voice" },
      role: "user",
      parts: [{ type: "text", text: "Next voice input" }],
    });
  });

  test("reopens the voice input buffer when the conversation changes", async () => {
    let streamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(() =>
        Promise.resolve(
          new ReadableStream({
            start(controller) {
              streamController = controller;
              for (const chunk of textChunks("question", "Question ready")) {
                controller.enqueue(chunk);
              }
            },
          }),
        ),
      ),
    };
    let latestVoiceContext: PetrinautAiVoiceModeContext | undefined;
    const createAiAssistant = (
      conversationId: string,
    ): PetrinautAiAssistant => ({
      conversationId,
      renderVoiceMode: (context) => {
        latestVoiceContext = context;
        return null;
      },
      transport,
    });
    const rendered = renderTestPanel({
      aiAssistant: createAiAssistant("conversation-1"),
    });
    let initialSubmission: Promise<unknown> | undefined;
    act(() => {
      initialSubmission = latestVoiceContext?.submitText({ text: "Begin" });
    });
    void initialSubmission?.catch(() => undefined);
    await waitFor(() => expect(latestVoiceContext?.status).toBe("streaming"));
    let queuedAnswer: Promise<unknown> | undefined;
    act(() => {
      queuedAnswer = latestVoiceContext?.submitVoiceInput({
        selection: [],
        target: "message",
        text: "Queued voice input",
      });
    });
    const queuedAnswerRejection = expect(queuedAnswer).rejects.toThrow(
      "The voice conversation changed.",
    );
    await waitFor(() =>
      expect(latestVoiceContext?.canAcceptVoiceInput).toBe(false),
    );

    rendered.rerenderPanel(createAiAssistant("conversation-2"));

    await queuedAnswerRejection;
    await waitFor(() =>
      expect(latestVoiceContext?.canAcceptVoiceInput).toBe(true),
    );
    await act(async () => streamController?.close());
  });

  test("releases experiment activity when the host control unmounts", async () => {
    const RunningExperiment = ({
      reportExperimentRunning,
    }: PetrinautAiComposerControlContext) => {
      useEffect(
        () => reportExperimentRunning?.(true),
        [reportExperimentRunning],
      );
      return null;
    };
    const assistant: PetrinautAiAssistant = {
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages: vi.fn(),
      },
      renderComposerControl: (context) => <RunningExperiment {...context} />,
    };
    const rendered = renderTestPanel({ aiAssistant: assistant });
    await screen.findByText("Experiment running");
    rendered.rerenderPanel({ ...assistant, renderComposerControl: () => null });
    await waitFor(() =>
      expect(screen.queryByText("Experiment running")).toBeNull(),
    );
  });

  test("an older activity cleanup cannot clear a newer host report", async () => {
    let controls: PetrinautAiComposerControlContext | undefined;
    renderTestPanel({
      aiAssistant: {
        transport: {
          reconnectToStream: async () => null,
          sendMessages: vi.fn(),
        },
        renderComposerControl: (context) => {
          controls = context;
          return null;
        },
      },
    });
    let clearFirst: (() => void) | undefined;
    let clearSecond: (() => void) | undefined;
    act(() => {
      clearFirst = controls?.reportExperimentRunning?.(true);
    });
    act(() => {
      clearSecond = controls?.reportExperimentRunning?.(true);
    });
    act(() => clearFirst?.());
    expect(screen.queryByText("Experiment running")).not.toBeNull();
    act(() => clearSecond?.());
    expect(screen.queryByText("Experiment running")).toBeNull();
  });

  test("exposes the generated useChat conversation identity to host controls", async () => {
    const chatIds: string[] = [];
    const observedConversationIds = new Set<string>();
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ chatId }) => {
        chatIds.push(chatId);
        return Promise.resolve(
          streamChunks(
            textChunks("generated-id-response", "Generated ID used"),
          ),
        );
      }),
    };

    renderTestPanel({
      aiAssistant: {
        renderComposerControl: (context) => {
          observedConversationIds.add(context.conversationId);
          return (
            <button
              type="button"
              onClick={() => {
                void context.submitText({ text: "Use generated identity" });
              }}
            >
              Submit with generated identity
            </button>
          );
        },
        transport,
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Submit with generated identity" }),
    );
    await screen.findByText("Generated ID used");

    expect(chatIds).toHaveLength(1);
    expect(chatIds[0]).toBeTruthy();
    expect(observedConversationIds).toEqual(new Set(chatIds));
  });

  test("submits to the current chat when the conversation identity changes", async () => {
    const chatIds: string[] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ chatId }) => {
        chatIds.push(chatId);
        return Promise.resolve(
          streamChunks(textChunks("second-response", "Second chat used")),
        );
      }),
    };
    const createAiAssistant = (
      conversationId: string,
    ): PetrinautAiAssistant => ({
      conversationId,
      renderComposerControl: (context) => (
        <SubmitForSecondConversation {...context} />
      ),
      transport,
    });
    const rendered = renderTestPanel({
      aiAssistant: createAiAssistant("conversation-1"),
    });

    rendered.rerenderPanel(createAiAssistant("conversation-2"));
    await waitFor(() => expect(chatIds).toHaveLength(1));

    expect(chatIds).toEqual(["conversation-2"]);
  });

  test("shares one stable submission path between alternate and keyboard text", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const chatIds: string[] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ chatId, messages }) => {
        chatIds.push(chatId);
        requestMessages.push(structuredClone(messages));
        const responseId = `response-${requestMessages.length}`;
        return Promise.resolve(
          streamChunks([
            { type: "start-step" },
            { type: "text-start", id: responseId },
            {
              type: "text-delta",
              id: responseId,
              delta: `Response ${requestMessages.length}`,
            },
            { type: "text-end", id: responseId },
          ]),
        );
      }),
    };
    const submitTextReferences = new Set<unknown>();
    const stopReferences = new Set<unknown>();
    const observedConversationIds = new Set<string | undefined>();
    const aiAssistant: PetrinautAiAssistant = {
      conversationId: "voice-conversation-1",
      renderComposerControl: (context) => {
        submitTextReferences.add(context.submitText);
        stopReferences.add(context.stop);
        observedConversationIds.add(context.conversationId);

        return (
          <button
            type="button"
            onClick={() => {
              void context.submitText({
                id: "voice-turn-1",
                text: "  Alternate turn  ",
              });
            }}
          >
            Submit alternate text
          </button>
        );
      },
      transport,
    };

    renderTestPanel({ aiAssistant });

    fireEvent.click(
      screen.getByRole("button", { name: "Submit alternate text" }),
    );
    await screen.findByText("Response 1");

    const textarea = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Keyboard turn" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    await screen.findByText("Response 2");

    expect(chatIds).toEqual(["voice-conversation-1", "voice-conversation-1"]);
    expect(requestMessages[0]?.[0]).toMatchObject({
      id: "voice-turn-1",
      parts: [{ text: "Alternate turn", type: "text" }],
      role: "user",
    });
    expect(requestMessages[1]?.at(-1)).toMatchObject({
      parts: [{ text: "Keyboard turn", type: "text" }],
      role: "user",
    });
    expect(requestMessages[1]?.at(-1)?.id).not.toBe("voice-turn-1");
    expect(submitTextReferences.size).toBe(1);
    expect(stopReferences.size).toBe(1);
    expect(observedConversationIds).toEqual(new Set(["voice-conversation-1"]));
  });

  test("stops the current response through the host composer control", async () => {
    const aborted = vi.fn();
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(
        ({
          abortSignal,
        }: Parameters<PetrinautAiTransport["sendMessages"]>[0]) =>
          Promise.resolve(
            new ReadableStream<UIMessageChunk>({
              start(controller) {
                controller.enqueue({ type: "start-step" });
                controller.enqueue({ type: "text-start", id: "partial" });
                controller.enqueue({
                  type: "text-delta",
                  id: "partial",
                  delta: "Partial response",
                });
                abortSignal?.addEventListener("abort", () => {
                  aborted();
                  controller.error(new DOMException("Aborted", "AbortError"));
                });
              },
            }),
          ),
      ),
    };

    renderTestPanel({
      aiAssistant: {
        primaryLabel: "Chat",
        additionalTab: {
          label: "Ledger",
          content: <p>Ledger body</p>,
          activityIdentities: [],
        },
        renderComposerControl: ({ stop }) => (
          <button
            type="button"
            onClick={() => {
              void stop();
            }}
          >
            Stop from host control
          </button>
        ),
        transport,
      },
      initialMessage: "Start a long response",
    });
    await screen.findByText("Partial response");
    fireEvent.click(screen.getByRole("tab", { name: "Ledger" }));

    fireEvent.click(
      screen.getByRole("button", { name: "Stop from host control" }),
    );

    await waitFor(() => expect(aborted).toHaveBeenCalledOnce());
    expect(await screen.findByText("Stopped")).not.toBeNull();
    await waitFor(() =>
      expect(
        screen
          .getByRole("tab", { name: "Chat" })
          .querySelector("[data-attention]"),
      ).not.toBeNull(),
    );
  });

  test("records a durable Stop before cancelling the local stream", async () => {
    const localCancellation = vi.fn();
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(
        ({
          abortSignal,
        }: Parameters<PetrinautAiTransport["sendMessages"]>[0]) =>
          Promise.resolve(
            new ReadableStream<UIMessageChunk>({
              start(controller) {
                controller.enqueue({ type: "start-step" });
                controller.enqueue({ type: "text-start", id: "partial" });
                controller.enqueue({
                  type: "text-delta",
                  id: "partial",
                  delta: "Durably stopping",
                });
                abortSignal?.addEventListener("abort", () => {
                  localCancellation();
                  controller.error(new DOMException("Aborted", "AbortError"));
                });
              },
            }),
          ),
      ),
    };
    const requestStop = vi.fn(async () => "stop-requested" as const);

    renderTestPanel({
      aiAssistant: { requestStop, transport },
      initialMessage: "Start durable work",
    });
    await screen.findByText("Durably stopping");

    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));

    await waitFor(() => expect(requestStop).toHaveBeenCalledOnce());
    await waitFor(() => expect(localCancellation).toHaveBeenCalledOnce());
    expect(requestStop.mock.invocationCallOrder[0]).toBeLessThan(
      localCancellation.mock.invocationCallOrder[0]!,
    );
    expect(await screen.findByText("Response stopped")).not.toBeNull();
  });

  test("keeps a response completed before the durable Stop race", async () => {
    const localCancellation = vi.fn();
    let streamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(
        ({
          abortSignal,
        }: Parameters<PetrinautAiTransport["sendMessages"]>[0]) =>
          Promise.resolve(
            new ReadableStream<UIMessageChunk>({
              start(controller) {
                streamController = controller;
                controller.enqueue({ type: "start-step" });
                controller.enqueue({ type: "text-start", id: "answer" });
                controller.enqueue({
                  type: "text-delta",
                  id: "answer",
                  delta: "Completed response",
                });
                abortSignal?.addEventListener("abort", localCancellation);
              },
            }),
          ),
      ),
    };
    const requestStop = vi.fn(async () => {
      streamController?.enqueue({ type: "text-end", id: "answer" });
      streamController?.enqueue({ type: "finish-step" });
      streamController?.enqueue({ type: "finish", finishReason: "stop" });
      streamController?.close();
      return "already-settled" as const;
    });

    renderTestPanel({
      aiAssistant: { requestStop, transport },
      initialMessage: "Race a completed response",
    });
    await screen.findByText("Completed response");

    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));

    await waitFor(() => expect(requestStop).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toHaveProperty("disabled", true),
    );
    expect(localCancellation).not.toHaveBeenCalled();
    expect(screen.queryByText("Response stopped")).toBeNull();
  });

  test("withholds the client-tool follow-up when a durable Stop lands after a tool-calls step", async () => {
    let streamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.resolve(
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            streamController = controller;
            controller.enqueue({ type: "start-step" });
            controller.enqueue({ type: "text-start", id: "preamble" });
            controller.enqueue({
              type: "text-delta",
              id: "preamble",
              delta: "Checking the net",
            });
          },
        }),
      ),
    );
    const requestStop = vi.fn(async () => {
      // The step settles as a tool-calls step while the durable Stop is in
      // flight, so Flue has nothing left to abort and reports already-settled.
      streamController?.enqueue({ type: "text-end", id: "preamble" });
      streamController?.enqueue({
        type: "tool-input-available",
        toolCallId: "stopped-mutation",
        toolName: "updatePlace",
        input: { placeId: "place-1", update: { name: "MustNotApply" } },
      });
      streamController?.enqueue({ type: "finish-step" });
      streamController?.enqueue({ type: "finish", finishReason: "tool-calls" });
      streamController?.close();
      return "already-settled" as const;
    });

    renderTestPanel({
      aiAssistant: {
        requestStop,
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
      initialMessage: "Stop me mid-tool",
      petriNetDefinition: nonEmptySDCPN,
    });
    await screen.findByText("Checking the net");

    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));

    await waitFor(() => expect(requestStop).toHaveBeenCalledOnce());
    expect(await screen.findByText("Response stopped")).not.toBeNull();
    // Let both deferred execution and any follow-up drain: withholding only
    // the send is insufficient if the mutation already ran after Stop.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(testInstances.at(-1)?.definition.get().places[0]?.name).toBe(
      "PlaceOne",
    );
    expect(sendMessages).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Send message" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  test.each([false, true])(
    "preserves a failed durable Stop after completion (pending tool: %s)",
    async (withTool) => {
      let streamController:
        | ReadableStreamDefaultController<UIMessageChunk>
        | undefined;
      let latest: PetrinautAiComposerControlContext | undefined;
      const failure = new Error("Durable stop failed");
      const requestStop = vi.fn(async () => {
        throw failure;
      });
      const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
        async () =>
          new ReadableStream<UIMessageChunk>({
            start(controller) {
              streamController = controller;
              controller.enqueue({ type: "start-step" });
              controller.enqueue({ type: "text-start", id: "preamble" });
              controller.enqueue({
                type: "text-delta",
                id: "preamble",
                delta: "Work in progress",
              });
            },
          }),
      );
      renderTestPanel({
        aiAssistant: {
          requestStop,
          transport: { reconnectToStream: async () => null, sendMessages },
          renderComposerControl: (context) => {
            latest = context;
            return null;
          },
        },
        initialMessage: "Start work",
        petriNetDefinition: nonEmptySDCPN,
      });
      await screen.findByText("Work in progress");
      await act(async () => latest?.stop());
      expect(requestStop).toHaveBeenCalledOnce();
      expect(
        (await screen.findAllByText(/Durable stop failed/u)).length,
      ).toBeGreaterThan(0);

      await act(async () => {
        streamController?.enqueue({ type: "text-end", id: "preamble" });
        if (withTool) {
          streamController?.enqueue({
            type: "tool-input-available",
            toolCallId: "withheld-mutation",
            toolName: "updatePlace",
            input: { placeId: "place-1", update: { name: "MustNotApply" } },
          });
        }
        streamController?.enqueue({ type: "finish-step" });
        streamController?.enqueue({
          type: "finish",
          finishReason: withTool ? "tool-calls" : "stop",
        });
        streamController?.close();
      });
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

      expect(latest?.status).toBe("error");
      expect(latest?.stopped).toBe(false);
      expect(screen.queryByText("Response stopped")).toBeNull();
      expect(
        screen.getAllByText(/Durable stop failed/u).length,
      ).toBeGreaterThan(0);
      expect(testInstances.at(-1)?.definition.get().places[0]?.name).toBe(
        "PlaceOne",
      );
      expect(sendMessages).toHaveBeenCalledOnce();
    },
  );

  test("the canonical guide tool returns Brunch's host-aware assistant guidance", async () => {
    let latest: PetrinautAiComposerControlContext | undefined;
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([
        ...textChunks("reply", "Done."),
        { type: "finish", finishReason: "stop" },
      ]),
    );
    renderTestPanel({
      aiAssistant: {
        messages: [
          {
            id: "guide-call",
            role: "assistant",
            parts: [
              {
                type: "tool-readPetrinautDoc",
                toolCallId: "guide-read",
                state: "input-available",
                input: { doc: "ai-assistant" },
              },
            ],
          },
        ],
        transport: { reconnectToStream: async () => null, sendMessages },
        renderComposerControl: (context) => {
          latest = context;
          return null;
        },
      },
    });
    await waitFor(() =>
      expect(latest?.messages[0]?.parts).toContainEqual(
        expect.objectContaining({
          toolCallId: "guide-read",
          state: "output-available",
          output: expect.stringContaining(
            "`petrinaut_layout_auto` tool applies layout immediately",
          ) as unknown,
        }),
      ),
    );
  });

  test("reports a textless automatic browser failure to hosts and its matching tool", async () => {
    let latest: PetrinautAiComposerControlContext | undefined;
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([
        { type: "start-step" },
        {
          type: "tool-input-available",
          toolCallId: "invalid-doc",
          toolName: "readPetrinautDoc",
          input: { doc: "not-a-guide-page" },
        },
        { type: "finish-step" },
        { type: "finish", finishReason: "tool-calls" },
      ]),
    );
    renderTestPanel({
      aiAssistant: {
        transport: { reconnectToStream: async () => null, sendMessages },
        renderComposerControl: (context) => {
          latest = context;
          return null;
        },
      },
      initialMessage: "Read the guide",
    });
    await waitFor(() => expect(latest?.status).toBe("error"));
    await waitFor(() =>
      expect(latest?.messages.at(-1)?.parts).toContainEqual(
        expect.objectContaining({
          toolCallId: "invalid-doc",
          state: "output-error",
          errorText: expect.any(String) as unknown,
        }),
      ),
    );
    expect(sendMessages).toHaveBeenCalledOnce();
  });

  test("runs an in-band browser call only at its document-lane turn, so Stop aborts a queued call before it starts", async () => {
    const abortedAtRun = new Map<string, boolean>();
    const run = vi.fn<
      NonNullable<PetrinautAiAssistant["inBandBrowserTools"]>["run"]
    >(
      ({ toolCallId, signal }) =>
        new Promise((_resolve, reject) => {
          abortedAtRun.set(toolCallId, signal.aborted);
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      async ({ abortSignal }) =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "start-step" });
            for (const toolCallId of ["running-read", "queued-read"]) {
              controller.enqueue({
                type: "tool-input-available",
                toolCallId,
                toolName: getLatestNetDefinitionToolName,
                input: {},
              });
            }
            abortSignal?.addEventListener("abort", () =>
              controller.error(new DOMException("Aborted", "AbortError")),
            );
          },
        }),
    );
    renderTestPanel({
      aiAssistant: {
        transport: { reconnectToStream: async () => null, sendMessages },
        inBandBrowserTools: {
          has: (toolName) => toolName === getLatestNetDefinitionToolName,
          run,
        },
      },
      initialMessage: "Read the net twice",
      petriNetDefinition: nonEmptySDCPN,
    });

    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    expect(run.mock.calls[0]?.[0].toolCallId).toBe("running-read");

    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));

    expect(await screen.findByText("Response stopped")).not.toBeNull();
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(abortedAtRun.get("queued-read")).toBe(true);
  });

  test.each([
    {
      type: "tool-output-error",
      dynamic: true,
      toolCallId: "refused",
      errorText: "Read the net first.",
    },
    {
      type: "tool-output-available",
      dynamic: true,
      toolCallId: "refused",
      output: "Read the net first.",
    },
  ] satisfies UIMessageChunk[])(
    "stops claiming a call the server settled before issuing it ($type), and still claims a later call issued late",
    async (settlement) => {
      const binding = { conversationId: "conversation", documentId: "net" };
      const claims: string[] = [];
      const posts: string[] = [];
      // The Brunch server: it never issues the refused call, and issues the
      // pending read on its third claim.
      const brunchFetch = vi.fn<typeof fetch>(async (url, init) => {
        const path = new URL(url instanceof Request ? url.url : url.toString())
          .pathname;
        if (init?.method === "POST") {
          posts.push(path);
          return new Response(null, { status: 200 });
        }
        claims.push(path);
        if (
          path.endsWith("/pending") &&
          claims.filter((claim) => claim === path).length >= 3
        )
          return Response.json({
            capability: "capability",
            binding: canonicalContent(binding),
            toolName: getLatestNetDefinitionToolName,
            input: {},
          });
        return new Response(null, { status: 404 });
      });
      const calls = createInBandBrowserCalls({
        client: Promise.resolve({
          url: "http://brunch.local/agents/hash/instance",
        } as FlueClient),
        actorKey: "owner",
        fetch: brunchFetch,
        binding,
        metadataFor: () => undefined,
        prepareInput: () => {},
        admit: async () => ({ admitted: true }),
        acceptsRevision: () => true,
      });
      const signals = new Map<string, AbortSignal>();
      const runs: Promise<void>[] = [];
      const claimsOf = (toolCallId: string) =>
        claims.filter((path) => path.endsWith(`/browser-calls/${toolCallId}`))
          .length;
      // Only the first request streams the calls; their continuation is empty.
      let requests = 0;
      const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
        async () =>
          ++requests > 1
            ? streamChunks([])
            : new ReadableStream<UIMessageChunk>({
                async start(controller) {
                  controller.enqueue({ type: "start-step" });
                  controller.enqueue({
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "refused",
                    toolName: "addPlace",
                    input: { name: "Queue" },
                  });
                  controller.enqueue({
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "pending",
                    toolName: getLatestNetDefinitionToolName,
                    input: {},
                  });
                  // The refusal arrives while the page is still claiming.
                  while (claimsOf("refused") < 2)
                    await new Promise((resolve) => setTimeout(resolve, 10));
                  controller.enqueue(settlement);
                  controller.enqueue({ type: "finish-step" });
                  controller.enqueue({ type: "finish" });
                  controller.close();
                },
              }),
      );
      const captureException = vi.fn();
      renderTestPanel({
        aiAssistant: {
          transport: { reconnectToStream: async () => null, sendMessages },
          inBandBrowserTools: {
            has: calls.has,
            run: (call, execute) => {
              signals.set(call.toolCallId, call.signal);
              const run = calls.run(call, execute);
              runs.push(run.catch(() => {}));
              return run;
            },
          },
        },
        errorTracker: { captureException },
        initialMessage: "Add a queue, then read the net",
        petriNetDefinition: nonEmptySDCPN,
      });

      await waitFor(() => expect(signals.get("refused")?.aborted).toBe(true));
      const claimsAtRefusal = claimsOf("refused");
      // Well inside the claim window, and many claim intervals later.
      await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
      expect(claimsOf("refused")).toBe(claimsAtRefusal);
      await waitFor(() =>
        expect(posts).toEqual(["/agents/hash/instance/browser-calls/pending"]),
      );
      await Promise.all(runs);
      expect(claimsOf("pending")).toBe(3);
      expect(signals.get("pending")?.aborted).toBe(false);
      expect(captureException).not.toHaveBeenCalled();
    },
  );

  test("does not execute tools from a durably stopped reopened response", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([]),
    );
    renderTestPanel({
      aiAssistant: {
        messages: [
          {
            id: "stopped",
            role: "assistant",
            metadata: { stopped: true },
            parts: [
              {
                type: "tool-updatePlace",
                toolCallId: "stopped-mutation",
                state: "input-available",
                input: { placeId: "place-1", update: { name: "MustNotApply" } },
              },
            ],
          },
        ],
        transport: { reconnectToStream: async () => null, sendMessages },
      },
      petriNetDefinition: nonEmptySDCPN,
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(testInstances.at(-1)?.definition.get().places[0]?.name).toBe(
      "PlaceOne",
    );
    expect(sendMessages).not.toHaveBeenCalled();
    expect(screen.getByText("Response stopped")).not.toBeNull();
  });

  test("does not execute tools from a failed reopened response", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([]),
    );
    const execute = vi.fn(() => ({ done: true }));
    renderTestPanel({
      aiAssistant: {
        automaticTools: [
          {
            toolName: "hostAutomatic",
            inputParser: { parse: (raw: unknown) => raw as { value: number } },
            outputParser: { parse: (raw: unknown) => raw as { done: true } },
            execute,
          },
        ],
        messages: [
          {
            id: "failed",
            role: "assistant",
            metadata: { failed: true },
            parts: [
              {
                type: "tool-updatePlace",
                toolCallId: "failed-mutation",
                state: "input-available",
                input: { placeId: "place-1", update: { name: "MustNotApply" } },
              },
              {
                type: "dynamic-tool",
                toolName: "hostAutomatic",
                toolCallId: "failed-automatic",
                state: "input-available",
                input: { value: 1 },
              },
            ],
          },
        ],
        transport: { reconnectToStream: async () => null, sendMessages },
      },
      petriNetDefinition: nonEmptySDCPN,
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(testInstances.at(-1)?.definition.get().places[0]?.name).toBe(
      "PlaceOne",
    );
    expect(execute).not.toHaveBeenCalled();
    expect(sendMessages).not.toHaveBeenCalled();
    expect(screen.getAllByText("No result — response failed")).toHaveLength(4);
  });

  test("never runs an in-band browser call it only hydrated from another panel's turn (T2)", async () => {
    const run = vi.fn<
      NonNullable<PetrinautAiAssistant["inBandBrowserTools"]>["run"]
    >(async () => {});
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([]),
    );
    renderTestPanel({
      aiAssistant: {
        // Another panel's turn, still running: its stream delivered these calls.
        messages: [
          {
            id: "other-panel-turn",
            role: "assistant",
            parts: [
              {
                type: "dynamic-tool",
                toolName: "addPlace",
                toolCallId: "other-panel-mutation",
                state: "input-available",
                input: { name: "Queue" },
              },
              {
                type: `tool-${getLatestNetDefinitionToolName}`,
                toolCallId: "other-panel-read",
                state: "input-available",
                input: {},
              } as PetrinautAiMessage["parts"][number],
            ],
          },
        ],
        // Brunch's history arrives as followed messages.
        followMessages: { canReplace: () => true },
        inBandBrowserTools: {
          has: (toolName) =>
            toolName === "addPlace" ||
            toolName === getLatestNetDefinitionToolName,
          run,
        },
        transport: { reconnectToStream: async () => null, sendMessages },
      },
      petriNetDefinition: nonEmptySDCPN,
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(run).not.toHaveBeenCalled();
    expect(sendMessages).not.toHaveBeenCalled();
  });

  test("leaves a consent-gated tool the in-band path owns to that path, while still running other automatic tools", async () => {
    const removePlaceTool = hashPetrinautHostTools.find(
      ({ toolName }) => toolName === "petrinaut_remove_place",
    );
    if (!removePlaceTool) throw new Error("The page has no remove tool.");
    const removePlace = vi.fn(removePlaceTool.execute);
    const hostSave: BrunchHostSave = {
      read: () => ({ title: "Net", lastSavedTime: null, refusal: null }),
      save: vi.fn<BrunchHostSave["save"]>(),
    };
    const hostAutomatic = vi.fn(({ input }: { input: unknown }) => ({
      doubled: (input as { value: number }).value * 2,
    }));
    const admit = vi.fn(async () => ({ admitted: true }) as const);
    const brunchFetch = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 404 }),
    );
    const calls = createInBandBrowserCalls({
      client: Promise.resolve({
        url: "http://brunch.local/agents/hash/instance",
      } as FlueClient),
      actorKey: "owner",
      fetch: brunchFetch,
      binding: { conversationId: "conversation", documentId: "net" },
      metadataFor: () => undefined,
      prepareInput: () => {},
      admit,
      acceptsRevision: () => true,
    });
    expect(calls.has("petrinaut_remove_place")).toBe(true);
    expect(calls.has(brunchTools.appSaveNet)).toBe(true);
    expect(calls.has("hostAutomatic")).toBe(false);
    const run = vi.fn(calls.run);
    // A continuation replies, so a settled turn ends.
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks([...textChunks("reply", "Done.")]),
    );
    const { instance } = renderTestPanel({
      aiAssistant: {
        // Calls that reach the panel only as parts, with the chat `ready`.
        messages: [
          {
            id: "ready-turn",
            role: "assistant",
            parts: [
              {
                type: "dynamic-tool",
                toolName: "petrinaut_remove_place",
                toolCallId: "remove-call",
                state: "input-available",
                input: {
                  editor_id: hashProcessEditorId,
                  placeId:
                    canonicalizePetrinautIds(nonEmptySDCPN).places[0]?.id,
                },
              },
              {
                type: "dynamic-tool",
                toolName: brunchTools.appSaveNet,
                toolCallId: "save-call",
                state: "input-available",
                input: { documentId: "web~net" },
              },
              {
                type: "dynamic-tool",
                toolName: "hostAutomatic",
                toolCallId: "automatic-call",
                state: "input-available",
                input: { value: 2 },
              },
            ],
          },
        ],
        automaticTools: [
          ...hashPetrinautHostTools.map((tool) =>
            tool === removePlaceTool ? { ...tool, execute: removePlace } : tool,
          ),
          createHashPetrinautSaveTool(hostSave),
          {
            toolName: "hostAutomatic",
            inputParser: { parse: (raw: unknown) => raw as { value: number } },
            outputParser: { parse: (raw: unknown) => raw },
            execute: hostAutomatic,
          },
        ],
        inBandBrowserTools: { has: calls.has, run },
        transport: { reconnectToStream: async () => null, sendMessages },
      },
      petriNetDefinition: nonEmptySDCPN,
    });

    await waitFor(() => expect(hostAutomatic).toHaveBeenCalledOnce());
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(removePlace).not.toHaveBeenCalled();
    expect(hostSave.save).not.toHaveBeenCalled();
    expect(instance.definition.get().places.map(({ name }) => name)).toEqual([
      "PlaceOne",
    ]);
    expect(run).not.toHaveBeenCalled();
    expect(admit).not.toHaveBeenCalled();
  });

  const getNetInput = { editor_id: hashProcessEditorId, detail: "outline" };
  const streamingGetNet = () =>
    vi.fn<PetrinautAiTransport["sendMessages"]>(
      async ({ abortSignal }) =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "start-step" });
            controller.enqueue({
              type: "tool-input-available",
              dynamic: true,
              toolCallId: "read-call",
              toolName: "petrinaut_get_net",
              input: getNetInput,
            });
            abortSignal?.addEventListener("abort", () =>
              controller.error(new DOMException("Aborted", "AbortError")),
            );
          },
        }),
    );

  test("passes the fields an automatic tool handed its in-band call to the call's metadata, the last handed replacing the first", async () => {
    const binding = { conversationId: "conversation", documentId: "net" };
    const brunchFetch = vi.fn<typeof fetch>(async (_url, init) =>
      init?.method === "POST"
        ? new Response(null, { status: 200 })
        : Response.json({
            capability: "capability",
            binding: canonicalContent(binding),
            toolName: "petrinaut_get_net",
            input: getNetInput,
          }),
    );
    const metadataFor = vi.fn<
      Parameters<typeof createInBandBrowserCalls>[0]["metadataFor"]
    >(() => undefined);
    const calls = createInBandBrowserCalls({
      client: Promise.resolve({
        url: "http://brunch.local/agents/hash/instance",
      } as FlueClient),
      actorKey: "owner",
      fetch: brunchFetch,
      binding,
      metadataFor,
      prepareInput: () => {},
      admit: async () => ({ admitted: true }),
      acceptsRevision: () => true,
    });
    renderTestPanel({
      aiAssistant: {
        transport: {
          reconnectToStream: async () => null,
          sendMessages: streamingGetNet(),
        },
        automaticTools: [
          {
            toolName: "petrinaut_get_net",
            inputParser: { parse: (raw: unknown) => raw },
            outputParser: { parse: (raw: unknown) => raw },
            execute: ({ handResultMetadata }) => {
              handResultMetadata({ run: { format: "first" } });
              handResultMetadata({ run: { format: "last" } });
              return { read: true };
            },
          },
        ],
        inBandBrowserTools: { has: calls.has, run: calls.run },
      },
      initialMessage: "Read the net",
    });

    await waitFor(() => expect(metadataFor).toHaveBeenCalledOnce());
    expect(metadataFor).toHaveBeenCalledWith(
      "read-call",
      { read: true },
      { run: { format: "last" } },
    );
  });

  test("a stopped automatic tool's in-band call settles without the fields it handed", async () => {
    const release = Promise.withResolvers<void>();
    const started = vi.fn();
    const settled: unknown[] = [];
    const run = vi.fn<
      NonNullable<PetrinautAiAssistant["inBandBrowserTools"]>["run"]
    >(async ({ input }, execute) => {
      settled.push(await execute(input));
    });
    renderTestPanel({
      aiAssistant: {
        transport: {
          reconnectToStream: async () => null,
          sendMessages: streamingGetNet(),
        },
        automaticTools: [
          {
            toolName: "petrinaut_get_net",
            inputParser: { parse: (raw: unknown) => raw },
            outputParser: { parse: (raw: unknown) => raw },
            execute: async ({ handResultMetadata }) => {
              handResultMetadata({ run: { format: "test" } });
              started();
              await release.promise;
              return { read: true };
            },
          },
        ],
        inBandBrowserTools: {
          has: (toolName) => toolName === "petrinaut_get_net",
          run,
        },
      },
      initialMessage: "Read the net",
    });

    await waitFor(() => expect(started).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    await act(async () => release.resolve());

    await waitFor(() => expect(settled).toEqual([{ output: undefined }]));
  });

  /**
   * Brunch with a net open: the server issues an ask-first `applyAutoLayout`
   * as a held call, and Brunch's admission and approval tools decide it.
   * `claim` stands in for the server's answer to the page's claim, so a test
   * can hold it while the part is already drawn. `stalePending` keeps the
   * approval tools built from a snapshot in which the call still waits, so
   * they handle it on every render.
   */
  const renderHeldAutoLayout = ({
    claim = Promise.resolve(),
    stalePending = false,
  }: { claim?: Promise<void>; stalePending?: boolean } = {}) => {
    const binding = { conversationId: "conversation", documentId: "net" };
    const posts: { path: string; body: unknown }[] = [];
    let settle = (_post: { path: string; body: unknown }) => {};
    const settled = new Promise<{ path: string; body: unknown }>((resolve) => {
      settle = resolve;
    });
    let claimRequested = false;
    // The Brunch server: it issues the held call on the first claim.
    const brunchFetch = vi.fn<typeof fetch>(async (url, init) => {
      const path = new URL(url instanceof Request ? url.url : url.toString())
        .pathname;
      const body: unknown =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      if (init?.method === "POST") {
        if (!path.endsWith("/lease")) {
          posts.push({ path, body });
          settle({ path, body });
        }
        return new Response(null, { status: 200 });
      }
      claimRequested = true;
      await claim;
      return Response.json({
        capability: "capability",
        binding: canonicalContent(binding),
        toolName: "applyAutoLayout",
        input: { askUserFirst: true },
      });
    });
    const coordinator = createBrunchMutationApprovalCoordinator();
    let readDefinition = (): SDCPN | undefined => undefined;
    const calls = createInBandBrowserCalls({
      client: Promise.resolve({
        url: "http://brunch.local/agents/hash/instance",
      } as FlueClient),
      actorKey: "owner",
      fetch: brunchFetch,
      binding,
      metadataFor: () => undefined,
      prepareInput: () => {},
      admit: createBrunchMutationAdmission({
        approval: coordinator,
        readDefinition: () => readDefinition(),
        netIsAsModelBuiltIt: () => false,
        forgetModelChange: () => {},
      }),
      acceptsRevision: () => true,
    });
    // Only the first request streams the call, and the server holds the turn
    // open until the page settles it; the continuation is empty.
    let requests = 0;
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      ++requests > 1
        ? streamChunks([])
        : new ReadableStream<UIMessageChunk>({
            async start(controller) {
              controller.enqueue({ type: "start-step" });
              controller.enqueue({
                type: "tool-input-available",
                dynamic: true,
                toolCallId: "layout-1",
                toolName: "applyAutoLayout",
                input: { askUserFirst: true },
              });
              const { path, body } = await settled;
              controller.enqueue(
                path.endsWith("/fail")
                  ? {
                      type: "tool-output-error",
                      dynamic: true,
                      toolCallId: "layout-1",
                      errorText: "The browser could not run applyAutoLayout.",
                    }
                  : {
                      type: "tool-output-available",
                      dynamic: true,
                      toolCallId: "layout-1",
                      output: (body as { output?: unknown } | undefined)
                        ?.output,
                    },
              );
              controller.enqueue({ type: "finish-step" });
              controller.enqueue({ type: "finish", finishReason: "stop" });
              controller.close();
            },
          }),
    );
    // Brunch passes its approval tools, rebuilt from each pending snapshot.
    const approvalComponents =
      createBrunchMutationApprovalComponents(coordinator);
    const aiAssistantWith = (
      pending: ReadonlySet<string>,
    ): PetrinautAiAssistant => ({
      transport: { reconnectToStream: async () => null, sendMessages },
      inBandBrowserTools: { has: calls.has, run: calls.run },
      interactiveTools: createBrunchMutationApprovalInteractiveTools(
        approvalComponents,
        stalePending ? new Set(["layout-1"]) : pending,
      ),
    });
    const captureException = vi.fn();
    const { instance, rerenderPanel } = renderTestPanel({
      aiAssistant: aiAssistantWith(coordinator.getPendingSnapshot()),
      errorTracker: { captureException },
      initialMessage: "Tidy the layout",
      petriNetDefinition: nonEmptySDCPN,
    });
    readDefinition = () => instance.definition.get();
    const unsubscribe = coordinator.subscribe(() =>
      rerenderPanel(aiAssistantWith(coordinator.getPendingSnapshot())),
    );
    const layout = vi.spyOn(instance.commands, "applyAutoLayout");
    return {
      posts,
      layout,
      sendMessages,
      captureException,
      unsubscribe,
      claimRequested: () => claimRequested,
    };
  };

  const layoutResultPost = (output: unknown) => ({
    path: "/agents/hash/instance/browser-calls/layout-1",
    body: expect.objectContaining({
      toolName: "applyAutoLayout",
      output,
    }) as unknown,
  });

  test("asks before an ask-first auto layout issued in band, and Allow applies it", async () => {
    const { posts, layout, captureException, unsubscribe } =
      renderHeldAutoLayout();

    expect(await screen.findByRole("button", { name: "Deny" })).not.toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(layout).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(posts).toEqual([
        layoutResultPost(expect.objectContaining({ applied: true }) as unknown),
      ]),
    );
    expect(captureException).not.toHaveBeenCalled();
    unsubscribe();
  });

  test("tells the agent nothing changed when the person denies an ask-first auto layout issued in band", async () => {
    const { posts, layout, captureException, unsubscribe } =
      renderHeldAutoLayout();

    expect(
      await screen.findByRole("region", { name: "Approve auto layout" }),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Always allow" })).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Deny" }));
    await waitFor(() =>
      expect(posts).toEqual([
        layoutResultPost({
          applied: false,
          reason: "The user declined the auto layout; nothing changed.",
        }),
      ]),
    );
    expect(layout).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
    unsubscribe();
  });

  test("asks only once the server issues an ask-first auto layout drawn before it", async () => {
    let answerClaim = () => {};
    const claim = new Promise<void>((resolve) => {
      answerClaim = resolve;
    });
    const { posts, layout, captureException, unsubscribe, claimRequested } =
      renderHeldAutoLayout({ claim });

    // The part is drawn and its call claimed, but the server hasn't issued it.
    await waitFor(() => expect(claimRequested()).toBe(true));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Deny" })).toBeNull();
    expect(posts).toEqual([]);

    answerClaim();
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(layout).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(posts).toEqual([
        layoutResultPost(expect.objectContaining({ applied: true }) as unknown),
      ]),
    );
    expect(captureException).not.toHaveBeenCalled();
    unsubscribe();
  });

  test("runs an admitted held auto layout even while an approval tool still handles its call", async () => {
    // A render from before the approval settled: Brunch's layout tool still
    // claims the call, but the held call, not the tool, now runs it.
    const { posts, layout, captureException, unsubscribe } =
      renderHeldAutoLayout({ stalePending: true });

    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(layout).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(posts).toEqual([
        layoutResultPost(expect.objectContaining({ applied: true }) as unknown),
      ]),
    );
    expect(captureException).not.toHaveBeenCalled();
    unsubscribe();
  });

  test("keeps the built-in auto layout prompt where the host holds no calls", async () => {
    let requests = 0;
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks(
        ++requests > 1
          ? [{ type: "finish", finishReason: "stop" }]
          : [
              { type: "start-step" },
              {
                type: "tool-input-available",
                toolCallId: "layout-1",
                toolName: "applyAutoLayout",
                input: { askUserFirst: true },
              },
              { type: "finish-step" },
              { type: "finish", finishReason: "tool-calls" },
            ],
      ),
    );
    const { instance } = renderTestPanel({
      aiAssistant: {
        transport: { reconnectToStream: async () => null, sendMessages },
      },
      initialMessage: "Tidy the layout",
      petriNetDefinition: nonEmptySDCPN,
    });
    const layout = vi.spyOn(instance.commands, "applyAutoLayout");

    expect(
      await screen.findByText(/The assistant suggests running auto-layout/),
    ).not.toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(layout).toHaveBeenCalledOnce());
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(2));
  });

  test("keeps hosts seeing a busy conversation between a tool-calls step and its follow-up", async () => {
    const observedStatuses: PetrinautAiComposerControlContext["status"][] = [];
    let requestCount = 0;
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(() => {
        requestCount += 1;
        return Promise.resolve(
          streamChunks(
            requestCount === 1
              ? [
                  ...textChunks("preamble", "Checking the net"),
                  {
                    type: "tool-input-available",
                    toolCallId: "net-read-1",
                    toolName: "getLatestNetDefinition",
                    input: {},
                  },
                  { type: "finish-step" },
                  { type: "finish", finishReason: "tool-calls" },
                ]
              : [
                  ...textChunks("reply", "The net has one place"),
                  { type: "finish-step" },
                  { type: "finish", finishReason: "stop" },
                ],
          ),
        );
      }),
    };

    renderTestPanel({
      aiAssistant: {
        renderComposerControl: (context) => {
          observedStatuses.push(context.status);
          return null;
        },
        transport,
      },
      initialMessage: "Read the net",
      petriNetDefinition: nonEmptySDCPN,
    });
    await screen.findByText("The net has one place");

    // The SDK reports `ready` between the tool-calls step and the follow-up it
    // sends automatically; a host must not read that gap as the turn's end.
    const firstBusy = observedStatuses.findIndex(
      (status) => status === "submitted" || status === "streaming",
    );
    const lastBusy = observedStatuses.findLastIndex(
      (status) => status === "submitted" || status === "streaming",
    );
    expect(firstBusy).toBeGreaterThanOrEqual(0);
    expect(
      observedStatuses
        .slice(firstBusy, lastBusy + 1)
        .filter((status) => status === "ready"),
    ).toEqual([]);
    expect(observedStatuses.at(-1)).toBe("ready");
  });

  // FE-1988. The transport cannot loop forever in a test: from request
  // `requestLimit` on it answers with text, which ends any repetition.
  const runBrowserToolThenFollowUp = async (
    followUpChunks: UIMessageChunk[] | ((request: number) => UIMessageChunk[]),
    {
      answerTool,
      interactiveTools,
      toolStep = [
        { type: "start-step" },
        {
          type: "tool-input-available",
          toolCallId: "net-read-1",
          toolName: getLatestNetDefinitionToolName,
          input: {},
        },
        { type: "finish-step" },
        { type: "finish", finishReason: "tool-calls" },
      ],
    }: {
      /** Answers an interactive call in `toolStep` the way a user would. */
      answerTool?: () => Promise<void>;
      interactiveTools?: PetrinautAiAssistant["interactiveTools"];
      toolStep?: UIMessageChunk[];
    } = {},
  ) => {
    const requestLimit = 6;
    const requests: PetrinautAiMessage[][] = [];
    const observedStatuses: PetrinautAiComposerControlContext["status"][] = [];
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      ({ messages }) => {
        requests.push(structuredClone(messages));
        if (requests.length === 1) {
          return Promise.resolve(streamChunks(toolStep));
        }
        if (requests.length >= requestLimit) {
          return Promise.resolve(
            streamChunks([
              ...textChunks("request-limit", "Test request limit reached"),
              { type: "finish-step" },
              { type: "finish", finishReason: "stop" },
            ]),
          );
        }
        return Promise.resolve(
          streamChunks(
            typeof followUpChunks === "function"
              ? followUpChunks(requests.length)
              : followUpChunks,
          ),
        );
      },
    );

    renderTestPanel({
      aiAssistant: {
        ...(interactiveTools ? { interactiveTools } : {}),
        renderComposerControl: (context) => {
          observedStatuses.push(context.status);
          return null;
        },
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
      initialMessage: "Read the net",
      petriNetDefinition: nonEmptySDCPN,
    });

    await answerTool?.();
    await waitFor(() =>
      expect(sendMessages.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Stop AI response" }),
      ).toBeNull(),
    );
    // Let any continuation scheduled at settlement issue its request.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    return {
      requests: requests.length,
      requestsCarryingDiagnostics: requests.filter((messages) =>
        messages.some((message) =>
          message.parts.some(
            (part) =>
              part.type === "text" &&
              part.text.startsWith("Petrinaut diagnostics context only"),
          ),
        ),
      ).length,
      stopOffered:
        screen.queryByRole("button", { name: "Stop AI response" }) !== null,
      limitReplies: screen.queryAllByText("Test request limit reached").length,
      noReplyNotices: screen.queryAllByText("No reply received").length,
      finalStatus: observedStatuses.at(-1),
    };
  };

  const endedWithoutReply = {
    requests: 2,
    requestsCarryingDiagnostics: 1,
    stopOffered: false,
    limitReplies: 0,
    noReplyNotices: 1,
    finalStatus: "ready",
  };

  test("ends the turn when the follow-up to a completed browser tool is empty", async () => {
    // What Flue's UI stream writes for a submission that settles `completed`
    // without starting a message: a finish and nothing else.
    expect(
      await runBrowserToolThenFollowUp([
        { type: "finish", finishReason: "stop" },
      ]),
    ).toEqual(endedWithoutReply);
  });

  test("ends the turn when the follow-up to a completed browser tool is an empty step", async () => {
    expect(
      await runBrowserToolThenFollowUp([
        { type: "start-step" },
        { type: "finish-step" },
        { type: "finish", finishReason: "stop" },
      ]),
    ).toEqual(endedWithoutReply);
  });

  test("ends the turn when the follow-up to a completed browser tool is an empty step published by metadata", async () => {
    // The SDK holds an empty step back until a later chunk writes the message;
    // a metadata chunk publishes it, leaving only a step marker after the tool.
    expect(
      await runBrowserToolThenFollowUp([
        { type: "start-step" },
        { type: "message-metadata", messageMetadata: {} },
        { type: "finish-step" },
        { type: "finish", finishReason: "stop" },
      ]),
    ).toEqual(endedWithoutReply);
  });

  test("recognizes a reply before an empty step published by metadata after the follow-up to a completed browser tool", async () => {
    expect(
      await runBrowserToolThenFollowUp([
        ...textChunks("answer", "The net has one place"),
        { type: "finish-step" },
        { type: "start-step" },
        { type: "message-metadata", messageMetadata: {} },
        { type: "finish-step" },
        { type: "finish", finishReason: "stop" },
      ]),
    ).toEqual({ ...endedWithoutReply, noReplyNotices: 0 });
  });

  test("ends the turn when the follow-up to a completed browser tool answers", async () => {
    expect(
      await runBrowserToolThenFollowUp([
        ...textChunks("answer", "The net has one place"),
        { type: "finish-step" },
        { type: "finish", finishReason: "stop" },
      ]),
    ).toEqual({ ...endedWithoutReply, noReplyNotices: 0 });
  });

  test("recognizes a reply without step markers after the follow-up to a completed browser tool", async () => {
    expect(
      await runBrowserToolThenFollowUp([
        { type: "text-start", id: "answer" },
        { type: "text-delta", id: "answer", delta: "The net has one place" },
        { type: "text-end", id: "answer" },
        { type: "finish", finishReason: "stop" },
      ]),
    ).toEqual({ ...endedWithoutReply, noReplyNotices: 0 });
    expect(screen.getByText("The net has one place")).not.toBeNull();
  });

  test.each([
    ["empty text", "text", ""],
    ["blank text", "text", " \n "],
    ["empty reasoning", "reasoning", ""],
    ["blank reasoning", "reasoning", " \n "],
  ] as const)(
    "ends the turn when the follow-up to a completed browser tool streams only %s",
    async (_label, kind, text) => {
      expect(
        await runBrowserToolThenFollowUp([
          { type: "start-step" },
          { type: `${kind}-start`, id: "empty" },
          ...(text === ""
            ? []
            : [{ type: `${kind}-delta`, id: "empty", delta: text } as const]),
          { type: `${kind}-end`, id: "empty" },
          { type: "finish-step" },
          { type: "finish", finishReason: "stop" },
        ]),
      ).toEqual(endedWithoutReply);
    },
  );

  test("recognizes meaningful reasoning after the follow-up to a completed browser tool as a reply", async () => {
    expect(
      await runBrowserToolThenFollowUp([
        { type: "start-step" },
        { type: "reasoning-start", id: "thought" },
        { type: "reasoning-delta", id: "thought", delta: "Nothing to add" },
        { type: "reasoning-end", id: "thought" },
        { type: "finish-step" },
        { type: "finish", finishReason: "stop" },
      ]),
    ).toEqual({ ...endedWithoutReply, noReplyNotices: 0 });
  });

  test("recognizes a data part after the follow-up to a completed browser tool as a reply", async () => {
    expect(
      await runBrowserToolThenFollowUp([
        { type: "start-step" },
        { type: "text-start", id: "empty" },
        { type: "text-end", id: "empty" },
        { type: "data-brief", data: { summary: "One place" } },
        { type: "finish-step" },
        { type: "finish", finishReason: "stop" },
      ]),
    ).toEqual({ ...endedWithoutReply, noReplyNotices: 0 });
  });

  /** A tool the server runs in band, and its result. */
  const serverToolChunks = (
    result:
      | { type: "tool-output-available"; output: unknown }
      | { type: "tool-output-error"; errorText: string } = {
      type: "tool-output-available",
      output: { places: 1 },
    },
  ): UIMessageChunk[] => [
    {
      type: "tool-input-available",
      dynamic: true,
      providerExecuted: true,
      toolCallId: "outline-1",
      toolName: "readNetOutline",
      input: {},
    },
    {
      ...result,
      dynamic: true,
      providerExecuted: true,
      toolCallId: "outline-1",
    },
  ];

  /**
   * One response in which the server runs a tool and then follows it up
   * itself. `toolStep` replaces the step that runs the tool.
   */
  const runServerToolThenFollowUp = async (
    followUpChunks: UIMessageChunk[],
    {
      toolStep = [{ type: "start-step" }, ...serverToolChunks()],
    }: { toolStep?: UIMessageChunk[] } = {},
  ) => {
    const observedStatuses: PetrinautAiComposerControlContext["status"][] = [];
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.resolve(
        streamChunks([
          { type: "start", messageId: "server-tool-response" },
          ...toolStep,
          { type: "finish-step" },
          ...followUpChunks,
          { type: "finish", finishReason: "stop" },
        ]),
      ),
    );

    renderTestPanel({
      aiAssistant: {
        renderComposerControl: (context) => {
          observedStatuses.push(context.status);
          return null;
        },
        transport: {
          reconnectToStream: () => Promise.resolve(null),
          sendMessages,
        },
      },
      initialMessage: "Outline the net",
      petriNetDefinition: nonEmptySDCPN,
    });

    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Stop AI response" }),
      ).toBeNull(),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    return {
      requests: sendMessages.mock.calls.length,
      stopOffered:
        screen.queryByRole("button", { name: "Stop AI response" }) !== null,
      noReplyNotices: screen.queryAllByText("No reply received").length,
      finalStatus: observedStatuses.at(-1),
    };
  };

  const serverEndedWithoutReply = {
    requests: 1,
    stopOffered: false,
    noReplyNotices: 1,
    finalStatus: "ready",
  };

  test.each([
    ["nothing", []],
    [
      "empty text",
      [
        { type: "start-step" },
        { type: "text-start", id: "empty" },
        { type: "text-end", id: "empty" },
        { type: "finish-step" },
      ],
    ],
    [
      "blank text",
      [
        { type: "start-step" },
        { type: "text-start", id: "blank" },
        { type: "text-delta", id: "blank", delta: " \n " },
        { type: "text-end", id: "blank" },
        { type: "finish-step" },
      ],
    ],
    [
      "empty reasoning",
      [
        { type: "start-step" },
        { type: "reasoning-start", id: "empty" },
        { type: "reasoning-end", id: "empty" },
        { type: "finish-step" },
      ],
    ],
    [
      "blank reasoning",
      [
        { type: "start-step" },
        { type: "reasoning-start", id: "blank" },
        { type: "reasoning-delta", id: "blank", delta: " \n " },
        { type: "reasoning-end", id: "blank" },
        { type: "finish-step" },
      ],
    ],
  ] satisfies [string, UIMessageChunk[]][])(
    "ends the turn when the server's follow-up to its own tool result has %s",
    async (_label, followUp) => {
      expect(await runServerToolThenFollowUp(followUp)).toEqual(
        serverEndedWithoutReply,
      );
    },
  );

  test.each([
    ["text", textChunks("answer", "The net has one place")],
    [
      "meaningful reasoning",
      [
        { type: "start-step" },
        { type: "reasoning-start", id: "thought" },
        { type: "reasoning-delta", id: "thought", delta: "Nothing to add" },
        { type: "reasoning-end", id: "thought" },
      ],
    ],
    [
      "a data part",
      [
        { type: "start-step" },
        { type: "text-start", id: "empty" },
        { type: "text-end", id: "empty" },
        { type: "data-brief", data: { summary: "One place" } },
      ],
    ],
  ] satisfies [string, UIMessageChunk[]][])(
    "recognizes %s after the server's follow-up to its own tool result as a reply",
    async (_label, followUp) => {
      expect(
        await runServerToolThenFollowUp([...followUp, { type: "finish-step" }]),
      ).toEqual({ ...serverEndedWithoutReply, noReplyNotices: 0 });
    },
  );

  test.each([
    ["a recorded result", undefined],
    [
      "an error",
      { type: "tool-output-error", errorText: "The batch was refused." },
    ],
  ] as const)(
    "does not show a missing-reply notice when reply text precedes a server tool that ends in %s",
    async (_label, result) => {
      expect(
        await runServerToolThenFollowUp([], {
          toolStep: [
            ...textChunks("reply", "Recorded the reservoir."),
            ...serverToolChunks(result),
          ],
        }),
      ).toEqual({ ...serverEndedWithoutReply, noReplyNotices: 0 });
      expect(screen.getByText("Recorded the reservoir.")).not.toBeNull();
    },
  );

  // The server ends a turn on a repaired commit by the reply written beside
  // the refused one, since its history keeps one assistant message per turn.
  test("does not show a missing-reply notice when a repaired server tool ends a response that replied before the refused one", async () => {
    expect(
      await runServerToolThenFollowUp(
        [
          { type: "start-step" },
          {
            type: "tool-input-available",
            dynamic: true,
            providerExecuted: true,
            toolCallId: "outline-2",
            toolName: "readNetOutline",
            input: {},
          },
          {
            type: "tool-output-available",
            dynamic: true,
            providerExecuted: true,
            toolCallId: "outline-2",
            output: { places: 1 },
          },
        ],
        {
          toolStep: [
            ...textChunks("reply", "Recorded the reservoir."),
            ...serverToolChunks({
              type: "tool-output-error",
              errorText: "The batch was refused.",
            }),
          ],
        },
      ),
    ).toEqual({ ...serverEndedWithoutReply, noReplyNotices: 0 });
    expect(screen.getByText("Recorded the reservoir.")).not.toBeNull();
  });

  test("shows a missing-reply notice when the only reply text precedes a browser tool whose follow-up is empty", async () => {
    expect(
      await runBrowserToolThenFollowUp(
        [{ type: "finish", finishReason: "stop" }],
        {
          toolStep: [
            ...textChunks("preamble", "Checking the net"),
            {
              type: "tool-input-available",
              toolCallId: "net-read-1",
              toolName: getLatestNetDefinitionToolName,
              input: {},
            },
            { type: "finish-step" },
            { type: "finish", finishReason: "tool-calls" },
          ],
        },
      ),
    ).toEqual(endedWithoutReply);
    expect(screen.getByText("Checking the net")).not.toBeNull();
  });

  test("shows a missing-reply notice when the only reply text precedes a server tool the server followed up with nothing", async () => {
    expect(
      await runServerToolThenFollowUp(
        [
          { type: "start-step" },
          { type: "message-metadata", messageMetadata: {} },
          { type: "finish-step" },
        ],
        {
          toolStep: [
            ...textChunks("preamble", "Outlining the net"),
            ...serverToolChunks(),
          ],
        },
      ),
    ).toEqual(serverEndedWithoutReply);
    expect(screen.getByText("Outlining the net")).not.toBeNull();
  });

  test("shows a missing-reply notice when the only reply text precedes an answered question and the follow-up ends on a server tool", async () => {
    expect(
      await runBrowserToolThenFollowUp(
        [
          { type: "start-step" },
          ...serverToolChunks(),
          { type: "finish-step" },
          { type: "finish", finishReason: "stop" },
        ],
        {
          toolStep: [
            ...textChunks("preamble", "I can tidy the layout"),
            {
              type: "tool-input-available",
              toolCallId: "layout-1",
              toolName: "applyAutoLayout",
              input: { askUserFirst: true },
            },
            { type: "finish-step" },
            { type: "finish", finishReason: "tool-calls" },
          ],
          answerTool: async () => {
            fireEvent.click(
              await screen.findByRole("button", { name: "Deny" }),
            );
          },
        },
      ),
    ).toEqual(endedWithoutReply);
    expect(screen.getByText("I can tidy the layout")).not.toBeNull();
  });

  /**
   * A turn whose later assistant message is a pending browser tool. The panel
   * runs that tool and the scripted follow-up ends the turn on a server tool.
   */
  const runLaterServerTool = async (replyText: string | undefined) => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.resolve(
        streamChunks([
          { type: "start-step" },
          ...serverToolChunks(),
          { type: "finish-step" },
          { type: "finish", finishReason: "stop" },
        ]),
      ),
    );
    const transport = {
      reconnectToStream: async () => null,
      sendMessages,
    };
    const host = {
      automaticTools: [],
      conversationId: "conversation-with-earlier-reply",
      messages: [],
      transport,
    } satisfies PetrinautAiAssistant;
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: host,
      petriNetDefinition: nonEmptySDCPN,
    });
    const pendingTool: PetrinautAiMessage = {
      id: "later-tool",
      role: "assistant",
      parts: [
        {
          type: "tool-getLatestNetDefinition",
          state: "input-available",
          toolCallId: "pending-net-read",
          input: {},
        },
      ],
    };
    rerenderPanel({
      ...host,
      messages: [
        {
          id: "user-1",
          role: "user",
          parts: [{ type: "text", text: "The reservoir is slow." }],
        },
        ...(replyText === undefined
          ? []
          : [
              {
                id: "earlier-reply",
                role: "assistant" as const,
                parts: [{ type: "text" as const, text: replyText }],
              },
            ]),
        pendingTool,
      ],
    });
    await waitFor(() => expect(sendMessages).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Stop AI response" }),
      ).toBeNull(),
    );
    return {
      noReplyNotices: screen.queryAllByText("No reply received").length,
      requests: sendMessages.mock.calls.length,
    };
  };

  test("shows a missing-reply notice when reply text came only before an earlier tool result", async () => {
    expect(await runLaterServerTool("Recorded the reservoir.")).toEqual({
      noReplyNotices: 1,
      requests: 1,
    });
    expect(screen.getByText("Recorded the reservoir.")).not.toBeNull();
  });

  test("shows a missing-reply notice when a later message ends on a server tool and the turn has no reply text", async () => {
    expect(await runLaterServerTool(undefined)).toEqual({
      noReplyNotices: 1,
      requests: 1,
    });
  });

  // A Flue reply whose live tool events arrive before its message starts
  // streams under a provisional ID, and history then names it canonically.
  test.each([
    ["its canonical ID", "server-tool-response"],
    ["a provisional ID", "live:submission-1:turn-1"],
  ])(
    "keeps a missing-reply notice streamed under %s with its turn across followed history, and drops it under another tab's turn",
    async (_label, streamedMessageId) => {
      const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
        Promise.resolve(
          streamChunks([
            { type: "start", messageId: streamedMessageId },
            { type: "start-step" },
            {
              type: "tool-input-available",
              dynamic: true,
              providerExecuted: true,
              toolCallId: "outline-1",
              toolName: "readNetOutline",
              input: {},
            },
            {
              type: "tool-output-available",
              dynamic: true,
              providerExecuted: true,
              toolCallId: "outline-1",
              output: { places: 1 },
            },
            { type: "finish-step" },
            { type: "finish", finishReason: "stop" },
          ]),
        ),
      );
      const host = {
        conversationId: "conversation-1",
        followMessages: { canReplace: () => true },
        transport: { reconnectToStream: async () => null, sendMessages },
      } satisfies PetrinautAiAssistant;
      const { rerenderPanel } = renderTestPanel({
        aiAssistant: { ...host, messages: [] },
        initialMessage: "Outline the net",
        petriNetDefinition: nonEmptySDCPN,
      });
      await screen.findByText("No reply received");

      // Canonical history renames the user's message and any provisional
      // reply, but preserves the tool call's identity.
      const sameTurn: PetrinautAiMessage[] = [
        {
          id: "canonical-user-1",
          role: "user",
          parts: [{ type: "text", text: "Outline the net" }],
        },
        {
          id: "server-tool-response",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "readNetOutline",
              toolCallId: "outline-1",
              state: "output-available",
              input: {},
              output: { places: 1 },
              providerExecuted: true,
            },
          ],
        },
      ];
      const localUserMessage = screen.getByText("Outline the net", {
        selector: '[data-role="user"] *',
      });
      rerenderPanel({ ...host, messages: sameTurn });
      // History names the user's message differently, so it remounts.
      await waitFor(() => expect(localUserMessage.isConnected).toBe(false));
      expect(screen.getAllByText("No reply received")).toHaveLength(1);

      const laterUser: PetrinautAiMessage = {
        id: "canonical-user-2",
        role: "user",
        parts: [{ type: "text", text: "From another tab" }],
      };
      rerenderPanel({ ...host, messages: [...sameTurn, laterUser] });
      await screen.findByText("From another tab");
      expect(screen.queryByText("No reply received")).toBeNull();

      rerenderPanel({
        ...host,
        messages: [
          ...sameTurn,
          laterUser,
          {
            id: "canonical-assistant-2",
            role: "assistant",
            parts: [{ type: "text", text: "Another tab's reply" }],
          },
        ],
      });
      await screen.findByText("Another tab's reply");
      expect(screen.queryByText("No reply received")).toBeNull();
      expect(sendMessages).toHaveBeenCalledTimes(1);
    },
  );

  test("does not revive a missing-reply notice under another tab's turn after an unadmitted message", async () => {
    const sendMessages = vi
      .fn<PetrinautAiTransport["sendMessages"]>()
      // The host refuses the first message, so it never reaches history.
      .mockRejectedValueOnce(new Error("The agent refused the message."))
      .mockResolvedValueOnce(
        streamChunks([
          { type: "start", messageId: "server-tool-response" },
          { type: "start-step" },
          {
            type: "tool-input-available",
            dynamic: true,
            providerExecuted: true,
            toolCallId: "outline-1",
            toolName: "readNetOutline",
            input: {},
          },
          {
            type: "tool-output-available",
            dynamic: true,
            providerExecuted: true,
            toolCallId: "outline-1",
            output: { places: 1 },
          },
          { type: "finish-step" },
          { type: "finish", finishReason: "stop" },
        ]),
      );
    const host = {
      conversationId: "conversation-1",
      followMessages: { canReplace: () => true },
      transport: { reconnectToStream: async () => null, sendMessages },
    } satisfies PetrinautAiAssistant;
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: { ...host, messages: [] },
      petriNetDefinition: nonEmptySDCPN,
    });
    const composer = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(composer, { target: { value: "Lost message" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(composer.value).toBe("Lost message"));
    fireEvent.change(composer, { target: { value: "Outline the net" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByText("No reply received");

    // Canonical history carries only the admitted turn.
    const admittedTurn: PetrinautAiMessage[] = [
      {
        id: "canonical-user-1",
        role: "user",
        parts: [{ type: "text", text: "Outline the net" }],
      },
      {
        id: "server-tool-response",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "readNetOutline",
            toolCallId: "outline-1",
            state: "output-available",
            input: {},
            output: { places: 1 },
            providerExecuted: true,
          },
        ],
      },
    ];
    rerenderPanel({ ...host, messages: admittedTurn });
    await waitFor(() => expect(screen.queryByText("Lost message")).toBeNull());
    expect(screen.getAllByText("No reply received")).toHaveLength(1);

    rerenderPanel({
      ...host,
      messages: [
        ...admittedTurn,
        {
          id: "canonical-user-2",
          role: "user",
          parts: [{ type: "text", text: "From another tab" }],
        },
        {
          id: "canonical-assistant-2",
          role: "assistant",
          parts: [{ type: "text", text: "Another tab's reply" }],
        },
      ],
    });
    await screen.findByText("Another tab's reply");
    expect(screen.queryByText("No reply received")).toBeNull();
    expect(sendMessages).toHaveBeenCalledTimes(2);
  });

  test("drops a missing-reply notice when the chat is cleared or the conversation changes", async () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() =>
      Promise.resolve(
        streamChunks([
          { type: "start-step" },
          {
            type: "tool-input-available",
            dynamic: true,
            providerExecuted: true,
            toolCallId: "outline-1",
            toolName: "readNetOutline",
            input: {},
          },
          {
            type: "tool-output-available",
            dynamic: true,
            providerExecuted: true,
            toolCallId: "outline-1",
            output: { places: 1 },
          },
          { type: "finish-step" },
          { type: "finish", finishReason: "stop" },
        ]),
      ),
    );
    const transport = { reconnectToStream: async () => null, sendMessages };
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: { conversationId: "conversation-1", transport },
      petriNetDefinition: nonEmptySDCPN,
    });
    const sendText = (text: string) => {
      fireEvent.change(
        screen.getByRole("textbox", { name: "Message AI assistant" }),
        { target: { value: text } },
      );
      fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    };
    sendText("Outline the net");
    await screen.findByText("No reply received");

    // Another conversation's history at the same number of turns.
    rerenderPanel({
      conversationId: "conversation-2",
      messages: [
        {
          id: "other-user-1",
          role: "user",
          parts: [{ type: "text", text: "Earlier question" }],
        },
        {
          id: "other-assistant-1",
          role: "assistant",
          parts: [{ type: "text", text: "Earlier answer" }],
        },
      ],
      transport,
    });
    await screen.findByText("Earlier answer");
    expect(screen.queryByText("No reply received")).toBeNull();
    expect(sendMessages).toHaveBeenCalledTimes(1);

    sendText("Outline it again");
    await screen.findByText("No reply received");
    fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
    await waitFor(() =>
      expect(screen.queryByText("No reply received")).toBeNull(),
    );
  });

  test("keeps a local Stop with its turn across followed history, and leaves another tab's pending turn live", async () => {
    const releaseTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: { parse: (raw: unknown) => raw as { question: string } },
      outputParser: { parse: (raw: unknown) => raw as { approved: boolean } },
      component: ({ input, submit }) => (
        <button type="button" onClick={() => submit({ approved: true })}>
          {input.question}
        </button>
      ),
    });
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      ({ abortSignal }) =>
        Promise.resolve(
          new ReadableStream<UIMessageChunk>({
            start(controller) {
              controller.enqueue({ type: "start", messageId: "stopped-1" });
              controller.enqueue({ type: "start-step" });
              controller.enqueue({ type: "text-start", id: "partial" });
              controller.enqueue({
                type: "text-delta",
                id: "partial",
                delta: "Partial answer",
              });
              abortSignal?.addEventListener("abort", () =>
                controller.error(new DOMException("Aborted", "AbortError")),
              );
            },
          }),
        ),
    );
    const host = {
      conversationId: "conversation-1",
      followMessages: { canReplace: () => true },
      interactiveTools: [releaseTool],
      requestStop: async () => "stop-requested" as const,
      transport: { reconnectToStream: async () => null, sendMessages },
    } satisfies PetrinautAiAssistant;
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: { ...host, messages: [] },
      initialMessage: "Start the work",
      petriNetDefinition: nonEmptySDCPN,
    });
    await screen.findByText("Partial answer");
    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    await screen.findByText("Response stopped");

    // Flue records the stopped turn durably on its own reply.
    const sameTurn: PetrinautAiMessage[] = [
      {
        id: "canonical-user-1",
        role: "user",
        parts: [{ type: "text", text: "Start the work" }],
      },
      {
        id: "stopped-1",
        role: "assistant",
        parts: [{ type: "text", text: "Partial answer", state: "done" }],
        metadata: { stopped: true },
      },
    ];
    const localUserMessage = screen.getByText("Start the work", {
      selector: '[data-role="user"] *',
    });
    rerenderPanel({ ...host, messages: sameTurn });
    // History names the user's message differently, so it remounts.
    await waitFor(() => expect(localUserMessage.isConnected).toBe(false));
    expect(screen.getAllByText("Response stopped")).toHaveLength(1);

    rerenderPanel({
      ...host,
      messages: [
        ...sameTurn,
        {
          id: "canonical-user-2",
          role: "user",
          parts: [{ type: "text", text: "From another tab" }],
        },
        {
          id: "canonical-assistant-2",
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "confirmRelease",
              toolCallId: "release-1",
              state: "input-available",
              input: { question: "Ship this change?" },
            },
          ],
        },
      ],
    });
    await screen.findByText("Ship this change?");
    // The historical reply keeps its durable Stop; the later one is pending.
    expect(screen.getAllByText("Response stopped")).toHaveLength(1);
    expect(
      screen.getByText("Response stopped").closest('[data-role="assistant"]')
        ?.textContent,
    ).toContain("Partial answer");
    expect(screen.getByText("Waiting for your decision")).not.toBeNull();
    expect(sendMessages).toHaveBeenCalledTimes(1);
  });

  test("does not call a durably stopped client follow-up an empty reply", async () => {
    expect(
      await runBrowserToolThenFollowUp([
        { type: "message-metadata", messageMetadata: { stopped: true } },
        { type: "abort", reason: "The chat turn aborted." },
      ]),
    ).toEqual({ ...endedWithoutReply, noReplyNotices: 0 });
    expect(screen.getByText("Response stopped")).not.toBeNull();
  });

  test("ends the turn when the follow-up to a completed browser tool fails", async () => {
    expect(
      await runBrowserToolThenFollowUp([
        { type: "error", errorText: "Provider failed" },
      ]),
    ).toEqual({
      ...endedWithoutReply,
      noReplyNotices: 0,
      finalStatus: "error",
    });
  });

  test("continues when the follow-up to a completed browser tool calls another tool", async () => {
    expect(
      await runBrowserToolThenFollowUp((request) =>
        request === 2
          ? [
              { type: "start-step" },
              {
                type: "tool-input-available",
                toolCallId: "net-read-2",
                toolName: getLatestNetDefinitionToolName,
                input: {},
              },
              { type: "finish-step" },
              { type: "finish", finishReason: "tool-calls" },
            ]
          : [{ type: "finish", finishReason: "stop" }],
      ),
    ).toEqual({
      ...endedWithoutReply,
      requests: 3,
      requestsCarryingDiagnostics: 2,
    });
  });

  test("ends the turn when the follow-up to a completed host widget is empty", async () => {
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: { parse: (raw: unknown) => raw as { question: string } },
      outputParser: { parse: (raw: unknown) => raw as { approved: boolean } },
      component: ({ input, submit }) => (
        <button type="button" onClick={() => submit({ approved: true })}>
          {input.question}
        </button>
      ),
    });

    expect(
      await runBrowserToolThenFollowUp(
        [{ type: "finish", finishReason: "stop" }],
        {
          interactiveTools: [hostTool],
          toolStep: [
            { type: "start-step" },
            {
              type: "tool-input-available",
              dynamic: true,
              toolCallId: "release-1",
              toolName: "confirmRelease",
              input: { question: "Ship this change?" },
            },
            { type: "finish-step" },
            { type: "finish", finishReason: "tool-calls" },
          ],
          answerTool: async () => {
            fireEvent.click(
              await screen.findByRole("button", { name: "Ship this change?" }),
            );
          },
        },
      ),
      // Diagnostics accompany only static tool results.
    ).toEqual({ ...endedWithoutReply, requestsCarryingDiagnostics: 0 });
  });

  test("ends the turn when the follow-up to a completed layout consent is empty", async () => {
    expect(
      await runBrowserToolThenFollowUp(
        [{ type: "finish", finishReason: "stop" }],
        {
          toolStep: [
            { type: "start-step" },
            {
              type: "tool-input-available",
              toolCallId: "layout-1",
              toolName: "applyAutoLayout",
              input: { askUserFirst: true },
            },
            { type: "finish-step" },
            { type: "finish", finishReason: "tool-calls" },
          ],
          answerTool: async () => {
            fireEvent.click(
              await screen.findByRole("button", {
                name: "Deny",
              }),
            );
          },
        },
      ),
    ).toEqual(endedWithoutReply);
  });

  test("clears the missing-reply notice when the user sends again after the follow-up to a completed browser tool", async () => {
    expect(
      await runBrowserToolThenFollowUp((request) =>
        request === 2
          ? [{ type: "finish", finishReason: "stop" }]
          : [
              ...textChunks("answer", "The net has one place"),
              { type: "finish-step" },
              { type: "finish", finishReason: "stop" },
            ],
      ),
    ).toEqual(endedWithoutReply);

    fireEvent.change(
      screen.getByRole("textbox", { name: "Message AI assistant" }),
      { target: { value: "Try again" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await screen.findByText("The net has one place");
    expect(screen.queryByText("No reply received")).toBeNull();
  });

  test("continues a new user turn whose layout tool reuses an earlier call ID", async () => {
    const layoutStep: UIMessageChunk[] = [
      { type: "start-step" },
      {
        type: "tool-input-available",
        toolCallId: "layout-1",
        toolName: "applyAutoLayout",
        input: { askUserFirst: true },
      },
      { type: "finish-step" },
      { type: "finish", finishReason: "tool-calls" },
    ];
    const declineLayout = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Deny" }));
    };
    expect(
      await runBrowserToolThenFollowUp(
        (request) =>
          request === 2
            ? [{ type: "finish", finishReason: "stop" }]
            : request === 3
              ? layoutStep
              : [
                  ...textChunks("later-answer", "Kept your current layout"),
                  { type: "finish-step" },
                  { type: "finish", finishReason: "stop" },
                ],
        { toolStep: layoutStep, answerTool: declineLayout },
      ),
    ).toEqual(endedWithoutReply);

    fireEvent.change(
      screen.getByRole("textbox", { name: "Message AI assistant" }),
      { target: { value: "Consider the layout again" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await declineLayout();

    await screen.findByText("Kept your current layout");
    expect(screen.queryByText("No reply received")).toBeNull();
  });

  test("replaces conversation-owned busy state when the identity changes", async () => {
    let requestCount = 0;
    const statuses: string[] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(() => {
        requestCount += 1;
        if (requestCount > 1) {
          return new Promise<ReadableStream<UIMessageChunk>>(() => {});
        }
        return Promise.resolve(
          streamChunks([
            ...textChunks("preamble", "Checking the net"),
            {
              type: "tool-input-available",
              toolCallId: "net-read-1",
              toolName: "getLatestNetDefinition",
              input: {},
            },
            { type: "finish-step" },
            { type: "finish", finishReason: "tool-calls" },
          ]),
        );
      }),
    };
    const createAiAssistant = (
      conversationId: string,
    ): PetrinautAiAssistant => ({
      conversationId,
      renderComposerControl: (context) => {
        statuses.push(`${context.conversationId}:${context.status}`);
        return (
          <button
            type="button"
            onClick={() => {
              void context.submitText({ text: "Read the net" });
            }}
          >
            Read net
          </button>
        );
      },
      transport,
    });
    const rendered = renderTestPanel({
      aiAssistant: createAiAssistant("conversation-1"),
      petriNetDefinition: nonEmptySDCPN,
    });

    fireEvent.click(screen.getByRole("button", { name: "Read net" }));
    await waitFor(() => expect(statuses).toContain("conversation-1:submitted"));

    rendered.rerenderPanel(createAiAssistant("conversation-2"));

    await waitFor(() => expect(statuses.at(-1)).toBe("conversation-2:ready"));
  });

  test("does not carry an idle host stop into a later incidental abort", async () => {
    let requestCount = 0;
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(() => {
        requestCount += 1;
        if (requestCount === 1) {
          return Promise.resolve(
            streamChunks([
              { type: "start-step" },
              {
                type: "tool-input-available",
                dynamic: true,
                toolCallId: "confirmation-1",
                toolName: "confirmAction",
                input: { question: "Continue?" },
              },
            ]),
          );
        }

        return Promise.resolve(
          new ReadableStream<UIMessageChunk>({
            start(controller) {
              controller.enqueue({ type: "start-step" });
              controller.enqueue({
                type: "text-start",
                id: "interrupted-follow-up",
              });
              controller.enqueue({
                type: "text-delta",
                id: "interrupted-follow-up",
                delta: "Partial follow-up",
              });
              setTimeout(() => {
                controller.error(new DOMException("Aborted", "AbortError"));
              }, 0);
            },
          }),
        );
      }),
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmAction",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { confirmed: boolean },
      },
      component: ({ input, submit }) => (
        <button
          type="button"
          onClick={() => {
            submit({ confirmed: true });
          }}
        >
          {input.question}
        </button>
      ),
    });

    renderTestPanel({
      aiAssistant: {
        interactiveTools: [hostTool],
        renderComposerControl: ({ status, stop }) => (
          <>
            <button
              type="button"
              onClick={() => {
                void stop();
              }}
            >
              Stop while idle
            </button>
            <span data-testid="host-status">{status}</span>
          </>
        ),
        transport,
      },
      initialMessage: "Ask for confirmation",
    });

    await screen.findByRole("button", { name: "Continue?" });
    await waitFor(() =>
      expect(screen.getByTestId("host-status").textContent).toBe("ready"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop while idle" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue?" }));

    await waitFor(() =>
      expect(transport.sendMessages).toHaveBeenCalledTimes(2),
    );
    await waitFor(() =>
      expect(screen.getByTestId("host-status").textContent).toBe("ready"),
    );
    expect(screen.queryByText("Response stopped")).toBeNull();
  });

  test("does not let a late durable Stop cancel a newer turn", async () => {
    let firstStreamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    let secondStreamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    const secondCancellation = vi.fn();
    let requestCount = 0;
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(
        ({
          abortSignal,
        }: Parameters<PetrinautAiTransport["sendMessages"]>[0]) => {
          requestCount += 1;
          if (requestCount === 1) {
            return Promise.resolve(
              new ReadableStream<UIMessageChunk>({
                start(controller) {
                  firstStreamController = controller;
                  controller.enqueue({ type: "start-step" });
                  controller.enqueue({ type: "text-start", id: "first" });
                  controller.enqueue({
                    type: "text-delta",
                    id: "first",
                    delta: "First partial",
                  });
                },
              }),
            );
          }
          return Promise.resolve(
            new ReadableStream<UIMessageChunk>({
              start(controller) {
                secondStreamController = controller;
                abortSignal?.addEventListener("abort", secondCancellation);
                controller.enqueue({ type: "start-step" });
                controller.enqueue({ type: "text-start", id: "second" });
                controller.enqueue({
                  type: "text-delta",
                  id: "second",
                  delta: "Second turn",
                });
              },
            }),
          );
        },
      ),
    };
    let resolveStop: ((result: "stop-requested") => void) | undefined;
    const requestStop = vi.fn(
      () =>
        new Promise<"stop-requested">((resolve) => {
          resolveStop = resolve;
        }),
    );

    renderTestPanel({
      aiAssistant: {
        renderComposerControl: ({ status: hostStatus, submitText }) => (
          <>
            <button
              type="button"
              onClick={() => {
                void submitText({ text: "Second" });
              }}
            >
              Send second
            </button>
            <span data-testid="host-status">{hostStatus}</span>
          </>
        ),
        requestStop,
        transport,
      },
      initialMessage: "First",
    });
    await screen.findByText("First partial");

    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    await waitFor(() => expect(requestStop).toHaveBeenCalledOnce());

    // The first response completes on its own while the durable stop is
    // still in flight, and the user starts another turn.
    await act(async () => {
      firstStreamController?.enqueue({ type: "text-end", id: "first" });
      firstStreamController?.enqueue({ type: "finish-step" });
      firstStreamController?.enqueue({ type: "finish", finishReason: "stop" });
      firstStreamController?.close();
    });
    await waitFor(() =>
      expect(screen.getByTestId("host-status").textContent).toBe("ready"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send second" }));
    await screen.findByText("Second turn");

    // The stale Stop result lands while the second turn is still streaming.
    await act(async () => {
      resolveStop?.("stop-requested");
    });
    expect(screen.getByTestId("host-status").textContent).toBe("streaming");
    expect(secondCancellation).not.toHaveBeenCalled();

    await act(async () => {
      secondStreamController?.enqueue({ type: "text-end", id: "second" });
      secondStreamController?.close();
    });
    await waitFor(() =>
      expect(screen.getByTestId("host-status").textContent).toBe("ready"),
    );
    expect(screen.queryByText("Response stopped")).toBeNull();
  });

  test("does not surface a late durable Stop failure on a newer turn", async () => {
    let firstStreamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    let secondStreamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    const secondCancellation = vi.fn();
    let requestCount = 0;
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(
        ({
          abortSignal,
        }: Parameters<PetrinautAiTransport["sendMessages"]>[0]) => {
          requestCount += 1;
          const isFirst = requestCount === 1;
          return Promise.resolve(
            new ReadableStream<UIMessageChunk>({
              start(controller) {
                if (isFirst) {
                  firstStreamController = controller;
                } else {
                  secondStreamController = controller;
                  abortSignal?.addEventListener("abort", secondCancellation);
                }
                const id = isFirst ? "first" : "second";
                controller.enqueue({ type: "start-step" });
                controller.enqueue({ type: "text-start", id });
                controller.enqueue({
                  type: "text-delta",
                  id,
                  delta: isFirst ? "First partial" : "Second turn",
                });
              },
            }),
          );
        },
      ),
    };
    let rejectStop: ((reason: Error) => void) | undefined;
    const requestStop = vi.fn(
      () =>
        new Promise<"stop-requested">((_resolve, reject) => {
          rejectStop = reject;
        }),
    );

    renderTestPanel({
      aiAssistant: {
        renderComposerControl: ({ status: hostStatus, submitText }) => (
          <>
            <button
              type="button"
              onClick={() => {
                void submitText({ text: "Second" });
              }}
            >
              Send second
            </button>
            <span data-testid="host-status">{hostStatus}</span>
          </>
        ),
        requestStop,
        transport,
      },
      initialMessage: "First",
    });
    await screen.findByText("First partial");

    fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
    await waitFor(() => expect(requestStop).toHaveBeenCalledOnce());
    await act(async () => {
      firstStreamController?.enqueue({ type: "text-end", id: "first" });
      firstStreamController?.close();
    });
    await waitFor(() =>
      expect(screen.getByTestId("host-status").textContent).toBe("ready"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send second" }));
    await screen.findByText("Second turn");

    await act(async () => {
      rejectStop?.(new Error("Durable stop failed"));
    });
    expect(screen.getByTestId("host-status").textContent).toBe("streaming");
    expect(secondCancellation).not.toHaveBeenCalled();
    expect(screen.queryByText(/Durable stop failed/u)).toBeNull();

    await act(async () => {
      secondStreamController?.enqueue({ type: "text-end", id: "second" });
      secondStreamController?.close();
    });
    await waitFor(() =>
      expect(screen.getByTestId("host-status").textContent).toBe("ready"),
    );
    expect(screen.queryByText(/Durable stop failed/u)).toBeNull();
  });

  test("withdraws a retained voice input when its signal aborts", async () => {
    let streamController:
      | ReadableStreamDefaultController<UIMessageChunk>
      | undefined;
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(() =>
        Promise.resolve(
          new ReadableStream<UIMessageChunk>({
            start(controller) {
              streamController = controller;
              controller.enqueue({ type: "start-step" });
              controller.enqueue({ type: "text-start", id: "busy" });
              controller.enqueue({
                type: "text-delta",
                id: "busy",
                delta: "Still answering",
              });
            },
          }),
        ),
      ),
    };
    let latestVoiceContext: PetrinautAiVoiceModeContext | undefined;

    renderTestPanel({
      aiAssistant: {
        renderVoiceMode: (context) => {
          latestVoiceContext = context;
          return null;
        },
        transport,
      },
      initialMessage: "Begin",
    });
    await screen.findByText("Still answering");
    await waitFor(() => expect(latestVoiceContext?.status).toBe("streaming"));

    const withdrawal = new AbortController();
    const retained = latestVoiceContext!.submitVoiceInput({
      selection: [],
      signal: withdrawal.signal,
      text: "Stale voice input",
    });
    await waitFor(() =>
      expect(latestVoiceContext?.canAcceptVoiceInput).toBe(false),
    );

    withdrawal.abort();

    await expect(retained).rejects.toMatchObject({ name: "AbortError" });
    await waitFor(() =>
      expect(latestVoiceContext?.canAcceptVoiceInput).toBe(true),
    );

    await act(async () => {
      streamController?.enqueue({ type: "text-end", id: "busy" });
      streamController?.close();
    });
    await waitFor(() => expect(latestVoiceContext?.status).toBe("ready"));
    expect(transport.sendMessages).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Stale voice input")).toBeNull();
  });

  test("waits to hydrate until the host snapshot carries a turn submitted first", async () => {
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(() =>
        Promise.resolve(
          streamChunks([
            { type: "start", messageId: "assistant-live-1" },
            ...textChunks("live", "Live answer"),
            { type: "finish-step" },
            { type: "finish", finishReason: "stop" },
          ]),
        ),
      ),
    };
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: { conversationId: "conversation-1", transport },
      initialMessage: "Ask before history loads",
    });
    await screen.findByText("Live answer");

    // The observation publishes a snapshot that predates the live turn.
    rerenderPanel({
      conversationId: "conversation-1",
      messages: [
        {
          id: "assistant-history-1",
          role: "assistant",
          parts: [{ type: "text", text: "Older history" }],
        },
      ],
      transport,
    });
    await act(async () => {});
    expect(screen.getByText("Live answer")).not.toBeNull();
    expect(screen.queryByText("Older history")).toBeNull();

    // Once the snapshot carries the live reply too, canonical history wins.
    rerenderPanel({
      conversationId: "conversation-1",
      messages: [
        {
          id: "assistant-history-1",
          role: "assistant",
          parts: [{ type: "text", text: "Older history" }],
        },
        {
          id: "user-live-1",
          role: "user",
          parts: [{ type: "text", text: "Ask before history loads" }],
        },
        {
          id: "assistant-live-1",
          role: "assistant",
          parts: [{ type: "text", text: "Live answer" }],
        },
      ],
      transport,
    });
    expect(await screen.findByText("Older history")).not.toBeNull();
    expect(screen.getByText("Live answer")).not.toBeNull();
    expect(transport.sendMessages).toHaveBeenCalledTimes(1);
  });

  test("maps keyboard text to one unresolved host tool before sending another message", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));

        if (requestMessages.length === 1) {
          return Promise.resolve(
            streamChunks([
              { type: "start-step" },
              {
                type: "tool-input-available",
                dynamic: true,
                toolCallId: "question-1",
                toolName: "answerQuestion",
                input: { question: "Which environment?" },
              },
            ]),
          );
        }

        return Promise.resolve(
          streamChunks(
            textChunks(
              `response-${requestMessages.length}`,
              requestMessages.length === 2
                ? "Tool answer accepted"
                : "Ordinary text accepted",
            ),
          ),
        );
      }),
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ input }) => <span>{input.question}</span>,
    });
    const aiAssistant: PetrinautAiAssistant = {
      interactiveTools: [hostTool],
      transport,
    };

    renderTestPanel({ aiAssistant, initialMessage: "Start questions" });
    await screen.findByText("Which environment?");

    const textarea = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Production" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    await screen.findByText("Tool answer accepted");

    const followUpParts = requestMessages[1]?.at(-1)?.parts ?? [];
    expect(
      followUpParts.filter(
        (part) =>
          part.type === "dynamic-tool" &&
          part.toolCallId === "question-1" &&
          part.state === "output-available",
      ),
    ).toEqual([
      expect.objectContaining({
        output: { answer: "Production" },
        toolCallId: "question-1",
      }),
    ]);
    expect(
      requestMessages[1]?.some(
        (message) =>
          message.role === "user" &&
          message.parts.some(
            (part) => part.type === "text" && part.text === "Production",
          ),
      ),
    ).toBe(false);
    fireEvent.change(textarea, { target: { value: "Production" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    await screen.findByText("Ordinary text accepted");

    expect(requestMessages[2]?.at(-1)).toMatchObject({
      parts: [{ text: "Production", type: "text" }],
      role: "user",
    });
  });

  test("sends keyboard text as a message when its host tool's response failed", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? // What Flue's UI stream writes for a submission that settles
                // `failed` after the agent called a host tool.
                [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "question-1",
                    toolName: "answerQuestion",
                    input: { question: "Which environment?" },
                  },
                  {
                    type: "message-metadata",
                    messageMetadata: { failed: true },
                  },
                  { type: "error", errorText: "Provider failed" },
                ]
              : textChunks("ordinary-response", "Ordinary text accepted"),
          ),
        );
      }),
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ input }) => <span>{input.question}</span>,
    });

    renderTestPanel({
      aiAssistant: { interactiveTools: [hostTool], transport },
      initialMessage: "Start questions",
    });
    await screen.findAllByText("No result — response failed");

    const textarea = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Production" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    await screen.findByText("Ordinary text accepted");

    expect(requestMessages).toHaveLength(2);
    expect(requestMessages[1]?.at(-1)).toMatchObject({
      parts: [{ text: "Production", type: "text" }],
      role: "user",
    });
    expect(
      requestMessages[1]?.flatMap((message) =>
        message.parts.filter(
          (part) =>
            part.type === "dynamic-tool" && part.toolCallId === "question-1",
        ),
      ),
    ).toEqual([expect.objectContaining({ state: "input-available" })]);
  });

  test("persists voice provenance without clearing an ordinary message draft", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const onMessages = vi.fn();
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(textChunks("voice-response", "Voice message accepted")),
        );
      }),
    };

    renderTestPanel({
      aiAssistant: {
        onMessages,
        renderComposerControl: ({ submitText }) => (
          <button
            type="button"
            onClick={() => {
              void submitText({
                id: "voice-realtime:3:call-1",
                source: "voice",
                text: "Spoken workflow",
              });
            }}
          >
            Submit voice message
          </button>
        ),
        transport,
      },
    });

    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Typed follow-up draft" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Submit voice message" }),
    );
    await screen.findByText("Voice message accepted");

    expect(textarea.value).toBe("Typed follow-up draft");
    expect(requestMessages).toHaveLength(1);
    expect(requestMessages[0]?.filter(({ role }) => role === "user")).toEqual([
      expect.objectContaining({
        id: "voice-realtime:3:call-1",
        metadata: { source: "voice" },
        parts: [{ text: "Spoken workflow", type: "text" }],
      }),
    ]);
    expect(onMessages.mock.lastCall?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "voice-realtime:3:call-1",
          metadata: { source: "voice" },
        }),
      ]),
    );
  });

  test("preserves the already-normalized Voice payload at the panel boundary", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(textChunks("voice-response", "Voice message accepted")),
        );
      }),
    };

    renderTestPanel({
      aiAssistant: {
        renderComposerControl: ({ submitText }) => (
          <button
            type="button"
            onClick={() => {
              void submitText({
                id: "voice-realtime:3:item-1:0",
                source: "voice",
                text: " Already normalized upstream ",
              });
            }}
          >
            Submit normalized Voice payload
          </button>
        ),
        transport,
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Submit normalized Voice payload" }),
    );
    await screen.findByText("Voice message accepted");

    expect(requestMessages[0]?.at(-1)).toMatchObject({
      id: "voice-realtime:3:item-1:0",
      metadata: { source: "voice" },
      parts: [{ text: " Already normalized upstream ", type: "text" }],
      role: "user",
    });
  });

  test("marks the exact pending tool as voice-origin without a user message", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const onMessages = vi.fn();
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "question-voice",
                    toolName: "answerQuestion",
                    input: { question: "Who approves it?" },
                  },
                ]
              : textChunks("tool-response", "Voice answer accepted"),
          ),
        );
      }),
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ input }) => <span>{input.question}</span>,
    });

    renderTestPanel({
      aiAssistant: {
        interactiveTools: [hostTool],
        onMessages,
        renderVoiceMode: ({ submitVoiceInput }) => (
          <button
            type="button"
            onClick={() => {
              void submitVoiceInput({
                selection: [],
                id: "voice-realtime:3:call-2",
                text: "The shift lead",
              });
            }}
          >
            Submit voice answer
          </button>
        ),
        transport,
      },
      initialMessage: "Start questions",
    });
    await screen.findByText("Who approves it?");

    const textarea = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(textarea, { target: { value: "Typed correction draft" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Submit voice answer" }),
    );
    await screen.findByText("Voice answer accepted");

    expect(textarea.value).toBe("Typed correction draft");
    expect(requestMessages).toHaveLength(2);
    const containingMessage = requestMessages[1]?.find((message) =>
      message.parts.some(
        (part) =>
          part.type === "dynamic-tool" && part.toolCallId === "question-voice",
      ),
    );
    expect(containingMessage).toMatchObject({
      metadata: {
        source: "voice",
        voiceToolCallIds: ["question-voice"],
      },
    });
    expect(
      containingMessage?.parts.find(
        (part) =>
          part.type === "dynamic-tool" && part.toolCallId === "question-voice",
      ),
    ).toMatchObject({
      output: { answer: "The shift lead" },
      state: "output-available",
      toolCallId: "question-voice",
    });
    expect(
      requestMessages[1]?.some(
        (message) =>
          message.role === "user" &&
          message.parts.some(
            (part) => part.type === "text" && part.text === "The shift lead",
          ),
      ),
    ).toBe(false);
    expect(onMessages.mock.lastCall?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metadata: {
            source: "voice",
            voiceToolCallIds: ["question-voice"],
          },
        }),
      ]),
    );
  });

  test("retains every voice tool origin on one assistant message", async () => {
    const messageStore = createTestMessageStore(
      createPendingVoiceQuestionMessage({
        toolCallIds: ["voice-question-1", "voice-question-2"],
      }),
    );
    const addToolOutput = vi.fn().mockResolvedValue(undefined);

    for (const toolCallId of ["voice-question-1", "voice-question-2"]) {
      await addMappedToolOutput({
        addToolOutput,
        currentMessages: messageStore.getMessages(),
        params: {
          output: { answer: toolCallId },
          tool: "answerQuestion",
          toolCallId,
        },
        source: "voice",
        updateMessages: messageStore.updateMessages,
      });
    }

    expect(messageStore.getMessages()[0]?.metadata).toEqual({
      source: "voice",
      voiceToolCallIds: ["voice-question-1", "voice-question-2"],
    });
  });

  test("preserves sibling voice provenance when another tool output rejects", async () => {
    const messageStore = createTestMessageStore(
      createPendingVoiceQuestionMessage({
        toolCallIds: ["voice-question-1", "voice-question-2"],
      }),
    );
    let rejectFirstSubmission: ((reason?: unknown) => void) | undefined;
    const addToolOutput = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirstSubmission = reject;
          }),
      )
      .mockResolvedValueOnce(undefined);

    const firstSubmission = addMappedToolOutput({
      addToolOutput,
      currentMessages: messageStore.getMessages(),
      params: {
        output: { answer: "The shift lead" },
        tool: "answerQuestion",
        toolCallId: "voice-question-1",
      },
      source: "voice",
      updateMessages: messageStore.updateMessages,
    });
    const firstSubmissionRejection = expect(firstSubmission).rejects.toThrow(
      "First voice tool output rejected.",
    );

    await addMappedToolOutput({
      addToolOutput,
      currentMessages: messageStore.getMessages(),
      params: {
        output: { answer: "The release manager" },
        tool: "answerQuestion",
        toolCallId: "voice-question-2",
      },
      source: "voice",
      updateMessages: messageStore.updateMessages,
    });
    rejectFirstSubmission?.(new Error("First voice tool output rejected."));
    await firstSubmissionRejection;

    expect(messageStore.getMessages()[0]?.metadata).toEqual({
      source: "voice",
      voiceToolCallIds: ["voice-question-2"],
    });
  });

  test.each(["first-then-second", "second-then-first"] as const)(
    "removes both failed voice origins when overlapping outputs reject %s",
    async (rejectionOrder) => {
      const messageStore = createTestMessageStore(
        createPendingVoiceQuestionMessage({
          toolCallIds: ["voice-question-1", "voice-question-2"],
        }),
      );
      let rejectFirstSubmission: ((reason?: unknown) => void) | undefined;
      let rejectSecondSubmission: ((reason?: unknown) => void) | undefined;
      const addToolOutput = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<void>((_resolve, reject) => {
              rejectFirstSubmission = reject;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<void>((_resolve, reject) => {
              rejectSecondSubmission = reject;
            }),
        );

      const firstSubmission = addMappedToolOutput({
        addToolOutput,
        currentMessages: messageStore.getMessages(),
        params: {
          output: { answer: "The shift lead" },
          tool: "answerQuestion",
          toolCallId: "voice-question-1",
        },
        source: "voice",
        updateMessages: messageStore.updateMessages,
      });
      const firstSubmissionRejection = expect(firstSubmission).rejects.toThrow(
        "First voice tool output rejected.",
      );
      const secondSubmission = addMappedToolOutput({
        addToolOutput,
        currentMessages: messageStore.getMessages(),
        params: {
          output: { answer: "The release manager" },
          tool: "answerQuestion",
          toolCallId: "voice-question-2",
        },
        source: "voice",
        updateMessages: messageStore.updateMessages,
      });
      const secondSubmissionRejection = expect(
        secondSubmission,
      ).rejects.toThrow("Second voice tool output rejected.");

      if (rejectionOrder === "first-then-second") {
        rejectFirstSubmission?.(new Error("First voice tool output rejected."));
        await firstSubmissionRejection;
        rejectSecondSubmission?.(
          new Error("Second voice tool output rejected."),
        );
        await secondSubmissionRejection;
      } else {
        rejectSecondSubmission?.(
          new Error("Second voice tool output rejected."),
        );
        await secondSubmissionRejection;
        rejectFirstSubmission?.(new Error("First voice tool output rejected."));
        await firstSubmissionRejection;
      }

      expect(messageStore.getMessages()[0]?.metadata).toBeUndefined();
    },
  );

  test("preserves independent voice provenance and concurrent message updates on rejection", async () => {
    const messageStore = createTestMessageStore(
      createPendingVoiceQuestionMessage({
        id: "assistant-voice-question",
        metadata: { source: "voice" },
        toolCallIds: ["voice-question"],
      }),
    );
    const addToolOutput = vi.fn().mockImplementationOnce(async () => {
      messageStore.setMessages(
        messageStore.getMessages().map((message) => ({
          ...message,
          metadata: { ...message.metadata, stopped: true },
          parts: [
            ...message.parts,
            { text: "Unrelated concurrent update", type: "text" },
          ],
        })) as PetrinautAiMessage[],
      );
      throw new Error("Voice tool output rejected.");
    });

    await expect(
      addMappedToolOutput({
        addToolOutput,
        currentMessages: messageStore.getMessages(),
        params: {
          output: { answer: "The shift lead" },
          tool: "answerQuestion",
          toolCallId: "voice-question",
        },
        source: "voice",
        updateMessages: messageStore.updateMessages,
      }),
    ).rejects.toThrow("Voice tool output rejected.");

    expect(messageStore.getMessages()[0]?.metadata).toEqual({
      source: "voice",
      stopped: true,
    });
    expect(messageStore.getMessages()[0]?.parts).toContainEqual({
      text: "Unrelated concurrent update",
      type: "text",
    });
  });

  test("preserves pre-existing voice attribution for a rejected tool", async () => {
    const messageStore = createTestMessageStore(
      createPendingVoiceQuestionMessage({
        id: "assistant-voice-question",
        metadata: {
          source: "voice",
          voiceToolCallIds: ["voice-question"],
        },
        toolCallIds: ["voice-question"],
      }),
    );
    const addToolOutput = vi
      .fn()
      .mockRejectedValueOnce(new Error("Voice tool output rejected."));

    await expect(
      addMappedToolOutput({
        addToolOutput,
        currentMessages: messageStore.getMessages(),
        params: {
          output: { answer: "The shift lead" },
          tool: "answerQuestion",
          toolCallId: "voice-question",
        },
        source: "voice",
        updateMessages: messageStore.updateMessages,
      }),
    ).rejects.toThrow("Voice tool output rejected.");

    expect(messageStore.getMessages()[0]?.metadata).toEqual({
      source: "voice",
      voiceToolCallIds: ["voice-question"],
    });
  });

  test("rolls back failed tool provenance before a typed retry", async () => {
    const messageStore = createTestMessageStore(
      createPendingVoiceQuestionMessage({
        id: "assistant-pending-voice-question",
        toolCallIds: ["voice-question"],
      }),
    );
    const addToolOutput = vi
      .fn()
      .mockImplementationOnce(async () => {
        messageStore.setMessages(
          messageStore.getMessages().map((message) => ({
            ...message,
            parts: [
              ...message.parts,
              { text: "Unrelated concurrent update", type: "text" },
            ],
          })) as PetrinautAiMessage[],
        );
        throw new Error("Voice tool output rejected.");
      })
      .mockResolvedValueOnce(undefined);
    const params = {
      output: { answer: "The shift lead" },
      tool: "answerQuestion",
      toolCallId: "voice-question",
    };

    await expect(
      addMappedToolOutput({
        addToolOutput,
        currentMessages: messageStore.getMessages(),
        params,
        source: "voice",
        updateMessages: messageStore.updateMessages,
      }),
    ).rejects.toThrow("Voice tool output rejected.");

    expect(messageStore.getMessages()[0]?.metadata).toBeUndefined();
    expect(messageStore.getMessages()[0]?.parts).toContainEqual({
      text: "Unrelated concurrent update",
      type: "text",
    });

    await addMappedToolOutput({
      addToolOutput,
      currentMessages: messageStore.getMessages(),
      params: {
        ...params,
        output: { answer: "Typed retry" },
      },
      updateMessages: messageStore.updateMessages,
    });

    expect(addToolOutput).toHaveBeenLastCalledWith({
      output: { answer: "Typed retry" },
      tool: "answerQuestion",
      toolCallId: "voice-question",
    });
    expect(messageStore.getMessages()[0]?.metadata).toBeUndefined();
  });

  test("reports browser tool-output rejections through the AI SDK error state", async () => {
    const addToolOutput = vi
      .fn()
      .mockRejectedValueOnce(new Error("The browser tool rejected its output."))
      .mockResolvedValueOnce(undefined);

    safelyAddToolOutput(
      addToolOutput as Parameters<typeof safelyAddToolOutput>[0],
      {
        tool: getLatestNetDefinitionToolName,
        toolCallId: "tool-browser-failure",
        output: {
          definition: emptySDCPN,
          extensions: DEFAULT_PETRINAUT_EXTENSIONS,
          title: "Failure fixture",
        },
      },
    );

    await waitFor(() => expect(addToolOutput).toHaveBeenCalledTimes(2));
    expect(addToolOutput).toHaveBeenLastCalledWith({
      errorText: "The browser tool rejected its output.",
      state: "output-error",
      tool: getLatestNetDefinitionToolName,
      toolCallId: "tool-browser-failure",
    });
  });

  test("suppresses review chips while an interactive tool is pending", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "question-1",
                    toolName: "answerQuestion",
                    input: { question: "Which environment?" },
                  },
                ]
              : textChunks("review-response", "Review prompt accepted"),
          ),
        );
      }),
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ input }) => <span>{input.question}</span>,
    });

    renderTestPanel({
      aiAssistant: {
        interactiveTools: [hostTool],
        transport,
      },
      initialMessage: "Start questions",
      petriNetDefinition: nonEmptySDCPN,
    });
    await screen.findByText("Which environment?");

    expect(
      screen.queryByRole("button", { name: /Suggest improvements/u }),
    ).toBeNull();
    expect(
      document.querySelector("[data-prompt-chips]")?.closest("[inert]"),
    ).not.toBeNull();
    expect(requestMessages).toHaveLength(1);
  });

  test("retries an answer as a new turn while preserving history and the unsent draft", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            textChunks(
              `answer-${requestMessages.length}`,
              `Answer ${requestMessages.length}`,
            ),
          ),
        );
      }),
    };
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Explain the queue",
    });
    await screen.findByText("Answer 1");
    const retry = await screen.findByRole("button", { name: "Retry answer" });
    const composer = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(composer, { target: { value: "Unsent draft" } });
    fireEvent.click(retry);
    await screen.findByText("Answer 2");
    expect((composer as HTMLTextAreaElement).value).toBe("Unsent draft");
    expect(screen.getByText("Answer 1")).toBeTruthy();
    expect(requestMessages).toHaveLength(2);
    expect(requestMessages[1]?.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(requestMessages[1]?.at(-1)).toMatchObject({
      role: "user",
      parts: [{ type: "text", text: "Explain the queue" }],
    });
    expect(requestMessages[1]?.at(-1)?.id).not.toBe(
      requestMessages[0]?.[0]?.id,
    );
  });

  const offerReplies = (questions: unknown[]) => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        const id = `offer-${requestMessages.length}`;
        return Promise.resolve(
          streamChunks([
            ...textChunks(`${id}-text`, "A few questions."),
            {
              type: "tool-input-available",
              // The browser transport projects a server tool as a static
              // part on one reply and a dynamic one on the next.
              dynamic: requestMessages.length % 2 === 0,
              providerExecuted: true,
              toolCallId: id,
              toolName: brunchTools.offerAnswers,
              input: { questions },
            },
            {
              type: "tool-output-available",
              dynamic: requestMessages.length % 2 === 0,
              providerExecuted: true,
              toolCallId: id,
              output: { offered: questions.length },
            },
            { type: "finish-step" },
          ]),
        );
      }),
    };
    return { requestMessages, transport };
  };
  const ledgerTurnOf = (message: PetrinautAiMessage | undefined) =>
    foldCommits({
      messages: [
        ...(message ? [message] : []),
        {
          id: `commit-after-${message?.id}`,
          role: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: brunchTools.ledgerCommit,
              toolCallId: `commit-${message?.id}`,
              state: "output-available",
              input: {
                entries: [
                  [
                    "entity/create",
                    {
                      name: "Batch",
                      kind: "resource",
                      origin: "stated",
                      status: "confirmed",
                    },
                  ],
                ],
              },
              output: {
                status: "recorded",
                commitId: `commit-${message?.id}`,
                revision: 1,
                ids: ["e1"],
              },
            },
          ],
        },
      ],
    }).state.turns;
  const batchStart = {
    kind: "choose",
    label: "Batch start",
    text: "Batch start?",
    options: [
      {
        label: "Starts when ready",
        value: "It starts when both are available",
      },
      { label: "Rescheduled", value: "It must be rescheduled" },
    ],
  };
  const composerOf = () =>
    screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
  const sendWith = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));

  test("a picked answer is the message typing it sends, and the Ledger reads the same turn", async () => {
    const { requestMessages, transport } = offerReplies([batchStart]);
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Batches wait for material.",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Rescheduled" }));
    expect(requestMessages, "A click alone sends nothing.").toHaveLength(1);
    expect(composerOf().value).toBe("It must be rescheduled");
    sendWith("Send message");
    await waitFor(() => expect(requestMessages).toHaveLength(2));
    expect(composerOf().value).toBe("");

    await screen.findByRole("button", { name: "Rescheduled" });
    fireEvent.change(composerOf(), {
      target: { value: "It must be rescheduled" },
    });
    sendWith("Send message");
    await waitFor(() => expect(requestMessages).toHaveLength(3));

    const picked = requestMessages[1]?.at(-1);
    const typed = requestMessages[2]?.at(-1);
    expect(picked).toEqual({
      id: expect.any(String) as string,
      role: "user",
      parts: [{ type: "text", text: "It must be rescheduled" }],
    });
    expect({ ...picked, id: undefined }).toEqual({ ...typed, id: undefined });
    const excerpt = "It must be rescheduled";
    expect(ledgerTurnOf(picked)).toEqual([{ id: picked?.id, excerpt }]);
    expect(ledgerTurnOf(typed)).toEqual([{ id: typed?.id, excerpt }]);
  });

  test("answers to several questions go out as one message, and the Ledger reads it as one turn", async () => {
    const { requestMessages, transport } = offerReplies([
      batchStart,
      { kind: "open", label: "Last delay", text: "Last delay?" },
      { kind: "confirm", label: "Delay clock", text: "Delay clock?" },
    ]);
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Batches wait for material.",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Rescheduled" }));
    sendWith("Continue to next question");
    fireEvent.change(composerOf(), {
      target: { value: "Two days, last month." },
    });
    sendWith("Continue to next question");
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(requestMessages).toHaveLength(1);
    sendWith("Send answers");
    await waitFor(() => expect(requestMessages).toHaveLength(2));

    const text =
      "1. Batch start: It must be rescheduled\n2. Last delay: Two days, last month.\n3. Delay clock: Yes";
    const sent = requestMessages[1]?.at(-1);
    expect(sent).toEqual({
      id: expect.any(String) as string,
      role: "user",
      parts: [{ type: "text", text }],
    });
    expect(ledgerTurnOf(sent)).toEqual([
      { id: sent?.id, excerpt: text.replaceAll("\n", " ") },
    ]);
    expect(composerOf().value).toBe("");
    expect(
      await screen.findByText("Question 1/3 · Batch start"),
      "The next reply's questions start from the first.",
    ).not.toBeNull();
  });

  test("answers that fail to send come back as text to send again", async () => {
    const { requestMessages, transport } = offerReplies([
      batchStart,
      { kind: "confirm", label: "Delay clock", text: "Delay clock?" },
    ]);
    const sendOffer = transport.sendMessages;
    transport.sendMessages = vi.fn((options) =>
      requestMessages.length === 0
        ? sendOffer(options)
        : Promise.reject(new Error("Answer rejected.")),
    );
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Batches wait for material.",
    });
    fireEvent.click(await screen.findByRole("button", { name: "Rescheduled" }));
    sendWith("Continue to next question");
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    sendWith("Send answers");

    expect(await screen.findByText("Answer rejected.")).not.toBeNull();
    expect(composerOf().value).toBe(
      "1. Batch start: It must be rescheduled\n2. Delay clock: Yes",
    );
    expect(
      screen.queryByRole("region", { name: "Brunch's questions" }),
      "The questions don't return to wrap the text a second time.",
    ).toBeNull();
  });

  test("can force a separate message while an interactive tool is pending", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "question-1",
                    toolName: "answerQuestion",
                    input: { question: "Which environment?" },
                  },
                ]
              : textChunks("correction-response", "Correction accepted"),
          ),
        );
      }),
    };
    const results: unknown[] = [];
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ input }) => <span>{input.question}</span>,
    });

    renderTestPanel({
      aiAssistant: {
        interactiveTools: [hostTool],
        renderComposerControl: ({ submitText }) => (
          <button
            type="button"
            onClick={() => {
              void submitText({
                id: "correction-1",
                target: "message",
                preserveDraft: true,
                text: "Correction: staging, not production.",
              }).then((result) => results.push(result));
            }}
          >
            Submit correction
          </button>
        ),
        transport,
      },
      initialMessage: "Start questions",
    });
    await screen.findByText("Which environment?");

    const composer = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(composer, { target: { value: "Unsent draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit correction" }));
    await screen.findByText("Correction accepted");
    expect((composer as HTMLTextAreaElement).value).toBe("Unsent draft");

    expect(requestMessages[1]?.at(-1)).toMatchObject({
      id: "correction-1",
      parts: [{ text: "Correction: staging, not production.", type: "text" }],
      role: "user",
    });
    expect(
      requestMessages[1]?.some((message) =>
        message.parts.some(
          (part) =>
            part.type === "dynamic-tool" &&
            part.toolCallId === "question-1" &&
            part.state === "output-available",
        ),
      ),
    ).toBe(false);
    expect(results).toEqual([{ kind: "message", messageId: "correction-1" }]);
  });

  test("keeps the composer draft when preserved text answers a pending interactive tool", async () => {
    let requests = 0;
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(() => {
        requests += 1;
        return Promise.resolve(
          streamChunks(
            requests === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "question-1",
                    toolName: "answerQuestion",
                    input: { question: "Which environment?" },
                  },
                ]
              : textChunks("answer-response", "Answer received"),
          ),
        );
      }),
    };
    const results: unknown[] = [];
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ input }) => <span>{input.question}</span>,
    });

    renderTestPanel({
      aiAssistant: {
        interactiveTools: [hostTool],
        renderComposerControl: ({ submitText }) => (
          <button
            type="button"
            onClick={() => {
              void submitText({ preserveDraft: true, text: "Staging" }).then(
                (result) => results.push(result),
              );
            }}
          >
            Answer from host
          </button>
        ),
        transport,
      },
      initialMessage: "Start questions",
    });
    await screen.findByText("Which environment?");

    const composer = screen.getByRole("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(composer, { target: { value: "Unsent draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Answer from host" }));
    await waitFor(() =>
      expect(results).toEqual([
        { kind: "interactive-tool", toolCallId: "question-1" },
      ]),
    );
    expect((composer as HTMLTextAreaElement).value).toBe("Unsent draft");
  });

  test("falls back to a normal message when a pending tool has no text mapper", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "confirmation-1",
                    toolName: "confirmRelease",
                    input: { question: "Ship this change?" },
                  },
                ]
              : textChunks("ordinary-response", "Ordinary message received"),
          ),
        );
      }),
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { approved: boolean },
      },
      component: ({ input }) => <span>{input.question}</span>,
    });

    renderTestPanel({
      aiAssistant: {
        interactiveTools: [hostTool],
        renderComposerControl: ({ submitText }) => (
          <button
            type="button"
            onClick={() => {
              void submitText({ id: "ordinary-1", text: "Not an answer" });
            }}
          >
            Submit unmapped text
          </button>
        ),
        transport,
      },
      initialMessage: "Start confirmation",
    });
    await screen.findByText("Ship this change?");

    fireEvent.click(
      screen.getByRole("button", { name: "Submit unmapped text" }),
    );
    await screen.findByText("Ordinary message received");

    expect(requestMessages[1]?.at(-1)).toMatchObject({
      id: "ordinary-1",
      parts: [{ text: "Not an answer", type: "text" }],
      role: "user",
    });
  });

  test("falls back to a normal message for an unknown pending tool", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(textChunks("ordinary-response", "Message received")),
        );
      }),
    };

    renderTestPanel({
      aiAssistant: {
        messages: [
          {
            id: "assistant-with-unknown-tool",
            role: "assistant",
            parts: [
              {
                type: "dynamic-tool",
                state: "input-available",
                toolCallId: "unknown-1",
                toolName: "unknownTool",
                input: {},
              },
            ],
          },
        ],
        renderComposerControl: ({ submitText }) => (
          <button
            type="button"
            onClick={() => {
              void submitText({ id: "ordinary-2", text: "Ordinary text" });
            }}
          >
            Submit unknown-tool text
          </button>
        ),
        transport,
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Submit unknown-tool text" }),
    );
    await screen.findByText("Message received");

    expect(requestMessages[0]?.at(-1)).toMatchObject({
      id: "ordinary-2",
      parts: [{ text: "Ordinary text", type: "text" }],
      role: "user",
    });
  });

  test("rejects ambiguous pending text mappings without submitting", async () => {
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(() =>
        Promise.resolve(
          streamChunks([
            { type: "start-step" },
            {
              type: "tool-input-available",
              dynamic: true,
              toolCallId: "question-1",
              toolName: "answerQuestion",
              input: { question: "First question?" },
            },
            {
              type: "tool-input-available",
              dynamic: true,
              toolCallId: "question-2",
              toolName: "answerQuestion",
              input: { question: "Second question?" },
            },
          ]),
        ),
      ),
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "answerQuestion",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { answer: string },
      },
      fromComposerText: ({ text }) => ({ answer: text }),
      component: ({ input }) => <span>{input.question}</span>,
    });

    renderTestPanel({
      aiAssistant: {
        interactiveTools: [hostTool],
        renderComposerControl: ({ submitText }) => (
          <button
            type="button"
            onClick={() => {
              void submitText({ text: "Ambiguous answer" }).catch(() => {});
            }}
          >
            Submit ambiguous text
          </button>
        ),
        transport,
      },
      initialMessage: "Start ambiguous questions",
    });
    await screen.findByText("First question?");
    await screen.findByText("Second question?");

    fireEvent.click(
      screen.getByRole("button", { name: "Submit ambiguous text" }),
    );

    expect(
      await screen.findByText(
        "Text matches more than one pending interactive AI tool.",
      ),
    ).not.toBeNull();
    expect(transport.sendMessages).toHaveBeenCalledOnce();
  });
});

describe("AiAssistantPanel host interactive tools", () => {
  test("adds one dynamic output and sends one automatic follow-up", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "host-tool-call-1",
                    toolName: "confirmRelease",
                    input: { question: "Ship this change?" },
                  },
                ]
              : [
                  { type: "start-step" },
                  { type: "text-start", id: "follow-up" },
                  {
                    type: "text-delta",
                    id: "follow-up",
                    delta: "Release decision received.",
                  },
                  { type: "text-end", id: "follow-up" },
                ],
          ),
        );
      }),
    };
    const hostTool = definePetrinautAiInteractiveTool({
      toolName: "confirmRelease",
      inputParser: {
        parse: (raw: unknown) => raw as { question: string },
      },
      outputParser: {
        parse: (raw: unknown) => raw as { approved: boolean },
      },
      component: ({ input, submit, toolCallId }) => (
        <button
          type="button"
          onClick={() => {
            submit({ approved: true });
            submit({ approved: true });
          }}
        >
          {`${toolCallId}: ${input.question}`}
        </button>
      ),
    });
    const handle = createJsonDocHandle({
      id: "interactive-tool-test",
      initial: emptySDCPN,
    });
    const instance = createPetrinaut({ document: handle });
    const api = createTestEditorApi(instance, {
      title: "Interactive tool test",
    });

    try {
      render(
        <TestAssistantPanel>
          <AiAssistantPanel
            aiAssistant={{ interactiveTools: [hostTool], transport }}
            api={api}
            initialMessage="Start the review"
          />
        </TestAssistantPanel>,
      );

      fireEvent.click(
        await screen.findByRole("button", {
          name: "host-tool-call-1: Ship this change?",
        }),
      );

      await screen.findByText("Release decision received.");
      await waitFor(() =>
        expect(transport.sendMessages).toHaveBeenCalledTimes(2),
      );

      const followUpParts = requestMessages[1]?.at(-1)?.parts ?? [];
      const submittedToolParts = followUpParts.filter(
        (part) =>
          part.type === "dynamic-tool" &&
          part.toolCallId === "host-tool-call-1" &&
          part.state === "output-available",
      );
      expect(submittedToolParts).toHaveLength(1);
      expect(submittedToolParts[0]).toMatchObject({
        output: { approved: true },
        toolCallId: "host-tool-call-1",
        toolName: "confirmRelease",
      });
    } finally {
      instance.dispose();
    }
  });

  test("executes a host automatic dynamic tool and resumes once", async () => {
    const requestMessages: PetrinautAiMessage[][] = [];
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(({ messages }) => {
        requestMessages.push(structuredClone(messages));
        return Promise.resolve(
          streamChunks(
            requestMessages.length === 1
              ? [
                  { type: "start-step" },
                  {
                    type: "tool-input-available",
                    dynamic: true,
                    toolCallId: "automatic-call-1",
                    toolName: "hostAutomatic",
                    input: { value: "2" },
                  },
                ]
              : [
                  { type: "start-step" },
                  { type: "text-start", id: "automatic-follow-up" },
                  {
                    type: "text-delta",
                    id: "automatic-follow-up",
                    delta: "Automatic result received.",
                  },
                  { type: "text-end", id: "automatic-follow-up" },
                ],
          ),
        );
      }),
    };
    const inputParser = {
      parse: vi.fn((raw: unknown) =>
        z.object({ value: z.string().transform(Number) }).parse(raw),
      ),
    };
    const outputParser = {
      parse: vi.fn((raw: unknown) =>
        z
          .object({ doubled: z.number().transform((value) => value + 1) })
          .parse(raw),
      ),
    };
    const execute = vi.fn(async ({ input }: { input: { value: number } }) => ({
      doubled: input.value * 2,
    }));
    const handle = createJsonDocHandle({
      id: "automatic-tool-test",
      initial: emptySDCPN,
    });
    const instance = createPetrinaut({ document: handle });
    const api = createTestEditorApi(instance, { title: "Automatic tool test" });
    const automaticTool = definePetrinautAiAutomaticTool({
      toolName: "hostAutomatic",
      inputParser,
      outputParser,
      execute,
    });

    try {
      render(
        <TestAssistantPanel>
          <AiAssistantPanel
            api={api}
            aiAssistant={{
              documentHandle: handle,
              automaticTools: [automaticTool],
              transport,
            }}
            initialMessage="Run the automatic tool"
          />
        </TestAssistantPanel>,
      );

      await waitFor(() => expect(execute).toHaveBeenCalledOnce());
      await waitFor(() =>
        expect(transport.sendMessages).toHaveBeenCalledTimes(2),
      );
      await screen.findByText("Automatic result received.");
      expect(inputParser.parse).toHaveBeenCalledExactlyOnceWith({ value: "2" });
      expect(outputParser.parse).toHaveBeenCalledExactlyOnceWith({
        doubled: 4,
      });
      expect(execute).toHaveBeenCalledWith({
        input: { value: 2 },
        // The plugin's refusal-aware edits, document and experiments, and the
        // host-bound handle, replace the raw mutations, commands and viewport
        // framing.
        edit: api.document.edit,
        document: api.document,
        experiments: api.experiments,
        handle,
        readDiagnosticsContext: expect.any(Function) as () => Promise<string>,
        toolCallId: "automatic-call-1",
        signal: expect.any(AbortSignal) as AbortSignal,
        handResultMetadata: expect.any(Function) as () => void,
      });
      expect(requestMessages[1]?.at(-1)?.parts).toContainEqual(
        expect.objectContaining({
          type: "dynamic-tool",
          toolCallId: "automatic-call-1",
          toolName: "hostAutomatic",
          state: "output-available",
          output: { doubled: 5 },
        }),
      );
    } finally {
      instance.dispose();
    }
  });

  test("checks the actual definition after a host mutation even when pushed diagnostics stay empty", async () => {
    const diagnosticsOutputs: string[] = [];
    const requestDiagnostics = vi
      .fn<LanguageClient["requestDiagnostics"]>()
      .mockResolvedValue({ byUri: new Map(), total: 0, errorCount: 0 });
    const turn = {
      current: 0,
      calls: [
        { toolName: "hostReadDiagnostics", toolCallId: "host-read-1" },
        { toolName: "hostAddPlace", toolCallId: "host-mutate-1" },
        { toolName: "hostReadDiagnostics", toolCallId: "host-read-2" },
      ],
    };
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(() => {
      const call = turn.calls[turn.current];
      turn.current += 1;
      return Promise.resolve(
        streamChunks(
          call === undefined
            ? [...textChunks("host-done", "Host tools finished.")]
            : [
                { type: "start-step" },
                {
                  type: "tool-input-available",
                  dynamic: true,
                  toolCallId: call.toolCallId,
                  toolName: call.toolName,
                  input: {},
                },
              ],
        ),
      );
    });
    const passthrough = { parse: (raw: unknown) => raw };
    renderTestPanel({
      requestDiagnostics,
      aiAssistant: {
        automaticTools: [
          {
            toolName: "hostReadDiagnostics",
            inputParser: passthrough,
            outputParser: passthrough,
            execute: async ({ readDiagnosticsContext }) => {
              const context = await readDiagnosticsContext();
              diagnosticsOutputs.push(context);
              return { context };
            },
          },
          {
            toolName: "hostAddPlace",
            inputParser: passthrough,
            outputParser: passthrough,
            execute: ({ edit }) => {
              edit.addPlace({
                id: "host-place",
                name: "HostPlace",
                colorId: null,
                dynamicsEnabled: false,
                x: 0,
                y: 0,
              });
              return { applied: true };
            },
          },
        ],
        transport: { reconnectToStream: async () => null, sendMessages },
      },
      initialMessage: "Run the host tools",
    });

    // No pushed diagnostics change; each explicit request still completes.
    await screen.findByText("Host tools finished.", {}, { timeout: 5_000 });
    expect(diagnosticsOutputs).toHaveLength(2);
    expect(
      diagnosticsOutputs.every((output) =>
        output.includes("No errors or warnings found in net function code."),
      ),
    ).toBe(true);
    expect(
      requestDiagnostics.mock.calls.map(
        ([definition]) => definition.places.length,
      ),
    ).toEqual([0, 1]);
  });

  test("aborts an in-flight automatic tool when the panel unmounts", async () => {
    const transport: PetrinautAiTransport = {
      reconnectToStream: () => Promise.resolve(null),
      sendMessages: vi.fn(() =>
        Promise.resolve(
          streamChunks([
            { type: "start-step" },
            {
              type: "tool-input-available",
              dynamic: true,
              toolCallId: "automatic-call-unmount",
              toolName: "hostAutomatic",
              input: { value: 2 },
            },
          ]),
        ),
      ),
    };
    let executeSignal: AbortSignal | undefined;
    const execute = vi.fn(
      ({ signal }: { signal: AbortSignal }) =>
        new Promise<{ doubled: number }>((_resolve, reject) => {
          executeSignal = signal;
          signal.addEventListener("abort", () => {
            reject(
              new DOMException("The automatic tool was aborted.", "AbortError"),
            );
          });
        }),
    );
    const handle = createJsonDocHandle({
      id: "automatic-tool-unmount-test",
      initial: emptySDCPN,
    });
    const instance = createPetrinaut({ document: handle });
    const api = createTestEditorApi(instance, {
      title: "Automatic tool unmount test",
    });

    try {
      const mounted = render(
        <TestAssistantPanel>
          <AiAssistantPanel
            api={api}
            aiAssistant={{
              documentHandle: handle,
              automaticTools: [
                definePetrinautAiAutomaticTool({
                  toolName: "hostAutomatic",
                  inputParser: z.object({ value: z.number() }),
                  outputParser: z.object({ doubled: z.number() }),
                  execute,
                }),
              ],
              transport,
            }}
            initialMessage="Run the automatic tool"
          />
        </TestAssistantPanel>,
      );

      await waitFor(() => expect(execute).toHaveBeenCalledOnce());
      expect(executeSignal?.aborted).toBe(false);
      mounted.unmount();
      expect(executeSignal?.aborted).toBe(true);
    } finally {
      instance.dispose();
    }
  });
});

/**
 * A checked run calls the host only once it has imported the code check,
 * which brings the TypeScript compiler; the first import takes seconds in CI.
 */
const checkedRunStartTimeout = 15_000;

describe("AI experiment requests", { timeout: 20_000 }, () => {
  const request: PetrinautExperimentRequest = {
    name: "Chat experiment",
    scenarioId: "scenario-1",
    scenarioParameterValues: {},
    runCount: 8,
    seed: 42,
    dt: 0.1,
    maxTime: 10,
    metricIds: ["metric-1"],
    execution: { mode: "simulate" },
  };
  const result: PetrinautExperimentResult = {
    status: "complete",
    experimentId: "experiment-1",
    name: request.name,
    runsCompleted: 8,
    metrics: [{ id: "metric-1", label: "Count", value: 12 }],
  };
  const createTransport = () => {
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>();
    sendMessages.mockImplementationOnce(async () =>
      streamChunks([
        { type: "start-step" },
        {
          type: "tool-input-available",
          toolCallId: "experiment-call",
          toolName: "createExperiment",
          input: request,
        },
        { type: "finish-step" },
        { type: "finish", finishReason: "tool-calls" },
      ]),
    );
    sendMessages.mockImplementation(async () =>
      streamChunks(textChunks("done", "Result received")),
    );
    return {
      transport: { reconnectToStream: async () => null, sendMessages },
      sendMessages,
    };
  };

  test("shows progress and sends exactly one captured result after completion", async () => {
    const completion = Promise.withResolvers<PetrinautExperimentResult>();
    const createExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
      (input, options) => {
        options?.onProgress?.({
          experimentId: "experiment-1",
          name: input.name,
          phase: "running",
          runsCompleted: 3,
          runsTarget: 8,
        });
        return completion.promise;
      },
    );
    const { transport, sendMessages } = createTransport();
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Run an experiment",
      experimentHost: { runExperiment: createExperiment },
    });

    const card = await screen.findByRole("region", {
      name: "Experiment: Chat experiment",
    });
    await waitFor(() => expect(createExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    await waitFor(() =>
      expect(within(card).getByText("3 of 8 runs")).not.toBeNull(),
    );
    expect(sendMessages).toHaveBeenCalledTimes(1);
    await act(async () => completion.resolve(result));
    await screen.findByText("Result received");
    expect(within(card).getByText("Finished")).not.toBeNull();
    expect(within(card).getByText("Count")).not.toBeNull();
    expect(within(card).getByText("12")).not.toBeNull();
    expect(sendMessages).toHaveBeenCalledTimes(2);
    expect(
      sendMessages.mock.calls[1]?.[0].messages.flatMap(
        (message) => message.parts,
      ),
    ).toContainEqual(
      expect.objectContaining({
        type: "tool-createExperiment",
        output: result,
      }),
    );
  });

  /** One place, the request's scenario, and its metric with `metricCode`. */
  const measuredNet = (metricCode: string): SDCPN => ({
    ...emptySDCPN,
    places: [
      {
        id: "queue",
        name: "Queue",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ],
    scenarios: [
      {
        id: "scenario-1",
        name: "Base",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: { queue: "3" } },
      },
    ],
    metrics: [{ id: "metric-1", name: "Count", code: metricCode }],
  });

  test("runs a request whose code compiles, unchanged", async () => {
    const runExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
      async () => result,
    );
    const { transport } = createTransport();
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Run an experiment",
      petriNetDefinition: measuredNet("return state.places.Queue.count;"),
      experimentHost: { runExperiment },
    });

    await waitFor(() => expect(runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    await screen.findByText("Result received");
    expect(runExperiment).toHaveBeenCalledExactlyOnceWith(
      petrinautExperimentRequestSchema.parse(request),
      expect.objectContaining({ signal: expect.any(AbortSignal) as unknown }),
    );
  });

  test("starts nothing for a request whose metric doesn't compile, and sends the errors as its result", async () => {
    const runExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
      async () => result,
    );
    const { transport, sendMessages } = createTransport();
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Run an experiment",
      petriNetDefinition: measuredNet("return state.places.Queue.count +;"),
      experimentHost: { runExperiment },
    });

    // Nothing starts, so wait for the check's result to be sent instead.
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(2), {
      timeout: checkedRunStartTimeout,
    });
    await screen.findByText("Result received");
    expect(runExperiment).not.toHaveBeenCalled();
    expect(
      sendMessages.mock.calls[1]?.[0].messages.flatMap(
        (message) => message.parts,
      ),
    ).toContainEqual(
      expect.objectContaining({
        type: "tool-createExperiment",
        output: {
          status: "error",
          experimentId: null,
          name: request.name,
          message:
            'The experiment did not start because its code does not compile:\nMetric "Count" did not compile: Expression expected.',
          runsCompleted: 0,
          metrics: [],
        },
      }),
    );
  });

  test("an in-band experiment yields the document lane once started and resolves its result to the host", async () => {
    const completion = Promise.withResolvers<PetrinautExperimentResult>();
    const runExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
      () => completion.promise,
    );
    const outputs = new Map<string, unknown>();
    const run = vi.fn<
      NonNullable<PetrinautAiAssistant["inBandBrowserTools"]>["run"]
    >(async ({ toolCallId, input }, execute) => {
      outputs.set(toolCallId, (await execute(input)).output);
    });
    // The response stays open, as it does while the server awaits browser calls.
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "start-step" });
            controller.enqueue({
              type: "tool-input-available",
              toolCallId: "experiment-call",
              toolName: "createExperiment",
              input: request,
            });
            controller.enqueue({
              type: "tool-input-available",
              toolCallId: "read-call",
              toolName: getLatestNetDefinitionToolName,
              input: {},
            });
          },
        }),
    );
    renderTestPanel({
      aiAssistant: {
        transport: { reconnectToStream: async () => null, sendMessages },
        inBandBrowserTools: {
          has: (toolName) =>
            toolName === "createExperiment" ||
            toolName === getLatestNetDefinitionToolName,
          run,
        },
      },
      initialMessage: "Run an experiment, then read the net",
      experimentHost: { runExperiment },
    });

    await waitFor(() => expect(runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    await waitFor(() => expect(outputs.has("read-call")).toBe(true));
    expect(runExperiment).toHaveBeenCalledOnce();
    expect(outputs.has("experiment-call")).toBe(false);

    await act(async () => completion.resolve(result));
    await waitFor(() => expect(outputs.get("experiment-call")).toEqual(result));
  });

  test("a HASH experiment run by a host tool also yields the document lane once started", async () => {
    const completion = Promise.withResolvers<PetrinautExperimentResult>();
    const runExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
      () => completion.promise,
    );
    const outputs = new Map<string, unknown>();
    const run = vi.fn<
      NonNullable<PetrinautAiAssistant["inBandBrowserTools"]>["run"]
    >(async ({ toolCallId, input }, execute) => {
      outputs.set(toolCallId, (await execute(input)).output);
    });
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "start-step" });
            controller.enqueue({
              type: "tool-input-available",
              dynamic: true,
              toolCallId: "experiment-call",
              toolName: "petrinaut_create_experiment",
              input: { editor_id: hashProcessEditorId, ...request },
            });
            controller.enqueue({
              type: "tool-input-available",
              toolCallId: "read-call",
              toolName: getLatestNetDefinitionToolName,
              input: {},
            });
          },
        }),
    );
    renderTestPanel({
      aiAssistant: {
        transport: { reconnectToStream: async () => null, sendMessages },
        automaticTools: hashPetrinautHostTools,
        inBandBrowserTools: {
          has: (toolName) =>
            toolName === "petrinaut_create_experiment" ||
            toolName === getLatestNetDefinitionToolName,
          run,
        },
      },
      initialMessage: "Run an experiment, then read the net",
      experimentHost: { runExperiment },
    });

    await waitFor(() => expect(runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    await waitFor(() => expect(outputs.has("read-call")).toBe(true));
    expect(runExperiment).toHaveBeenCalledOnce();
    expect(outputs.has("experiment-call")).toBe(false);

    await act(async () => completion.resolve(result));
    await waitFor(() => expect(outputs.get("experiment-call")).toEqual(result));
  });

  test("marks the composer while a HASH experiment's host tool runs", async () => {
    const completion = Promise.withResolvers<PetrinautExperimentResult>();
    const runExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
      () => completion.promise,
    );
    const outputs = new Map<string, unknown>();
    const run = vi.fn<
      NonNullable<PetrinautAiAssistant["inBandBrowserTools"]>["run"]
    >(async ({ toolCallId, input }, execute) => {
      outputs.set(toolCallId, (await execute(input)).output);
    });
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(
      async () =>
        new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({ type: "start-step" });
            controller.enqueue({
              type: "tool-input-available",
              dynamic: true,
              toolCallId: "experiment-call",
              toolName: "petrinaut_create_experiment",
              input: { editor_id: hashProcessEditorId, ...request },
            });
          },
        }),
    );
    renderTestPanel({
      aiAssistant: {
        transport: { reconnectToStream: async () => null, sendMessages },
        automaticTools: hashPetrinautHostTools,
        inBandBrowserTools: {
          has: (toolName) => toolName === "petrinaut_create_experiment",
          run,
        },
      },
      initialMessage: "Run an experiment",
      experimentHost: { runExperiment },
    });

    await waitFor(() => expect(runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    await screen.findByText("Experiment running");

    await act(async () => completion.resolve(result));
    await waitFor(() => expect(outputs.get("experiment-call")).toEqual(result));
    await waitFor(() =>
      expect(screen.queryByText("Experiment running")).toBeNull(),
    );
  });

  test("cancels browser computation through the experiment card", async () => {
    const createExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
      (input, options) =>
        new Promise((resolve) => {
          options?.onProgress?.({
            experimentId: "experiment-1",
            name: input.name,
            phase: "running",
            runsCompleted: 0,
            runsTarget: 8,
          });
          options?.signal?.addEventListener("abort", () =>
            resolve({
              ...result,
              status: "cancelled",
              runsCompleted: 0,
              metrics: [],
            }),
          );
        }),
    );
    const { transport } = createTransport();
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Run an experiment",
      experimentHost: { runExperiment: createExperiment },
    });
    const card = await screen.findByRole("region", {
      name: "Experiment: Chat experiment",
    });
    await waitFor(() => expect(createExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(within(card).getByText("Cancelled")).not.toBeNull(),
    );
    expect(createExperiment.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  test("shows observed experiment requests without claiming local execution", async () => {
    const runExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>();
    const { transport, sendMessages } = createTransport();
    renderTestPanel({
      aiAssistant: {
        transport,
        followMessages: { canReplace: () => true },
        messages: [
          {
            id: "observed-experiment",
            role: "assistant",
            parts: [
              {
                type: "tool-createExperiment",
                toolCallId: "observed-call",
                state: "input-available",
                input: request,
              },
            ],
          },
        ],
      },
      experimentHost: { runExperiment },
    });
    const card = await screen.findByRole("region", {
      name: "Experiment: Chat experiment",
    });
    await act(async () => {});
    expect(within(card).getByText("Not running")).not.toBeNull();
    expect(within(card).queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(card.getAttribute("aria-busy")).toBe("false");
    expect(runExperiment).not.toHaveBeenCalled();
    expect(sendMessages).not.toHaveBeenCalled();
  });

  test("allows cancellation during validation before the host reports progress", async () => {
    const completion = Promise.withResolvers<PetrinautExperimentResult>();
    const runExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
      (_input, options) => {
        options?.signal?.addEventListener("abort", () =>
          completion.resolve({
            ...result,
            status: "cancelled",
            experimentId: null,
            runsCompleted: 0,
            metrics: [],
          }),
        );
        return completion.promise;
      },
    );
    const { transport } = createTransport();
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Run",
      experimentHost: { runExperiment },
    });
    const card = await screen.findByRole("region", {
      name: "Experiment: Chat experiment",
    });
    await waitFor(() =>
      expect(within(card).getByText("Validating")).not.toBeNull(),
    );
    await waitFor(() => expect(runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(within(card).getByText("Cancelled")).not.toBeNull(),
    );
    expect(runExperiment.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  test("clears active experiment indicators if the host rejects", async () => {
    const completion = Promise.withResolvers<PetrinautExperimentResult>();
    const runExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>(
      () => completion.promise,
    );
    const { transport } = createTransport();
    renderTestPanel({
      aiAssistant: { transport },
      initialMessage: "Run",
      experimentHost: { runExperiment },
    });
    const card = await screen.findByRole("region", {
      name: "Experiment: Chat experiment",
    });
    await waitFor(() =>
      expect(within(card).getByText("Validating")).not.toBeNull(),
    );
    await waitFor(() => expect(runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    await act(async () => completion.reject(new Error("Host failed")));
    await waitFor(() => expect(card.getAttribute("aria-busy")).toBe("false"));
    expect(within(card).queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  test("ignores a late experiment from a replaced conversation with the same tool ID", async () => {
    const previous = Promise.withResolvers<PetrinautExperimentResult>();
    const current = Promise.withResolvers<PetrinautExperimentResult>();
    const createExperiment = vi.fn<PetrinautExperimentHost["runExperiment"]>();
    createExperiment.mockImplementationOnce(() => previous.promise);
    createExperiment.mockImplementationOnce((input, options) => {
      options?.onProgress?.({
        experimentId: "experiment-2",
        name: input.name,
        phase: "running",
        runsCompleted: 3,
        runsTarget: 8,
      });
      options?.signal?.addEventListener("abort", () =>
        current.resolve({
          ...result,
          experimentId: "experiment-2",
          name: input.name,
          status: "cancelled",
          runsCompleted: 3,
          metrics: [],
        }),
      );
      return current.promise;
    });
    const sendMessages = vi.fn<PetrinautAiTransport["sendMessages"]>(async () =>
      streamChunks(textChunks("result", "Result received")),
    );
    const config = (conversationId: string): PetrinautAiAssistant => ({
      conversationId,
      transport: { reconnectToStream: async () => null, sendMessages },
      messages: [
        {
          id: `${conversationId}-request`,
          role: "assistant",
          parts: [
            {
              type: "tool-createExperiment",
              toolCallId: "reused-experiment-call",
              state: "input-available",
              input: { ...request, name: conversationId },
            },
          ],
        },
      ],
    });
    const { rerenderPanel } = renderTestPanel({
      aiAssistant: config("Previous experiment"),
      experimentHost: { runExperiment: createExperiment },
    });
    await waitFor(() => expect(createExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    rerenderPanel(config("Current experiment"));
    await waitFor(() => expect(createExperiment).toHaveBeenCalledTimes(2), {
      timeout: checkedRunStartTimeout,
    });
    expect(createExperiment.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    const card = await screen.findByRole("region", {
      name: "Experiment: Current experiment",
    });

    await act(async () => {
      createExperiment.mock.calls[0]?.[1]?.onProgress?.({
        experimentId: "experiment-1",
        name: "Previous experiment",
        phase: "running",
        runsCompleted: 7,
        runsTarget: 8,
      });
      previous.resolve({ ...result, name: "Previous experiment" });
      await previous.promise;
    });
    expect(within(card).getByText("3 of 8 runs")).not.toBeNull();
    expect(within(card).queryByText("Finished")).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Experiment: Previous experiment" }),
    ).toBeNull();
    expect(sendMessages).not.toHaveBeenCalled();

    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(createExperiment.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    await waitFor(() =>
      expect(within(card).getByText("Cancelled")).not.toBeNull(),
    );
    await waitFor(() => expect(sendMessages).toHaveBeenCalledOnce());
  });
});

describe("AiAssistantPanel Markdown renderer", () => {
  test("starts loading the Markdown renderer when the panel first opens, not while it is closed", () => {
    vi.mocked(preloadMarkdown).mockClear();
    const aiAssistant: PetrinautAiAssistant = {
      transport: {
        reconnectToStream: () => Promise.resolve(null),
        sendMessages: vi.fn(),
      },
    };
    const closed = { ...editorContextValue, isAiAssistantOpen: false };
    const rendered = renderTestPanel({ aiAssistant, editorContext: closed });
    expect(preloadMarkdown).not.toHaveBeenCalled();

    rendered.rerenderPanel(aiAssistant, editorContextValue);
    expect(preloadMarkdown).toHaveBeenCalledOnce();
  });
});
