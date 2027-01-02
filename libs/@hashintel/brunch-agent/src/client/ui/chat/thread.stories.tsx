import { ThreadPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import { action, type Story, type StoryDefault } from "@lunelson/aesop";
import { useEffect, useRef, useState } from "react";

import { brunchTools, netReaderToolNames } from "@hashintel/brunch-agent";

import { source, type SettableSource } from "../../thread/testing/source";
import { useBrunchMutationApprovalTools } from "../cards/brunch-mutation-approval";
import { resolveBrunchToolPresentation } from "../cards/brunch-tool-presentation";
import { InteractiveToolsContext } from "../cards/interactive-tools/toolkit";
import {
  ToolCallRow,
  ToolCallRowSettingsContext,
} from "../cards/tool-call-row";
import { useAnswerDock } from "../panel/answer-dock";
import { useBrunchThreadRuntime } from "../panel/brunch-thread-runtime";
import { ThreadRuntimeProvider } from "../thread-runtime";
import { Composer } from "./composer";
import { MarkdownCodeHighlightingContext } from "./markdown/markdown-code-block";
import { Thread } from "./thread";

import type { BrunchHostSave } from "../../hosts/hash/hash-petrinaut-save";
import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";
import type {
  ThreadActions,
  ThreadView,
  ViewAssistantMessage,
  ViewMessage,
  ViewMessagePart,
} from "../../thread/view";
import type { ComposerFieldHandle } from "./composer/rich-text-field";

const actions: ThreadActions = {
  send: action("send"),
  stop: action("stop"),
  respondToApproval: action("respondToApproval"),
  retrySend: action("retrySend"),
  reconnect: action("reconnect"),
  dismissNotice: action("dismissNotice"),
};

const atRest: Omit<ThreadView, "messages"> = {
  isRunning: false,
  stopPending: false,
  mayStop: false,
  calls: {},
  outOfDate: false,
  notice: undefined,
};
const ownTurn = { ...atRest, isRunning: true, mayStop: true };

const said = (id: string, text: string): ViewMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});
const reply = (
  id: string,
  parts: readonly ViewMessagePart[],
  status: ViewAssistantMessage["status"] = { type: "complete" },
): ViewAssistantMessage => ({
  id,
  role: "assistant",
  status,
  parts: [{ type: "step-start" }, ...parts],
});
const text = (words: string, state: "streaming" | "done" = "done") =>
  ({ type: "text", text: words, state }) as const;
const call = (
  toolCallId: string,
  toolName: string,
  rest: Partial<Extract<ViewMessagePart, { type: "dynamic-tool" }>> = {},
) =>
  ({
    type: "dynamic-tool",
    toolName,
    toolCallId,
    state: "input-available",
    input: {},
    ...rest,
  }) as ViewMessagePart;

const answerMarkdown = [
  "Here is the clinic as a Petri net so far.",
  "| Place | Tokens | Holds |\n| --- | ---: | --- |\n| Waiting | 3 | Patients checked in |\n| Free clinicians | 2 | Clinicians ready |\n| In visit | 0 | Visits running |",
  "A visit starts only when both are free:\n\n```ts\nconst canCall = (waiting: number, free: number): boolean =>\n  waiting > 0 && free > 0;\n```",
  "```mermaid\nflowchart TD\n  Arrive --> Waiting\n  Waiting --> Call\n  Free[Free clinicians] --> Call\n  Call --> Visit\n  Visit --> Finish\n  Finish --> Free\n```",
  "Shall I add urgent patients next?",
].join("\n\n");

const emptyThread: ThreadView = { ...atRest, messages: [] };
const asked = said("user-1", "Model the clinic's waiting room.");

const save = call("save-1", brunchTools.appSaveNet, {
  input: { documentId: "net-1" },
});
const savingTurn = (
  part: ViewMessagePart,
  calls: ThreadView["calls"],
  ended = false,
): ThreadView => ({
  ...(ended ? atRest : ownTurn),
  calls,
  messages: [
    said("user-1", "Save the net."),
    reply("assistant-1", [part], { type: ended ? "complete" : "running" }),
  ],
});

/** A net never saved, which Brunch's save card reads; nothing here saves. */
const hostSave: BrunchHostSave = {
  read: () => ({ title: "Bakery", lastSavedTime: null, refusal: null }),
  save: () => Promise.reject(new Error("The sandbox runs no save.")),
};

const offerTurn: PetrinautAiMessage[] = [
  {
    id: "user-1",
    role: "user",
    parts: [{ type: "text", text: "Model the front desk." }],
  },
  {
    id: "assistant-1",
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "text", text: "Two things first.", state: "done" },
      {
        type: "dynamic-tool",
        toolName: brunchTools.offerAnswers,
        toolCallId: "offer-1",
        state: "input-available",
        input: {
          questions: [
            {
              kind: "choose",
              label: "Check-in",
              text: "How do patients check in?",
              options: [
                { label: "At the desk" },
                {
                  label: "At a kiosk",
                  value: "Patients check themselves in at a kiosk.",
                },
              ],
            },
            {
              kind: "values",
              label: "Desks",
              text: "How many desks are open?",
              fields: [{ label: "Desks" }],
            },
          ],
        },
      },
    ],
  },
];

