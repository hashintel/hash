/**
 * @vitest-environment jsdom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { z } from "zod";

import { ledgerCommentsMessage } from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { NotificationsProvider } from "@hashintel/petrinaut/react";

import { VoiceMediationHistory } from "../../client/voice/history/voice-mediation-history";
import { showLedgerComments } from "../ledger/brunch-ledger-comment-messages";
import {
  focusComposerAtEnd,
  readComposerText,
  replaceComposerText,
  typeInComposer,
} from "../testing/composer-field";
import { AiAssistantPanel } from "./ai-assistant-panel";
import { preloadMarkdown } from "./ai-assistant-panel/ai-assistant-contents/shared/markdown";
import { definePetrinautAiAutomaticTool } from "./ai-automatic-tool";
import { createTestEditorApi } from "./testing/create-test-editor-api";
import { TestAssistantPanel } from "./testing/test-assistant-panel";

import type { PetrinautAiMessage } from "./ai-assistant-panel/types";
import type { PetrinautAiAssistant } from "./petrinaut";
import type { UIMessageChunk } from "ai";

// Installed before `react-dom` loads, so React reports each commit to it.
const renders = await vi.hoisted(async () =>
  (await import("./testing/render-counter")).installRenderCounter(),
);

vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("./testing/test-assistant-panel")).assistantPanelMocks,
}));

vi.mock("../temporary-editor-compat", () => ({
  useTemporaryEditRefusal: () => () => null,
}));

// Replies draw at once once the Markdown renderer has loaded, so a reply
// drawn again counts as a render, not the renderer arriving.
beforeAll(() => preloadMarkdown(undefined));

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

const panelInstances: ReturnType<typeof createPetrinaut>[] = [];

afterEach(() => {
  cleanup();
  for (const instance of panelInstances.splice(0)) instance.dispose();
});

const emptyNet: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  components: [],
  componentInstances: [],
};

/** The components that draw a message, by what draws them. */
const threadRows = ["UserMessage", "AssistantMessage", "SystemMessage"];
const hostPieces = [
  "UserPiece",
  "BeforeAnswerPiece",
  "AfterAnswerPiece",
  "SystemNotePiece",
];
/** A reply's answers, and the work folds, groups, reasoning and calls between them. */
const replyParts = [
  "AnswerFrame",
  "WorkFold",
  "ToolGroup",
  "ReasoningGroup",
  "ReasoningText",
  "ToolCall",
  "ToolCallRow",
  "InteractiveToolCall",
  "AnswerText",
];
const markdown = ["Markdown"];
/** A finished answer's actions, which show whether it is the latest and whether Retry is offered, and its Copy and Retry. */
const answerActions = ["AnswerActions", "CopyAnswer", "RetryAnswer"];
const shell = "AiAssistantContents";
/** The part of the shell that reads the composer's text, so renders on a keystroke. */
const composerSide = "DockedComposer";
/** The reply that streams after the finished conversation. */
const lateReplyId = "late-reply";

const readCall = (toolCallId: string) => ({
  type: "dynamic-tool" as const,
  toolName: "readNet",
  toolCallId,
  state: "output-available" as const,
  input: {},
  output: { title: "Read the net", places: 0 },
});

const hiddenCall = (toolCallId: string) => ({
  type: "dynamic-tool" as const,
  toolName: "recordQuietly",
  toolCallId,
  state: "output-available" as const,
  input: { value: 1 },
  output: { recorded: true },
});

/** Reasoning that finished before its reply's first call. */
const finishedReasoning = {
  type: "reasoning" as const,
  state: "done" as const,
  text: "Checking the layout first.",
};

/** A call the person answered in its widget: auto-layout, allowed. */
const answeredLayoutCall = (toolCallId: string) => ({
  type: "dynamic-tool" as const,
  toolName: "applyAutoLayout",
  toolCallId,
  state: "output-available" as const,
  input: {},
  output: { applied: true, title: "Auto-layout requested" },
});

const hiddenTool = definePetrinautAiAutomaticTool({
  toolName: "recordQuietly",
  visibility: "hidden",
  inputParser: z.object({ value: z.number() }),
  outputParser: z.object({ recorded: z.boolean() }),
  execute: () => ({ recorded: true }),
});

/**
 * A finished conversation of 23 messages: a turn spoken in Voice and its
 * spoken reply, nine typed turns (four answers with tool calls, one with a
 * tool the transcript hides, one with reasoning and a call the person
 * answered), and a turn of Ledger comments.
 */
