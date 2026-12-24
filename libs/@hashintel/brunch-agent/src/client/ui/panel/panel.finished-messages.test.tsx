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

import {
  brunchSignals,
  browserExecutedToolNames,
  ledgerCommentsMessage,
} from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { NotificationsProvider } from "@hashintel/petrinaut/react";

import {
  focusComposerAtEnd,
  readComposerText,
  replaceComposerText,
  typeInComposer,
} from "../../../testing/composer-field";
import { openSession } from "../../flue/open-session";
import { definePetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";
import { approvalOptionsFor } from "../../tools/approval-policy";
import { VoiceMediationHistory } from "../../voice/history/voice-mediation-history";
import { createBrunchMutationApprovalCoordinator } from "../cards/brunch-mutation-approval";
import { preloadMarkdown } from "../chat/markdown";
import { showLedgerComments } from "../ledger/comment-messages";
import { createTestEditorApi } from "../testing/create-test-editor-api";
import { createBrowserCallFetch } from "../testing/fake-flue-server";
import { TestAssistantPanel } from "../testing/test-assistant-panel";
import { createEditorBrowserCalls } from "./editor-browser-calls";
import { BrunchPanel } from "./panel";

import type { PetrinautAiComposerControlContext } from "../../hosts/petrinaut/composer-control";
import type {
  BrunchComposerHandle,
  BrunchPanelConfig,
  BrunchPanelSession,
} from "./petrinaut";
import type { FlueConversationState } from "@flue/sdk";

// Installed before `react-dom` loads, so React reports each commit to it.
const renders = await vi.hoisted(async () =>
  (await import("../testing/render-counter")).installRenderCounter(),
);

const flue = await vi.hoisted(async () =>
  (await import("../testing/fake-flue-server")).createFakeFlueServer(),
);

vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { url: string; fetch?: typeof fetch }) =>
    flue.createFlueClient(options),
}));

vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("../testing/test-assistant-panel")).assistantPanelMocks,
}));