const noOffer: readonly PetrinautAiMessage[] = [];

/**
 * The thread, its answer dock and composer as the panel composes them: the
 * host's approval tools, Brunch's row for every other call, and highlighted
 * code. Every named export of this file is a story, so this stays private.
 */
const Chat = ({
  source: threadSource,
  offer = noOffer,
}: {
  readonly source: SettableSource;
  readonly offer?: readonly PetrinautAiMessage[];
}) => {
  const interactiveTools = useBrunchMutationApprovalTools(hostSave);
  const threadRuntime = useBrunchThreadRuntime({ interactiveTools });
  return (
    <ThreadRuntimeProvider source={threadSource} {...threadRuntime}>
      <InteractiveToolsContext value={interactiveTools}>
        <ToolCallRowSettingsContext
          value={{ resolveToolPresentation: resolveBrunchToolPresentation }}
        >
          <MarkdownCodeHighlightingContext value>
            <ThreadPrimitive.Root asChild>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  height: "100vh",
                  maxWidth: 560,
                  padding: 12,
                }}
              >
                <Thread ToolFallback={ToolCallRow} />
                <DockedComposer offer={offer} />
              </div>
            </ThreadPrimitive.Root>
          </MarkdownCodeHighlightingContext>
        </ToolCallRowSettingsContext>
      </InteractiveToolsContext>
    </ThreadRuntimeProvider>
  );
};

const DockedComposer = ({
  offer,
}: {
  readonly offer: readonly PetrinautAiMessage[];
}) => {
  const inputRef = useRef<ComposerFieldHandle>(null);
  const aui = useAui();
  const input = useAuiState((state) => state.composer.text);
  const dock = useAnswerDock({
    messages: offer,
    enabled: true,
    input,
    inputRef,
    onInputChange: (value) => aui.composer().setText(value),
    onSend: (answer) => actions.send({ text: answer }),
  });
  return (
    <>
      {dock?.dock}
      <Composer inputRef={inputRef} textEntry takeover={dock} />
    </>
  );
};

type Frames = readonly (readonly [after: number, view: ThreadView])[];

/**
 * A source whose actions play frames onto it, each `after` milliseconds past
 * the one before, a first at 0 at once. A new play, or the story unmounting,
 * cancels the rest.
 */
const useScripted = (
  initial: ThreadView,
  script: (
    play: (frames: Frames) => void,
    current: () => ThreadView,
  ) => Partial<ThreadActions>,
) => {
  const [scripted] = useState(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const cancel = () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    };
    const play = (frames: Frames) => {
      cancel();
      let at = 0;
      for (const [after, view] of frames) {
        at += after;
        if (at === 0) settable.set(view);
        else timers.add(setTimeout(() => settable.set(view), at));
      }
    };
    const settable = source(initial, {
      ...actions,
      ...script(play, () => settable.getView()),
    });
    return { settable, cancel };
  });
  useEffect(() => scripted.cancel, [scripted]);
  return scripted.settable;
};

/** The turn ended where it stood: its reply cancelled with what it had. */
const stoppedAt = (view: ThreadView): ThreadView => ({
  ...view,
  ...atRest,
  messages: view.messages.map((message) =>
    message.role === "assistant" && message.status.type === "running"
      ? {
          ...message,
          status: { type: "incomplete", reason: "cancelled" },
          parts: message.parts.map((part) =>
            part.type === "text" || part.type === "reasoning"
              ? { ...part, state: "done" }
              : part,
          ),
        }
      : message,
  ),
});

/** A send's reply: reasoning, a call, then the answer arriving in pieces. */
const replyFrames = (
  history: readonly ViewMessage[],
  prompt: string,
): Frames => {
  const question = said(`user-${history.length + 1}`, prompt);
  const turn = (
    parts: readonly ViewMessagePart[],
    status: ViewAssistantMessage["status"] = { type: "running" },
  ): ThreadView => ({
    ...ownTurn,
    messages: [
      ...history,
      question,
      reply(`assistant-${history.length + 2}`, parts, status),
    ],
  });
  const thinking = "They want the waiting room. Read the outline first.";
  const reasoned = {
    type: "reasoning",
    text: thinking,
    state: "done",
  } as const;
  const outline = (rest: Parameters<typeof call>[2]) =>
    call("read-1", netReaderToolNames.outline, rest);
  const read = outline({
    state: "output-available",
    output: "Places: Waiting, Free clinicians",
  });
  const answerSoFar = (share: number) =>
    text(answerMarkdown.slice(0, answerMarkdown.length * share), "streaming");
  return [
    [0, { ...ownTurn, messages: [...history, question] }],
    [600, turn([{ ...reasoned, text: "They want", state: "streaming" }])],
    [600, turn([reasoned, outline({ state: "input-streaming" })])],
    [500, turn([reasoned, outline({})])],
    [700, turn([reasoned, read])],
    ...[0.12, 0.3, 0.5, 0.7, 0.88].map(
      (share) => [500, turn([reasoned, read, answerSoFar(share)])] as const,
    ),
    [
      500,
      {
        ...turn([reasoned, read, text(answerMarkdown)], { type: "complete" }),
        ...atRest,
      },
    ],
  ];
};