const finishedMessages = (): PetrinautAiMessage[] => {
  const typed = Array.from({ length: 9 }, (_, index) => [
    {
      id: `user-${index}`,
      role: "user" as const,
      parts: [{ type: "text" as const, text: `Question ${index}` }],
    },
    {
      id: `answer-${index}`,
      role: "assistant" as const,
      parts: [
        ...(index === 3 ? [finishedReasoning] : []),
        ...(index % 2 === 1 ? [readCall(`read-${index}`)] : []),
        ...(index === 3 ? [answeredLayoutCall(`layout-${index}`)] : []),
        ...(index === 5 ? [hiddenCall(`hidden-${index}`)] : []),
        {
          type: "text" as const,
          state: "done" as const,
          text: `Answer ${index}`,
        },
      ],
    },
  ]).flat();
  return [
    {
      id: "voice-turn",
      role: "user",
      parts: [{ type: "text", text: "Spoken question" }],
    },
    ...typed,
    {
      id: "ledger-comments",
      role: "user",
      metadata: { ledgerComments: true },
      parts: [
        {
          type: "text",
          text: ledgerCommentsMessage([
            { id: "n1", records: ["e1"], text: "There are two crews." },
          ]).body,
        },
      ],
    },
    {
      id: "answer-ledger",
      role: "assistant",
      parts: [{ type: "text", state: "done", text: "Noted the crews." }],
    },
  ];
};

/** The ids the thread shows for the finished conversation, the spoken reply included. */
const finishedIds = [
  ...finishedMessages().map(({ id }) => id),
  "voice-reply:voice-turn",
];

/** The finished conversation's written answers, each with its actions. */
const finishedAnswerIds = finishedMessages()
  .filter(({ role }) => role === "assistant")
  .map(({ id }) => id);

/** The latest answer until the late reply writes its first text. */
const previousAnswerId = "answer-ledger";

/** A Voice history holding one admitted spoken turn and its spoken reply. */
const voiceHistoryWithOneTurn = () => {
  const voice = new VoiceMediationHistory("finished-messages");
  voice.begin({ id: "voice-turn", text: "Spoken question" });
  voice.admitted("voice-turn", "submission-voice");
  voice.caption("voice-turn", "reply", { text: "Spoken reply", state: "done" });
  return voice;
};

/** A transport whose one reply streams the chunks the test pushes. */
const controlledTransport = () => {
  let stream: ReadableStreamDefaultController<UIMessageChunk> | undefined;
  const transport: PetrinautAiAssistant["transport"] = {
    reconnectToStream: async () => null,
    sendMessages: async () =>
      new ReadableStream<UIMessageChunk>({
        start(controller) {
          stream = controller;
        },
      }),
  };
  const streaming = () => {
    if (stream === undefined) throw new Error("No reply is streaming yet");
    return stream;
  };
  return {
    transport,
    push: (chunk: UIMessageChunk) => streaming().enqueue(chunk),
    close: () => streaming().close(),
  };
};

const mountPanel = (aiAssistant: PetrinautAiAssistant) => {
  const handle = createJsonDocHandle({
    id: "finished-messages",
    initial: emptyNet,
  });
  const instance = createPetrinaut({ document: handle });
  panelInstances.push(instance);
  const api = createTestEditorApi(instance);
  const panelFor = (assistant: PetrinautAiAssistant) => (
    <NotificationsProvider>
      <TestAssistantPanel>
        <AiAssistantPanel
          aiAssistant={{ documentHandle: handle, ...assistant }}
          api={api}
        />
      </TestAssistantPanel>
    </NotificationsProvider>
  );
  const rendered = render(panelFor(aiAssistant));
  return {
    rerenderPanel: (assistant: PetrinautAiAssistant) =>
      rendered.rerender(panelFor(assistant)),
  };
};

/** Every non-zero count of a finished message's components, by message. */
const finishedRenders = () => {
  const counts: Record<string, Record<string, number>> = {};
  for (const id of finishedIds) {
    for (const component of [
      ...threadRows,
      ...hostPieces,
      ...replyParts,
      ...markdown,
      ...answerActions,
    ]) {
      const count = renders.rendersOf(component, id);
      if (count > 0) (counts[id] ??= {})[component] = count;
    }
  }
  return counts;
};

const textbox = () =>
  screen.getByRole("textbox", {
    name: "Message AI assistant",
  });