vi.mock("./temporary-editor-compat", () => ({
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

const teardown: (() => void)[] = [];

afterEach(() => {
  cleanup();
  for (const end of teardown.splice(0).reverse()) end();
  flue.reset();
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
const shell = "PanelContents";
/** The part of the shell that reads the composer's text, so renders on a keystroke. */
const composerSide = "DockedComposer";
/** The reply that streams after the finished conversation. */
const lateReplyId = "late-reply";

const conversationId = "finished-messages";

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

type RecordMessage = FlueConversationState["messages"][number];
type RecordParts = RecordMessage["parts"];

const userTurn = (
  id: string,
  submissionId: string,
  text: string,
): RecordMessage => ({
  id,
  role: "user",
  purpose: "user",
  display: "visible",
  submissionId,
  parts: [{ type: "text", text, state: "done" }],
});

const reply = (
  id: string,
  submissionId: string,
  parts: RecordParts,
): RecordMessage => ({
  id,
  role: "assistant",
  purpose: "assistant",
  display: "visible",
  submissionId,
  parts,
});

/** A turn of Ledger comments as the server records it: the comment signal. */
const commentSignal = (
  id: string,
  submissionId: string,
  body: string,
): RecordMessage => ({
  id,
  role: "system",
  purpose: "dispatch",
  display: "diagnostic",
  submissionId,
  signal: { tagName: brunchSignals.ledgerComments },
  parts: [{ type: "text", text: body, state: "done" }],
});

const commentsBody = ledgerCommentsMessage([
  { id: "n1", records: ["e1"], text: "There are two crews." },
]).body;

/**
 * A finished conversation of 23 messages as the server records it: a turn
 * spoken in Voice (its spoken reply is the Voice history's), nine typed
 * turns (four answers with tool calls, one with a tool the transcript hides,
 * one with reasoning and a call the person answered), and a turn of Ledger
 * comments. Each turn is its own settled submission.
 */
const finishedRecord = () => {
  const typed = Array.from({ length: 9 }, (_, index) => [
    userTurn(`user-${index}`, `typed-${index}`, `Question ${index}`),
    reply(`answer-${index}`, `typed-${index}`, [
      ...(index === 3 ? [finishedReasoning] : []),
      ...(index % 2 === 1 ? [readCall(`read-${index}`)] : []),
      ...(index === 3 ? [answeredLayoutCall(`layout-${index}`)] : []),
      ...(index === 5 ? [hiddenCall(`hidden-${index}`)] : []),
      { type: "text", state: "done", text: `Answer ${index}` },
    ]),
  ]).flat();
  const messages = [
    userTurn("voice-turn", "submission-voice", "Spoken question"),
    ...typed,
    commentSignal("ledger-comments", "ledger", commentsBody),
    reply("answer-ledger", "ledger", [
      { type: "text", state: "done", text: "Noted the crews." },
    ]),
  ];
  const settlements = [
    ...new Set(messages.flatMap(({ submissionId }) => submissionId ?? [])),
  ].map((submissionId) => ({ submissionId, outcome: "completed" as const }));
  return { messages, settlements };
};

const finishedMessageIds = finishedRecord().messages.map(({ id }) => id);

/** The ids the thread shows for the finished conversation, the spoken reply included. */
const finishedIds = [...finishedMessageIds, "voice-reply:voice-turn"];

/** The finished conversation's written answers, each with its actions. */
const finishedAnswerIds = finishedRecord()
  .messages.filter(({ role }) => role === "assistant")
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

/**
 * Opens a real page session on the in-memory Flue server and mounts the
 * actual BrunchPanel on it, with the assistant configuration the test gives.
 * The session gets what the panel consumes, as the provider builds it.
 */
const mountPanel = async (
  assistantFor: (session: BrunchPanelSession) => BrunchPanelConfig,
) => {
  const handle = createJsonDocHandle({ id: conversationId, initial: emptyNet });
  const instance = createPetrinaut({ document: handle });
  teardown.push(() => instance.dispose());
  const api = createTestEditorApi(instance);
  const browser = createBrowserCallFetch(() => undefined);
  const editorCalls = createEditorBrowserCalls({
    editor: { api, editRefusal: () => null },
    handle,
    automaticTools: () => [hiddenTool],
  });
  teardown.push(() => editorCalls.dispose());
  const failures: unknown[] = [];
  let composer: BrunchComposerHandle | null = null;
  const pageSession = await openSession({
    connection: {
      actorKey: "finished-owner",
      chatEndpoint: "/agents/petrinaut",
      fetch: () => browser.fetch,
    },
    binding: { conversationId, documentId: conversationId },
    tools: {
      clientToolNames: browserExecutedToolNames,
      dynamicClientToolNames: browserExecutedToolNames,
    },
    editor: {
      metadataFor: () => undefined,
      prepareInput: () => {},
      acceptsRevision: () => true,
      forgetCall: () => {},
      execute: editorCalls.execute,
    },
    approvals: {
      createCoordinator: createBrunchMutationApprovalCoordinator,
      optionsFor: approvalOptionsFor,
      // No call of this conversation runs on this page.
      admissionFor: () => async () => ({ admitted: true }),
    },
    restoreDraft: (text) => composer?.setText(composer.getText() || text),
    report: (error) => failures.push(error),
  });
  teardown.push(() => pageSession.end());
  const session: BrunchPanelSession = {
    source: pageSession.source,
    ownCalls: pageSession.ownCalls,
    experiments: editorCalls.experiments,
    send: pageSession.send,
    registerComposer: (next) => {
      composer = next;
      return () => {
        if (composer === next) composer = null;
      };
    },
  };
  const url = flue.clients.at(-1)?.url;
  if (url === undefined) throw new Error("The session built no Flue client.");
  const panelFor = (config: BrunchPanelConfig) => (
    <NotificationsProvider>
      <TestAssistantPanel>
        <BrunchPanel config={{ conversationId, ...config }} api={api} />
      </TestAssistantPanel>
    </NotificationsProvider>
  );
  const rendered = render(panelFor(assistantFor(session)));
  return {
    session,
    failures,
    /** Shows `state` as the conversation's record, as the server publishes it. */
    publish: (state: Omit<FlueConversationState, "conversationId">) =>
      act(async () => {
        flue.publish(url, { conversationId, ...state });
      }),
    rerenderPanel: (config: BrunchPanelConfig) =>
      rendered.rerender(panelFor(config)),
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

/** The page's id of its `index`th send, as its delivery key carries it. */
const sentMessageId = (index: number) => {
  const key = flue.sends[index]?.idempotencyKey;
  if (key === undefined) throw new Error(`No send ${index} reached Flue.`);
  return key.replace(/^ai-sdk:user:/u, "");
};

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
  const finished = finishedRecord();
  flue.holdHistory();
  const panel = await mountPanel((session) => ({
    session,
    automaticTools: [hiddenTool],
    mapMessagesForDisplay: (messages) =>
      voice.getSnapshot()(showLedgerComments(messages)),
  }));
  await panel.publish(finished);
  act(() => flue.releaseHistory());

  await waitFor(() => expect(screen.getByText("Spoken reply")).not.toBeNull());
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
  // reply streams. The server records each new state of the conversation;
  // the finished turns keep their records.
  await replaceComposerText(textbox(), "Go on");
  renders.reset();
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(screen.getByText("Go on")).not.toBeNull());
  await waitFor(() => expect(flue.sends).toHaveLength(1));
  const goOn = userTurn(sentMessageId(0), "submission-1", "Go on");
  const publishReply = (text: string, settled: boolean) =>
    panel.publish({
      messages: [
        ...finished.messages,
        goOn,
        reply(lateReplyId, "submission-1", [
          { type: "text", text, state: settled ? "done" : "streaming" },
        ]),
      ],
      settlements: [
        ...finished.settlements,
        ...(settled
          ? [{ submissionId: "submission-1", outcome: "completed" as const }]
          : []),
      ],
    });
  const streamText = async (text: string) => {
    await publishReply(text, false);
    await waitFor(() =>
      expect(screen.getByText(text, { exact: true })).not.toBeNull(),
    );
  };

  await streamText("Streaming");
  await replaceComposerText(textbox(), "N");
  await streamText("Streaming one");
  await replaceComposerText(textbox(), "Ne");
  await streamText("Streaming one two");
  await publishReply("Streaming one two", true);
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
  expect(panel.failures).toEqual([]);
});

test("a change of the tools the transcript hides draws finished messages again", async () => {
  renders.watch([...hostPieces, ...replyParts], finishedIds);
  const finished = finishedRecord();
  let assistant: BrunchPanelConfig | undefined;
  flue.holdHistory();
  const panel = await mountPanel((session) => {
    assistant = { session, automaticTools: [hiddenTool] };
    return assistant;
  });
  if (assistant === undefined) throw new Error("The panel took no assistant.");
  await panel.publish(finished);
  act(() => flue.releaseHistory());
  const activityOfAnswer5 = async () => {
    const answer = (await screen.findByText("Answer 5")).closest<HTMLElement>(
      '[data-role="assistant"]',
    );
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

/** The text a message's bubble shows. */
const bubbleText = (messageId: string) => {
  const row = document.querySelector(
    `[data-role="user"][data-message-id="${messageId}"]`,
  );
  const bubble = row?.querySelector("[data-user-bubble]");
  if (bubble == null) throw new Error(`No user bubble draws ${messageId}.`);
  return bubble.textContent;
};

const longQuote = `The first line of the passage,
   which goes on over a second line and then a third that runs long enough to need shortening beside the comment`;

test("a turn of Ledger comments shows its comments with short quotes, as sent and as recorded; the same JSON typed stays as typed", async () => {
  const comments = ledgerCommentsMessage([
    { id: "n1", records: ["e1"], text: "Use nine agents", quote: longQuote },
    { id: "n2", records: ["e2"], text: "Keep the queue" },
  ]).body;
  const contexts: PetrinautAiComposerControlContext[] = [];
  const panel = await mountPanel((session) => ({
    session,
    mapMessagesForDisplay: showLedgerComments,
    renderComposerControl: (context) => {
      contexts.push(context);
      return null;
    },
  }));
  await panel.publish({ messages: [], settlements: [] });
  const shown = [
    "Comments on the Ledger",
    "“The first line of the passage, which goes on over a second line and then a third that runs long enough to need shortenin…” — Use nine agents",
    "Keep the queue",
  ];

  // The host's turn, as the Ledger's comment bar sends it.
  let sent: Promise<unknown> | undefined;
  act(() => {
    sent = contexts.at(-1)?.submitText({
      id: "comments-turn",
      text: comments,
      ledgerComments: true,
    });
  });
  await waitFor(() => expect(flue.sends).toHaveLength(1));
  await act(() => sent);
  // Shown with its comments while the record does not hold it yet.
  expect(bubbleText("comments-turn")).toBe(shown.join("\n"));
  // The server and the host's controls have the comments as they were sent.
  const signalSent = flue.sends[0]?.message as
    | { kind?: string; tagName?: string; body?: string }
    | undefined;
  expect(signalSent).toMatchObject({
    kind: "signal",
    tagName: brunchSignals.ledgerComments,
  });
  // The signal carries the comments whole, quote and all, not the shown text.
  expect(JSON.parse(signalSent?.body ?? "null")).toEqual(JSON.parse(comments));
  const hostCopy = (messageId: string) =>
    contexts.at(-1)?.messages.find(({ id }) => id === messageId);
  expect(hostCopy("comments-turn")?.parts).toEqual([
    { type: "text", text: comments },
  ]);

  // As the record holds it, then settled with a reply.
  const signal = commentSignal("comments-turn", "submission-1", comments);
  await panel.publish({ messages: [signal], settlements: [] });
  expect(bubbleText("comments-turn")).toBe(shown.join("\n"));
  const settledReply = reply("comments-reply", "submission-1", [
    { type: "text", state: "done", text: "Noted." },
  ]);
  renders.watch(threadRows, ["comments-turn"]);
  await panel.publish({
    messages: [signal, settledReply],
    settlements: [{ submissionId: "submission-1", outcome: "completed" }],
  });
  await screen.findByText("Noted.");
  expect(
    renders.rendersOf("UserMessage", "comments-turn"),
    "The recorded comments turn drew again when only its reply changed.",
  ).toBe(0);
  expect(hostCopy("comments-turn")?.parts).toEqual([
    { type: "text", text: comments, state: "done" },
  ]);

  // The same JSON typed by the person is their words, shown as they wrote them.
  await replaceComposerText(textbox(), comments);
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(flue.sends).toHaveLength(2));
  const typedId = sentMessageId(1);
  await waitFor(() => expect(bubbleText(typedId)).toBe(comments));
  expect(flue.sends[1]?.message).not.toMatchObject({ kind: "signal" });
  await panel.publish({
    messages: [
      signal,
      settledReply,
      userTurn(typedId, "submission-2", comments),
    ],
    // Settled, so the runtime draws no placeholder for a running reply.
    settlements: [
      { submissionId: "submission-1", outcome: "completed" },
      { submissionId: "submission-2", outcome: "completed" },
    ],
  });
  expect(bubbleText(typedId)).toBe(comments);
  // The thread shows exactly the session's messages: no row of its own.
  expect(
    [...document.querySelectorAll("[data-message-id]")].map((row) =>
      row.getAttribute("data-message-id"),
    ),
  ).toEqual(panel.session.source.getView().messages.map(({ id }) => id));
  expect(panel.failures).toEqual([]);
});