const fixed = (messages: readonly ViewMessage[], rest = atRest) =>
  source({ ...rest, messages }, actions);

const emptySource = fixed([]);
const longSource = fixed(
  [
    "Model a walk-in clinic.",
    "Add a second clinician.",
    "Now a lunch break.",
  ].flatMap((question, index) => [
    said(`user-${index}`, question),
    reply(`assistant-${index}`, [text(answerMarkdown)]),
  ]),
);
const finishedSource = fixed([
  asked,
  reply("assistant-1", [text(answerMarkdown)]),
]);
const stoppedSource = fixed([
  asked,
  reply(
    "assistant-1",
    [text("Patients arrive at the front desk, check in, and")],
    {
      type: "incomplete",
      reason: "cancelled",
    },
  ),
]);
const failedSource = fixed([
  asked,
  reply("assistant-1", [], { type: "incomplete", reason: "error" }),
]);
const noReplySource = fixed([
  said("user-1", "Does the net compile now?"),
  reply(
    "assistant-1",
    [
      call("read-1", netReaderToolNames.structure, {
        state: "output-available",
        output: "No errors.",
      }),
    ],
    { type: "complete", noReply: true },
  ),
]);
const callStatesSource = fixed(
  [
    said("user-1", "Read the outline."),
    reply("assistant-1", [
      call("done-1", netReaderToolNames.outline, {
        state: "output-available",
        output: "Places: Waiting",
      }),
      text("Completed."),
    ]),
    said("user-2", "Read the structure, then answer."),
    reply("assistant-2", [
      call("failed-1", netReaderToolNames.structure, {
        state: "output-error",
        errorText: "The net has no structure yet.",
      }),
      call("unanswered-1", netReaderToolNames.outline),
    ]),
    said("user-3", "Save it."),
    reply("assistant-3", [save], { type: "incomplete", reason: "cancelled" }),
    said("user-4", "Read both again."),
    reply(
      "assistant-4",
      [
        call("running-1", netReaderToolNames.outline),
        call("preparing-1", netReaderToolNames.structure, {
          state: "input-streaming",
        }),
      ],
      { type: "running" },
    ),
  ],
  ownTurn,
);
const offerSource = fixed([
  asked,
  reply("assistant-1", [text("Two things first.")]),
]);

export default { title: "Chat / Thread" } satisfies StoryDefault;

export const EmptyThread: Story = () => <Chat source={emptySource} />;

export const LongConversation: Story = () => <Chat source={longSource} />;

export const FinishedReply: Story = () => <Chat source={finishedSource} />;

export const StoppedReply: Story = () => <Chat source={stoppedSource} />;

export const FailedTurn: Story = () => <Chat source={failedSource} />;

export const NoReply: Story = () => <Chat source={noReplySource} />;

export const CallStatesAndEndings: Story = () => (
  <Chat source={callStatesSource} />
);

export const OfferedAnswersDock: Story = () => (
  <Chat source={offerSource} offer={offerTurn} />
);

/** Brunch's save card: Allow plays the call on to its result; Deny ends it. */
export const SaveApprovalFlow: Story = () => {
  const scripted = useScripted(
    savingTurn(save, {
      "save-1": {
        status: "awaiting-consent",
        approval: { options: ["allow-once", "reject-once"] },
      },
    }),
    (play) => ({
      respondToApproval: (response) => {
        actions.respondToApproval(response);
        if (response.kind === "reject-once") {
          return play([
            [
              0,
              savingTurn(
                save,
                { "save-1": { status: "ended", approved: false } },
                true,
              ),
            ],
          ]);
        }
        const saved = {
          status: "saved",
          decisionTime: null,
          title: "Bakery",
          stillDirty: false,
        };
        play([
          [
            0,
            savingTurn(save, {
              "save-1": { status: "waiting", approved: true },
            }),
          ],
          [
            300,
            savingTurn(save, {
              "save-1": { status: "running", approved: true },
            }),
          ],
          [
            300,
            savingTurn(
              {
                ...save,
                state: "output-available",
                output: saved,
              } as ViewMessagePart,
              { "save-1": { status: "done", approved: true } },
              true,
            ),
          ],
        ]);
      },
    }),
  );
  return <Chat source={scripted} />;
};

/** Send streams a reply; Stop is pending for one frame, then ends it. */
export const StreamedReplyAndStop: Story = () => {
  const scripted = useScripted(emptyThread, (play, current) => ({
    send: (message) => {
      actions.send(message);
      if (!current().isRunning)
        play(replyFrames(current().messages, message.text));
    },
    stop: () => {
      actions.stop();
      const view = current();
      play([
        [0, { ...view, stopPending: true }],
        [600, stoppedAt(view)],
      ]);
    },
  }));
  return <Chat source={scripted} />;
};