test("typing and a streamed reply leave finished messages untouched but for their actions", async () => {
  renders.watch(
    [
      ...threadRows,
      ...hostPieces,
      ...replyParts,
      ...markdown,
      ...answerActions,
      shell,
      composerSide,
    ],
    [...finishedIds, lateReplyId],
  );
  const voice = voiceHistoryWithOneTurn();
  const reply = controlledTransport();
  mountPanel({
    conversationId: "finished-messages",
    messages: finishedMessages(),
    automaticTools: [hiddenTool],
    mapMessagesForDisplay: (messages) =>
      voice.getSnapshot()(showLedgerComments(messages)),
    transport: reply.transport,
  });

  expect(screen.getByText("Spoken reply")).not.toBeNull();
  expect(screen.getByText(/Comments on the Ledger/u)).not.toBeNull();
  for (const [component, messageId] of [
    ["AssistantMessage", "answer-5"],
    ["BeforeAnswerPiece", "answer-5"],
    ["AnswerFrame", "answer-5"],
    ["WorkFold", "answer-5"],
    ["ToolCall", "answer-5"],
    ["ToolCallRow", "answer-5"],
    ["AnswerText", "answer-5"],
    ["Markdown", "answer-5"],
    ["ReasoningGroup", "answer-3"],
    ["ReasoningText", "answer-3"],
    ["InteractiveToolCall", "answer-3"],
    ["AnswerActions", "answer-5"],
    ["UserMessage", "ledger-comments"],
  ] as const) {
    expect(
      renders.rendersOf(component, messageId),
      `The counter saw ${component} draw ${messageId}.`,
    ).toBeGreaterThan(0);
  }
  expect(renders.rendersOf("UserPiece", "voice-turn")).toBeGreaterThan(0);
  expect(renders.rendersOf(shell)).toBeGreaterThan(0);

  renders.reset();
  await focusComposerAtEnd(textbox());
  await typeInComposer(textbox(), "Follo");
  expect(
    await readComposerText(),
    "The five keystrokes reached the composer.",
  ).toBe("Follo");
  expect
    .soft(finishedRenders(), "Typing rendered finished messages.")
    .toEqual({});
  expect.soft(renders.rendersOf(shell), "Typing rendered the shell.").toBe(0);
  expect(
    renders.rendersOf(composerSide),
    "The counter saw the composer render on a keystroke, so the zeros above are real.",
  ).toBeGreaterThan(0);

  // From before Send until the reply's turn settles, with typing while the
  // reply streams.
  await replaceComposerText(textbox(), "Go on");
  renders.reset();
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(screen.getByText("Go on")).not.toBeNull());
  const pushText = async (delta: string, shown: string) => {
    act(() => {
      reply.push({ type: "text-delta", id: "late-text", delta });
    });
    await waitFor(() =>
      expect(screen.getByText(shown, { exact: true })).not.toBeNull(),
    );
  };
  act(() => {
    reply.push({ type: "start", messageId: lateReplyId });
    reply.push({ type: "start-step" });
    reply.push({ type: "text-start", id: "late-text" });
  });

  await pushText("Streaming", "Streaming");
  await replaceComposerText(textbox(), "N");
  await pushText(" one", "Streaming one");
  await replaceComposerText(textbox(), "Ne");
  await pushText(" two", "Streaming one two");
  act(() => {
    reply.push({ type: "text-end", id: "late-text" });
    reply.push({ type: "finish-step" });
    reply.push({ type: "finish" });
    reply.close();
  });
  await waitFor(() =>
    expect(
      screen.getAllByRole("button", { name: "Retry answer" }),
    ).toHaveLength(finishedAnswerIds.length + 1),
  );

  // A finished answer's actions are all that draw again: every answer's Retry
  // when the turn settles and offers it again (withdrawing it when the run
  // starts draws nothing), and the previous answer's actions once more when
  // their "latest" mark moves to the new reply.
  const actionsOnly = Object.fromEntries(
    finishedAnswerIds.map((id) => [
      id,
      id === previousAnswerId
        ? { AnswerActions: 1, RetryAnswer: 1 }
        : { RetryAnswer: 1 },
    ]),
  );
  expect
    .soft(
      finishedRenders(),
      "Streaming to settlement rendered finished messages beyond their actions.",
    )
    .toEqual(actionsOnly);
  expect(
    renders.rendersOf("Markdown", lateReplyId),
    "The counter saw the streaming reply's Markdown render, so the counts above are real.",
  ).toBeGreaterThan(0);
});

test("a change of the tools the transcript hides draws finished messages again", async () => {
  renders.watch([...hostPieces, ...replyParts], finishedIds);
  const assistant: PetrinautAiAssistant = {
    conversationId: "finished-messages",
    messages: finishedMessages(),
    automaticTools: [hiddenTool],
    transport: controlledTransport().transport,
  };
  const panel = mountPanel(assistant);
  const activityOfAnswer5 = async () => {
    const answer = screen
      .getByText("Answer 5")
      .closest<HTMLElement>('[data-role="assistant"]');
    if (answer === null)
      throw new Error("Answer 5 should be in an assistant turn");
    const fold = within(answer).getByRole("button", { name: /^Activity/u });
    if (fold.getAttribute("aria-expanded") === "false") fireEvent.click(fold);
    await waitFor(() =>
      expect(fold.getAttribute("aria-expanded")).toBe("true"),
    );
    return within(answer);
  };
  expect((await activityOfAnswer5()).getByText("Used 1 tool")).not.toBeNull();

  // The same configuration in a new assistant draws nothing again.
  renders.reset();
  panel.rerenderPanel({ ...assistant });
  expect(finishedRenders()).toEqual({});

  panel.rerenderPanel({ ...assistant, automaticTools: [] });
  expect(renders.rendersOf("WorkFold", "answer-5")).toBeGreaterThan(0);
  expect((await activityOfAnswer5()).getByText("Used 2 tools")).not.toBeNull();
});
