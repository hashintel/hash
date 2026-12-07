/**
 * The Brunch chat panel's controller: the conversation's `useChat`, its
 * transport, tool execution, endings, draft and Voice. The panel draws what
 * it returns.
 */

import { useChat } from "@ai-sdk/react";
import {
  generateId,
  getStaticToolName,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithToolCalls,
  type ChatOnToolCallCallback,
  type ChatStatus,
} from "ai";
import {
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { selectionContextKey } from "@hashintel/brunch-agent";
import {
  aiCommandActionInputSchemas,
  createExperimentToolName,
  petrinautExperimentRequestSchema,
  type PetrinautExperimentProgress,
  type PetrinautExperimentResult,
  type AiCommandActionName,
  getLatestNetDefinitionToolName,
  getNetCompilationErrorsToolName,
  mutationActionInputSchemas as petrinautAiMutationToolInputSchemas,
  type PetrinautAiMutationToolName,
  readPetrinautDocToolInputSchema,
  readPetrinautDocToolName,
  setNetTitleToolName,
} from "@hashintel/petrinaut-core";
import { formatReadOnlyReason } from "@hashintel/petrinaut/react";
import {
  admissionOutcome,
  FlueChatAdmissionError,
} from "@local/flue-aisdk-transport";

import { hashPetrinautPrimaryOperation } from "../../../hash/petrinaut-tools";
import { browserToolFacts } from "../../../petrinaut/browser-executed-tools";
import { runCheckedExperiment } from "../../../petrinaut/experiments/run-checked-experiment";
import { withRequestInputMode } from "../../../shared/request-input-mode";
import { latestReplyOf } from "../../conversation-runtime/latest-reply";
import { messageTextOf } from "../../shared/message-text";
import { useLatest } from "../../shared/use-latest";
import { useTemporaryEditRefusal } from "../../temporary-editor-compat";
import { approvalOptionsFor } from "../../tools/brunch-mutation-approval/approval-policy";
import { readUserGuidePage } from "../docs/user-guide";
import { VoiceSessionContext } from "../voice-session/context";
import { applyPetrinautAiMutation } from "./apply-petrinaut-ai-mutation";
import { createDiagnosticsAwareAiTransport } from "./create-diagnostics-aware-ai-transport";
import { createReasoningTimingAwareAiTransport } from "./create-reasoning-timing-aware-ai-transport";
import { applyPetrinautAiCommand, executeSetNetTitle } from "./editor-commands";
import { finalizeStreamingMessageParts } from "./finalize-streaming-message-parts";
import {
  drawableInteractiveTool,
  getInteractiveTool,
  resolveDynamicInteractiveTool,
} from "./interactive-tools/registry";
import { readCurrentDiagnostics } from "./read-current-diagnostics";
import {
  type AiToolOutput,
  type AiToolCall,
  itemLabel,
  summarizeApplyAutoLayout,
  toBlockedOutput,
  toPetrinautAiToolOutput,
} from "./tool-summaries";
import {
  type BridgeHandlers,
  conversationViewOf,
  createConversationSourceStore,
} from "./use-panel-conversation/conversation-source";

import type { HostToolResultMetadata } from "../../../petrinaut/browser-metadata";
import type {
  PetrinautAiComposerControlContext,
  PetrinautAiComposerStatus,
  PetrinautAiComposerSubmitText,
  PetrinautAiComposerSubmitTextResult,
  PetrinautAiInputMode,
  PetrinautAiVoiceModeContext,
  PetrinautAiVoiceModeControls,
  PetrinautAiVoiceModeSessionControls,
  PetrinautAiVoiceSessionState,
} from "../ai-assistant-composer-control";
import type { PetrinautAiAssistant } from "../petrinaut";
import type { OnInteractiveToolSubmit } from "./ai-assistant-contents";
import type { AiAssistantEditorApi } from "./editor-api";
import type { PetrinautAiMessage, PetrinautAiTransport } from "./types";

/** The composer's text, reached from above `ConversationRuntimeProvider`. */
export type ComposerHandle = {
  readonly getText: () => string;
  readonly setText: (text: string) => void;
};

type PetrinautAiToolCall = Parameters<
  ChatOnToolCallCallback<PetrinautAiMessage>
>[0]["toolCall"];

type QueuedVoiceInput = {
  readonly input: Parameters<
    PetrinautAiVoiceModeContext["submitVoiceInput"]
  >[0];
  readonly reject: (reason?: unknown) => void;
  /** Detaches the input's abort listener once the queue no longer owns it. */
  readonly release: () => void;
  readonly resolve: (result: PetrinautAiComposerSubmitTextResult) => void;
};

type PetrinautAiMessagePart = PetrinautAiMessage["parts"][number];
type RunnableStaticToolPart = Extract<
  PetrinautAiMessagePart,
  { state: "input-available" }
> & { type: `tool-${string}` };

/** A submission is in flight or its reply is streaming. */
const isBusy = (status: ChatStatus) =>
  status === "submitted" || status === "streaming";

/**
 * The tool call IDs of the completed client tool step that a follow-up would
 * answer, or null when the messages do not end in one. A follow-up that
 * writes nothing leaves the same step last, under the same IDs, whatever
 * message copy the SDK or a host now holds.
 */
const completedToolCallIdsOf = (
  messages: PetrinautAiMessage[],
): string[] | null => {
  if (!lastAssistantMessageIsCompleteWithToolCalls({ messages })) return null;
  const parts = messages.at(-1)?.parts ?? [];
  const lastStepStart = parts.findLastIndex(
    (part) => part.type === "step-start",
  );
  return parts
    .slice(lastStepStart + 1)
    .filter(isToolUIPart)
    .map((part) => part.toolCallId);
};

/** Names the completed client tool step by its tool call IDs. */
const completedToolStepOf = (messages: PetrinautAiMessage[]): string | null => {
  const toolCallIds = completedToolCallIdsOf(messages);
  return toolCallIds === null ? null : JSON.stringify(toolCallIds);
};

/**
 * Whether a part says anything once its step ends. Step markers and text or
 * reasoning with nothing but whitespace do not; every other part, data
 * included, does.
 */
const isReplyContent = (part: PetrinautAiMessagePart): boolean =>
  part.type !== "step-start" &&
  !(
    (part.type === "text" || part.type === "reasoning") &&
    part.text.trim().length === 0
  );

/** A message's parts as compared for new reply content. */
const replyContentOf = (parts: PetrinautAiMessagePart[] = []): string =>
  JSON.stringify(parts.filter(isReplyContent));

/**
 * Whether the turn ended on the tool at `toolIndex`, with no later step, and
 * the response it closes wrote reply text before it. That response starts
 * after the tool step this panel last continued, or with the message. The
 * server ends a turn on a Ledger commit by the same test: its history keeps
 * one assistant message per turn, so a commit repaired after a refusal counts
 * the reply written beside the refused one. Text written before a continued
 * tool result or answer, or before a later step left empty, was a preamble.
 */
const repliedInClosingResponse = (
  parts: PetrinautAiMessagePart[],
  toolIndex: number,
  continuedToolCallIds: readonly string[],
): boolean => {
  const responseStart =
    parts.findLastIndex(
      (part) =>
        isToolUIPart(part) && continuedToolCallIds.includes(part.toolCallId),
    ) + 1;
  return (
    !parts.slice(toolIndex + 1).some((part) => part.type === "step-start") &&
    parts
      .slice(responseStart, toolIndex)
      .some((part) => part.type === "text" && isReplyContent(part))
  );
};

/**
 * What a local ending note belongs to, by an identity followed history keeps.
 * Canonical history renames a user message (Flue assigns its own ID), and a
 * reply streamed under a provisional ID gets its canonical one, but a tool call
 * keeps its ID, and so does a reply streamed under its canonical ID.
 */
type EndingAnchor =
  | { readonly toolCallId: string }
  | { readonly messageId: string };

/** Anchors to the last message, the response a Stop ended. */
const lastMessageAnchorOf = (
  messages: PetrinautAiMessage[],
): EndingAnchor | null => {
  const lastMessage = messages.at(-1);
  return lastMessage === undefined ? null : { messageId: lastMessage.id };
};

/**
 * Whether the transcript still ends in the anchored turn: the anchored
 * message or tool call is present and no user message follows it.
 */
const endsInAnchoredTurn = (
  messages: PetrinautAiMessage[],
  anchor: EndingAnchor | null,
): boolean => anchoredMessageIdOf(messages, anchor) !== null;

/**
 * The message that holds the anchor, while the transcript still ends in its
 * turn; otherwise null.
 */
const anchoredMessageIdOf = (
  messages: PetrinautAiMessage[],
  anchor: EndingAnchor | null,
): string | null => {
  if (anchor === null) return null;
  const index = messages.findLastIndex((message) =>
    "toolCallId" in anchor
      ? message.parts.some(
          (part) => isToolUIPart(part) && part.toolCallId === anchor.toolCallId,
        )
      : message.id === anchor.messageId,
  );
  return index === -1 ||
    messages.slice(index + 1).some((message) => message.role === "user")
    ? null
    : (messages[index]?.id ?? null);
};

/** A static browser tool call the panel still owes an execution for. */
const isRunnableStaticToolPart = (
  part: PetrinautAiMessagePart,
): part is RunnableStaticToolPart =>
  isToolUIPart(part) &&
  part.type !== "dynamic-tool" &&
  part.providerExecuted !== true &&
  part.state === "input-available";

/**
 * True when the last assistant message ends in static tool calls the panel
 * will execute and then continue, so the turn is not over even though the AI
 * SDK reports `ready`.
 */
const isRunnableAutomaticDynamicToolPart = (
  part: PetrinautAiMessagePart,
  automaticTools: PetrinautAiAssistant["automaticTools"],
): part is Extract<
  PetrinautAiMessagePart,
  { type: "dynamic-tool"; state: "input-available" }
> =>
  part.type === "dynamic-tool" &&
  part.providerExecuted !== true &&
  part.state === "input-available" &&
  automaticTools?.some(({ toolName }) => toolName === part.toolName) === true;

/** True when the last assistant message contains automatic work the panel still owes. */
const hasRunnableAutomaticToolCalls = (
  messages: PetrinautAiMessage[],
  automaticTools: PetrinautAiAssistant["automaticTools"],
): boolean => {
  const message = messages.at(-1);
  return (
    message?.role === "assistant" &&
    !message.metadata?.stopped &&
    message.parts.some(
      (part) =>
        isRunnableStaticToolPart(part) ||
        isRunnableAutomaticDynamicToolPart(part, automaticTools),
    )
  );
};

/** Whether an assistant message follows the message `messageId` names. */
const replyFollows = (
  messages: readonly PetrinautAiMessage[],
  messageId: string,
) => {
  const sentIndex = messages.findIndex((message) => message.id === messageId);
  return (
    sentIndex !== -1 &&
    messages
      .slice(sentIndex + 1)
      .some((message) => message.role === "assistant")
  );
};

const subscribeToNothing = () => () => {};
const noPendingApprovals: ReadonlySet<string> = new Set();
const readNoPendingApprovals = () => noPendingApprovals;

const busySubmissionRefusal = () =>
  new Error("Wait for the current AI response before submitting more text.");

const voiceInputWithdrawn = (signal: AbortSignal | undefined): unknown =>
  signal?.reason ??
  new DOMException(
    "The voice input was withdrawn before submission.",
    "AbortError",
  );

const abortAndClear = (controllers: Set<AbortController>) => {
  for (const controller of controllers) {
    controller.abort();
  }
  controllers.clear();
};

export const getVoiceToolCallIds = (
  metadata: PetrinautAiMessage["metadata"],
): string[] =>
  metadata?.source === "voice"
    ? [
        ...new Set([
          ...(metadata.voiceToolCallIds ?? []),
          ...(metadata.toolCallId ? [metadata.toolCallId] : []),
        ]),
      ]
    : [];

const markVoiceToolOrigin = (
  messages: PetrinautAiMessage[],
  messageId: string,
  toolCallId: string,
): PetrinautAiMessage[] =>
  messages.map((message) =>
    message.id === messageId
      ? (() => {
          const previousToolCallIds = getVoiceToolCallIds(message.metadata);
          const { toolCallId: _legacyToolCallId, ...previousMetadata } =
            message.metadata ?? {};

          return {
            ...message,
            metadata: {
              ...previousMetadata,
              source: "voice",
              voiceToolCallIds: [
                ...new Set([...previousToolCallIds, toolCallId]),
              ],
            },
          };
        })()
      : message,
  );

const isPetrinautAiMutationToolName = (
  toolName: string,
): toolName is PetrinautAiMutationToolName =>
  toolName in petrinautAiMutationToolInputSchemas;

const isPetrinautAiCommandToolName = (
  toolName: string,
): toolName is AiCommandActionName => toolName in aiCommandActionInputSchemas;

const browserToolErrorText = (error: unknown): string => {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  try {
    const serialized: unknown = JSON.stringify(error);
    if (typeof serialized === "string" && serialized.length > 0) {
      return serialized;
    }
  } catch {
    // Fall through to the stable fallback for cyclic values.
  }
  return "The browser tool failed.";
};

export const safelyAddToolOutput = (
  addToolOutput: ReturnType<
    typeof useChat<PetrinautAiMessage>
  >["addToolOutput"],
  params: Parameters<
    ReturnType<typeof useChat<PetrinautAiMessage>>["addToolOutput"]
  >[0],
) => {
  void Promise.resolve(addToolOutput(params)).catch((error: unknown) => {
    void Promise.resolve(
      addToolOutput({
        errorText: browserToolErrorText(error),
        state: "output-error",
        tool: params.tool,
        toolCallId: params.toolCallId,
      }),
    ).catch(() => {});
  });
};

const addDynamicToolOutput = (
  addToolOutput: ReturnType<
    typeof useChat<PetrinautAiMessage>
  >["addToolOutput"],
  params:
    | { tool: string; toolCallId: string; output: unknown }
    | {
        tool: string;
        toolCallId: string;
        state: "output-error";
        errorText: string;
      },
): Promise<void> => {
  // AI SDK models dynamic tool parts at runtime, but its addToolOutput generic
  // is keyed only by the message's statically declared tools. Keep the cast at
  // this boundary; the host definition validated the dynamic output already.
  const addToolOutputForDynamicTool = addToolOutput as unknown as (
    dynamicParams: typeof params,
  ) => void | PromiseLike<void>;
  return Promise.resolve(addToolOutputForDynamicTool(params));
};

type UpdatePetrinautAiMessages = (
  updater: (messages: PetrinautAiMessage[]) => PetrinautAiMessage[],
) => void;

type VoiceToolSubmissionState = {
  pendingSubmissionCount: number;
  preexistingSource: boolean;
  preexistingToolCallIds: Set<string>;
};

const voiceToolSubmissionStates = new WeakMap<
  UpdatePetrinautAiMessages,
  Map<string, VoiceToolSubmissionState>
>();

const beginVoiceToolSubmission = (
  updateMessages: UpdatePetrinautAiMessages,
  message: PetrinautAiMessage,
): VoiceToolSubmissionState => {
  let messageStates = voiceToolSubmissionStates.get(updateMessages);
  if (!messageStates) {
    messageStates = new Map();
    voiceToolSubmissionStates.set(updateMessages, messageStates);
  }

  let submissionState = messageStates.get(message.id);
  if (!submissionState) {
    submissionState = {
      pendingSubmissionCount: 0,
      preexistingSource: message.metadata?.source === "voice",
      preexistingToolCallIds: new Set(getVoiceToolCallIds(message.metadata)),
    };
    messageStates.set(message.id, submissionState);
  }

  submissionState.pendingSubmissionCount += 1;
  return submissionState;
};

const finishVoiceToolSubmission = (
  updateMessages: UpdatePetrinautAiMessages,
  messageId: string,
): void => {
  const messageStates = voiceToolSubmissionStates.get(updateMessages);
  if (!messageStates) {
    return;
  }

  const submissionState = messageStates.get(messageId);
  if (!submissionState) {
    return;
  }

  const pendingSubmissionCount = submissionState.pendingSubmissionCount - 1;
  if (pendingSubmissionCount > 0) {
    messageStates.set(messageId, {
      ...submissionState,
      pendingSubmissionCount,
    });
    return;
  }

  messageStates.delete(messageId);
  if (messageStates.size === 0) {
    voiceToolSubmissionStates.delete(updateMessages);
  }
};

export const addMappedToolOutput = async ({
  addToolOutput,
  currentMessages,
  params,
  source,
  updateMessages,
}: {
  addToolOutput: ReturnType<
    typeof useChat<PetrinautAiMessage>
  >["addToolOutput"];
  currentMessages: PetrinautAiMessage[];
  params: { tool: string; toolCallId: string; output: unknown };
  source?: "voice";
  updateMessages: (
    updater: (messages: PetrinautAiMessage[]) => PetrinautAiMessage[],
  ) => void;
}): Promise<void> => {
  const containingMessage =
    source === "voice"
      ? currentMessages.find((message) =>
          message.parts.some(
            (part) =>
              part.type === "dynamic-tool" &&
              part.toolCallId === params.toolCallId,
          ),
        )
      : undefined;
  const submissionState = containingMessage
    ? beginVoiceToolSubmission(updateMessages, containingMessage)
    : undefined;

  if (containingMessage) {
    updateMessages((latestMessages) =>
      markVoiceToolOrigin(
        latestMessages,
        containingMessage.id,
        params.toolCallId,
      ),
    );
  }

  try {
    await addDynamicToolOutput(addToolOutput, params);
  } catch (error) {
    if (containingMessage) {
      updateMessages((latestMessages) =>
        latestMessages.map((message) => {
          if (
            message.id !== containingMessage.id ||
            message.metadata?.source !== "voice"
          ) {
            return message;
          }

          const voiceToolCallIds = getVoiceToolCallIds(message.metadata);
          if (!voiceToolCallIds.includes(params.toolCallId)) {
            return message;
          }

          const attributionAlreadyPresent =
            submissionState?.preexistingToolCallIds.has(params.toolCallId) ===
            true;
          const remainingVoiceToolCallIds = attributionAlreadyPresent
            ? voiceToolCallIds
            : voiceToolCallIds.filter(
                (candidateToolCallId) =>
                  candidateToolCallId !== params.toolCallId,
              );
          if (remainingVoiceToolCallIds.length === 0) {
            const {
              source: _source,
              toolCallId: _legacyToolCallId,
              voiceToolCallIds: _voiceToolCallIds,
              ...unrelatedMetadata
            } = message.metadata;
            const metadata = submissionState?.preexistingSource
              ? { ...unrelatedMetadata, source: "voice" as const }
              : Object.keys(unrelatedMetadata).length > 0
                ? unrelatedMetadata
                : undefined;

            return { ...message, metadata };
          }
          const { toolCallId: _legacyToolCallId, ...metadata } =
            message.metadata;

          return {
            ...message,
            metadata: {
              ...metadata,
              voiceToolCallIds: remainingVoiceToolCallIds,
            },
          };
        }),
      );
    }
    throw error;
  } finally {
    if (containingMessage && submissionState) {
      finishVoiceToolSubmission(updateMessages, containingMessage.id);
    }
  }
};

/**
 * The pending interactive tool calls that typed text answers instead of
 * sending as a message: calls awaiting input, on the latest reply the thread
 * shows, on replies that did not fail, delivered here, whose tool can draw
 * it and maps composer text. It reads the calls from `messages` and the
 * latest reply from `displayedMessages`, the list the thread is built from,
 * which can hold user lines the messages lack.
 */
export const toolCallsTakingTypedText = ({
  messages,
  displayedMessages,
  interactiveTools,
  deliveredHere,
}: {
  messages: readonly PetrinautAiMessage[];
  displayedMessages: readonly PetrinautAiMessage[];
  interactiveTools: PetrinautAiAssistant["interactiveTools"];
  deliveredHere: (toolCallId: string) => boolean;
}) => {
  const shownReplyIds = new Set(
    latestReplyOf(displayedMessages).map((message) => message.id),
  );
  return messages.flatMap((message) =>
    // A failed response's unanswered calls will not get a result.
    !shownReplyIds.has(message.id) || message.metadata?.failed
      ? []
      : message.parts.flatMap((part) => {
          if (
            part.type !== "dynamic-tool" ||
            part.state !== "input-available" ||
            !deliveredHere(part.toolCallId)
          ) {
            return [];
          }
          const mapText = drawableInteractiveTool(part, interactiveTools)
            ?.definition.fromComposerText;
          return mapText ? [{ part, mapText }] : [];
        }),
  );
};

const turnGroupSeparator = ":";

/** The history group of one turn of a conversation: its edits undo together. */
const generateTurnGroup = (conversationId: string, generation: number) =>
  `${conversationId}${turnGroupSeparator}${generation}`;

interface UsePanelConversationParams {
  aiAssistant: PetrinautAiAssistant;
  /** The Brunch plugin's `api`: the chat's only way into the editor. */
  api: AiAssistantEditorApi;
  /** Text from the empty-net prompt, sent as a typed message. */
  initialMessage?: string | null;
  onInitialMessageConsumed?: () => void;
  /** Whether the assistant panel is open. */
  isOpen: boolean;
}

export const usePanelConversation = ({
  aiAssistant,
  api,
  initialMessage,
  onInitialMessageConsumed,
  isOpen: isAiAssistantOpen,
}: UsePanelConversationParams) => {
  // The wrapped AI transport and language client read their latest host values
  // through refs when `sendMessages` eventually runs. React Compiler can't
  // prove those reads happen off-render, so we opt out here.
  "use no memo";

  // The plugin `api` replaces the editor contexts the built-in panel read:
  // edits refuse while the editor is read-only, as the built-in guards did.
  const { document, experiments } = api;
  /** The document, with its edits recorded as one tool call's in a turn. */
  const assistantDocument = (
    conversationId: string,
    generation: number,
    toolCallId: string,
  ): typeof document => ({
    ...document,
    edit: document.editAs({
      assistant: { conversationId, toolCallId },
      group: generateTurnGroup(conversationId, generation),
    }),
  });
  const experimentControllersRef = useRef(new Map<string, AbortController>());
  const [experimentStates, setExperimentStates] = useState<
    Record<
      string,
      {
        active: boolean;
        progress?: PetrinautExperimentProgress;
        result?: PetrinautExperimentResult;
      }
    >
  >({});
  const cancelExperiment = useCallback((toolCallId: string) => {
    experimentControllersRef.current.get(toolCallId)?.abort();
  }, []);
  useEffect(() => {
    const controllers = experimentControllersRef.current;
    return () => {
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    };
  }, []);

  // TEMPORARY (FE-2048): the built-in panel's early read-only guard, read
  // through Brunch's compat adapter until the plugin API answers it. Calls
  // read the editor's latest state; the plugin's edits still check again.
  const editRefusal = useTemporaryEditRefusal();

  const voiceSessionStore = use(VoiceSessionContext);
  const errorTrackerRef = useLatest(api.errors);
  // Operational failures — the stream, tool execution, continuation, Stop —
  // reach the host's tracker at their source. Expected refusals (empty text,
  // busy composer, ambiguous tool match) stay UI state only.
  const reportOperationalFailure = useCallback(
    (
      error: unknown,
      source: string,
      tags?: Readonly<Record<string, string | number | boolean>>,
    ) => {
      errorTrackerRef.current.capture(error, {
        source: `ai-assistant.${source}`,
        ...(tags === undefined ? {} : { tags }),
      });
    },
    [errorTrackerRef],
  );

  // assistant-ui's composer holds the draft. The bridge, above its provider,
  // reads and writes it through this handle, which a component under the
  // provider fills for the provider's whole life.
  const composerHandleRef = useRef<ComposerHandle | null>(null);
  const setInput = useCallback(
    (value: string | ((current: string) => string)) => {
      // Unbound only before the provider's first commit or after it unmounts,
      // when there is no draft to write.
      const handle = composerHandleRef.current;
      if (handle === null) return;
      handle.setText(
        typeof value === "function" ? value(handle.getText()) : value,
      );
    },
    [],
  );
  const [voiceActive, setVoiceActiveState] = useState(false);
  const voiceActiveRef = useRef(false);
  const [voiceHandoffPending, setVoiceHandoffPending] = useState(false);
  const [voiceInputQueued, setVoiceInputQueued] = useState(false);
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  const [interactionMode, setInteractionMode] =
    useState<PetrinautAiInputMode>("text");
  const interactionModeRef = useRef<PetrinautAiInputMode>("text");
  const selectInteractionMode = useCallback(
    (nextMode: PetrinautAiInputMode) => {
      const previousMode = interactionModeRef.current;
      interactionModeRef.current = nextMode;
      setInteractionMode(nextMode);
      if (previousMode === "voice" && nextMode === "text") {
        setComposerFocusRequest((request) => request + 1);
      }
    },
    [],
  );
  const setVoiceActive = useCallback((active: boolean) => {
    voiceActiveRef.current = active;
    setVoiceActiveState(active);
  }, []);
  const voiceHandoffPendingRef = useRef(false);
  const voiceModeControlsRef =
    useRef<PetrinautAiVoiceModeSessionControls | null>(null);
  // The panel's content stays mounted while it is closed, so closing it, by
  // its Close or the editor's toggle, pauses Voice rather than leaving it
  // listening out of sight.
  const wasOpenRef = useRef(isAiAssistantOpen);
  useEffect(() => {
    if (wasOpenRef.current && !isAiAssistantOpen) {
      voiceModeControlsRef.current?.pause();
    }
    wasOpenRef.current = isAiAssistantOpen;
  }, [isAiAssistantOpen]);
  const queuedVoiceInputRef = useRef<QueuedVoiceInput | null>(null);
  const submittedInitialMessageRef = useRef<string | null>(null);

  const readDiagnosticsContext = useCallback(
    () => readCurrentDiagnostics(document),
    [document],
  );

  // AI SDK retains the transport that existed when a conversation ID first
  // mounted. Delegate through a stable identity so host mechanics that become
  // ready later (binding, replay and provenance) apply to the next send without
  // discarding that conversation. Timing stays outside diagnostics so it tags
  // receipt of the response chunks.
  const hostTransportRef = useLatest(aiAssistant.transport);
  const editorRef = useLatest(api.editor);
  const pendingSubmissionRecoveryRef = useRef<(() => void) | null>(null);
  // The user message added before the host admitted it. The AI SDK keeps that
  // message when the send fails, so a definite refusal must remove it here.
  const unadmittedUserMessageIdRef = useRef<string | null>(null);
  // User messages a send may have delivered without confirming it. A later
  // refusal of a retry under the same id proves only that the retry was not
  // admitted, so these are never removed on a refusal.
  const uncertainUserMessageIdsRef = useRef(new Set<string>());
  // The same message, as state, so the conversation view shows it sending.
  const [sendingUserMessageId, setSendingUserMessageId] = useState<
    string | null
  >(null);
  const setUnadmittedUserMessageId = useCallback((messageId: string | null) => {
    unadmittedUserMessageIdRef.current = messageId;
    setSendingUserMessageId(messageId);
  }, []);
  // Goes up once each time this page's person begins a send, so the thread
  // can take them to the end of the transcript.
  const [sendCount, setSendCount] = useState(0);
  const countSend = useCallback(() => setSendCount((count) => count + 1), []);
  // This page's latest send, until the conversation's own messages hold a
  // reply after it, its run ends, a turn begins without a send, the
  // conversation is cleared or another is shown.
  const [awaitedSendId, setAwaitedSendId] = useState<string | null>(null);
  // A user message kept after its send failed without proof it never
  // arrived: the conversation view offers it for sending again.
  const [unconfirmedUserMessageId, setUnconfirmedUserMessageId] = useState<
    string | null
  >(null);
  // The reply the latest failure ended, decided when it fails, so history
  // that replaces the transcript afterwards can't move the failure; `null`
  // when the failed request produced none. Cleared when a turn begins, and
  // read only while a turn has failed.
  const [failedReplyId, setFailedReplyId] = useState<string | null>(null);
  const liveHostTransport = useMemo<PetrinautAiTransport>(
    () => ({
      sendMessages: async (options) => {
        // The selection the text is about, so "this" in it names what was
        // selected: one captured when a spoken turn ended, else the selection
        // as the user sends. Every send, automatic continuations included,
        // carries the mode the panel holds as it sends.
        const stream = await hostTransportRef.current.sendMessages({
          ...options,
          body: withRequestInputMode(
            {
              [selectionContextKey]:
                editorRef.current.navigation.get().selection,
              ...options.body,
            },
            interactionModeRef.current,
          ),
        });
        // The host accepted the message, so a failure of its stream must not
        // offer the message for sending again.
        pendingSubmissionRecoveryRef.current = null;
        if (unadmittedUserMessageIdRef.current !== null) {
          uncertainUserMessageIdsRef.current.delete(
            unadmittedUserMessageIdRef.current,
          );
        }
        setUnadmittedUserMessageId(null);
        return stream;
      },
      reconnectToStream: (options) =>
        hostTransportRef.current.reconnectToStream(options),
    }),
    [editorRef, hostTransportRef, setUnadmittedUserMessageId],
  );
  const diagnosticsTransport = useMemo(
    () =>
      createReasoningTimingAwareAiTransport(
        // eslint-disable-next-line react/refs -- the transport reads refs when it sends, not while rendering; see the "use no memo" comment above.
        createDiagnosticsAwareAiTransport({
          readDiagnosticsContext,
          transport: liveHostTransport,
        }),
      ),
    [liveHostTransport, readDiagnosticsContext],
  );

  // Stream errors (server returned an error chunk, function timed out, etc.)
  // are otherwise opaque to the user — `useChat` resets `status` to `"ready"`
  // and clears its internal `error` value once a follow-up send happens, but
  // the user sees nothing in the meantime. Capture them into local state so
  // the surface can show the failure in a toast.
  const [streamError, setStreamError] = useState<Error | null>(null);
  // The error the view's `dismissNotice` hid, from its notice and the panel
  // alike. Kept by identity rather than clearing either error: `useChat` keeps
  // its own `error` (and `"error"` status, which marks the failed reply) until
  // the next submit, so clearing `streamError` alone would show that same
  // error again. A send or a change of conversation replaces it.
  const [dismissedNotice, setDismissedNotice] = useState<Error | null>(null);

  // Surfaces a subtle "Response stopped" note after the user aborts a
  // response: anchored to the response it stopped. Cleared whenever a new turn
  // begins so it never lingers across sends or a fresh conversation, and
  // lapses when followed history brings a later turn.
  const [stoppedAnchor, setStoppedAnchor] = useState<EndingAnchor | null>(null);
  // The SDK reports `ready` between a step that ended in client tool calls and
  // the follow-up it sends automatically. That gap is not the end of the turn,
  // so hosts keep seeing a busy conversation until the follow-up starts or a
  // Stop withholds it.
  const [continuationPending, setContinuationPending] = useState(false);
  // A completed tool step gets one follow-up. When that follow-up finishes
  // cleanly but adds nothing after that step except step markers or blank
  // text or reasoning, nothing replied: the turn ends with a neutral note
  // rather than asking again.
  const continuedToolStepRef = useRef<{
    key: string;
    toolCallIds: readonly string[];
    parts: string;
  } | null>(null);
  // Anchored to the tool result that went unanswered.
  const [noReplyAnchor, setNoReplyAnchor] = useState<EndingAnchor | null>(null);

  const requestInputMode = useCallback(
    (nextMode: PetrinautAiInputMode) => {
      if (nextMode === "text" && voiceActiveRef.current) {
        const controls = voiceModeControlsRef.current;
        if (controls === null) {
          setStreamError(
            new Error(
              "Voice mode could not stop safely. End Voice mode and retry.",
            ),
          );
          return;
        }
        try {
          const voiceEnd = controls.end();
          setVoiceActive(false);
          void voiceEnd.catch((caught: unknown) => {
            setStreamError(
              caught instanceof Error ? caught : new Error(String(caught)),
            );
          });
        } catch (caught) {
          setStreamError(
            caught instanceof Error ? caught : new Error(String(caught)),
          );
          return;
        }
      }
      selectInteractionMode(nextMode);
    },
    [selectInteractionMode, setVoiceActive],
  );

  // Petrinaut renders the live Voice dock itself from the state the host
  // reports here, so hosts never draw their own session status.
  const reportVoiceSessionState = useCallback(
    (state: PetrinautAiVoiceSessionState | null) => {
      voiceSessionStore.setState(state);
    },
    [voiceSessionStore],
  );

  const registerVoiceModeSessionControls = useCallback(
    (controls: PetrinautAiVoiceModeSessionControls) => {
      voiceModeControlsRef.current = controls;
      voiceSessionStore.setActions({
        ...(controls.audioSettings
          ? { audioSettings: controls.audioSettings }
          : {}),
        // Ending returns the composer to text, which is also the path that
        // invalidates the host's active generation.
        end: () => requestInputMode("text"),
        pause: () => controls.pause(),
        ...(controls.readFullResponse
          ? { readFullResponse: () => controls.readFullResponse?.() }
          : {}),
        ...(controls.reconnect
          ? { reconnect: () => controls.reconnect?.() }
          : {}),
        ...(controls.repeatQuestion
          ? { repeatQuestion: () => controls.repeatQuestion?.() }
          : {}),
        ...(controls.retryPlayback
          ? { retryPlayback: () => controls.retryPlayback?.() }
          : {}),
        ...(controls.resume ? { resume: () => controls.resume?.() } : {}),
        ...(controls.setInterruptionBySpeaking
          ? {
              setInterruptionBySpeaking: (enabled: boolean) =>
                controls.setInterruptionBySpeaking?.(enabled),
            }
          : {}),
        ...(controls.setMicrophoneMuted
          ? {
              setMicrophoneMuted: (muted: boolean) =>
                controls.setMicrophoneMuted?.(muted),
            }
          : {}),
        ...(controls.setSpeakerMuted
          ? {
              setSpeakerMuted: (muted: boolean) =>
                controls.setSpeakerMuted?.(muted),
            }
          : {}),
        ...(controls.setSpeakerVolume
          ? {
              setSpeakerVolume: (volume: number) =>
                controls.setSpeakerVolume?.(volume),
            }
          : {}),
        ...(controls.takeTurn ? { takeTurn: () => controls.takeTurn?.() } : {}),
      });

      return () => {
        if (voiceModeControlsRef.current === controls) {
          voiceModeControlsRef.current = null;
          voiceSessionStore.setActions(null);
          voiceSessionStore.setState(null);
        }
      };
    },
    [requestInputMode, voiceSessionStore],
  );
  const registerVoiceModeControls = useCallback(
    (controls: PetrinautAiVoiceModeControls) =>
      registerVoiceModeSessionControls(controls),
    [registerVoiceModeSessionControls],
  );

  const stopRequestedRef = useRef(false);
  // The same request, as state, so the conversation view shows a Stop pending.
  const [stopPending, setStopPending] = useState(false);
  const setStopRequested = useCallback((requested: boolean) => {
    stopRequestedRef.current = requested;
    setStopPending(requested);
  }, []);
  // Advances on composer submissions and conversation changes so late work
  // cannot settle, stop, or continue a replacement turn.
  const submissionGenerationRef = useRef(0);
  const toolHostIdentityRef = useRef<string | null>(null);
  const hydratedConversationIdRef = useRef<string | null>(null);
  const followedMessagesRef = useRef<PetrinautAiMessage[] | undefined>(
    undefined,
  );
  // Authority is distinct from execution deduplication. Hydration/setMessages
  // never invokes SDK onToolCall, so external/reloaded calls cannot enter here.
  const locallyStreamedToolCallsRef = useRef(new Map<string, number>());
  const [toolCallDeliveries, setToolCallDeliveries] = useState(0);
  const automaticToolCallExecutionsRef = useRef(new Set<string>());
  const pendingAutomaticToolCallExecutionsRef = useRef(new Set<string>());
  const automaticToolTerminationRef = useRef<{
    generation: number;
    kind: "stopped" | "failed";
  } | null>(null);
  const automaticToolAbortsRef = useRef(new Set<AbortController>());
  const [hostExperimentReport, setHostExperimentReport] = useState<{
    running: boolean;
  } | null>(null);
  const reportExperimentRunning = useCallback((running: boolean) => {
    const report = { running };
    setHostExperimentReport(report);
    return () =>
      setHostExperimentReport((current) =>
        current === report ? null : current,
      );
  }, []);
  // Conversation switch remounts this panel via key; abort here, not only
  // when conversationId changes on the same instance.
  useEffect(() => () => abortAndClear(automaticToolAbortsRef.current), []);
  const automaticToolExecutionTimersRef = useRef(
    new Map<ReturnType<typeof setTimeout>, string>(),
  );
  // AI SDK's implicit addToolOutput continuation races its stream-to-ready
  // cleanup. Static browser tools instead await output and explicitly continue.
  const automaticToolContinuationTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const suppressedAutomaticSendsRef = useRef(0);
  // Host-owned widgets can submit before their response stream settles. Keep
  // their calls here until the explicit ready-state continuation begins so
  // AI SDK's later stream-end auto-send is suppressed as well.
  const explicitContinuationToolCallIdsRef = useRef(new Set<string>());
  const addToolOutputRef = useRef<
    ReturnType<typeof useChat<PetrinautAiMessage>>["addToolOutput"] | null
  >(null);
  const sendAutomaticToolContinuationRef = useRef<(() => Promise<void>) | null>(
    null,
  );
  // The transcript, for Stops settled outside a render.
  const transcriptRef = useRef<PetrinautAiMessage[]>([]);
  // Stop was pressed during the step that just ended in client tool calls.
  // Flue had nothing left to abort once that step settled, so withholding the
  // follow-up is what makes the Stop real.
  const withholdContinuationForStop = (
    stoppedMessages?: PetrinautAiMessage[],
  ) => {
    explicitContinuationToolCallIdsRef.current.clear();
    setStopRequested(false);
    setContinuationPending(false);
    setStreamError(null);
    setStoppedAnchor(
      lastMessageAnchorOf(stoppedMessages ?? transcriptRef.current),
    );
  };
  const automaticToolTurnIsTerminated = (generation: number): boolean => {
    const termination = automaticToolTerminationRef.current;
    if (termination?.generation !== generation) return false;
    if (termination.kind === "stopped") withholdContinuationForStop();
    return true;
  };
  const automaticToolTurnIsTerminatedRef = useLatest(
    automaticToolTurnIsTerminated,
  );
  const addAutomaticToolOutputForGeneration = async (
    params: Parameters<
      ReturnType<typeof useChat<PetrinautAiMessage>>["addToolOutput"]
    >[0],
    generation: number,
    executionConversationId: string,
  ): Promise<void> => {
    const executionKey = `${executionConversationId}:${params.toolCallId}`;
    const canContinue = () =>
      generation === submissionGenerationRef.current &&
      executionConversationId === toolHostIdentityRef.current &&
      !automaticToolTurnIsTerminated(generation);
    if (!canContinue()) {
      pendingAutomaticToolCallExecutionsRef.current.delete(executionKey);
      return;
    }
    const currentAddToolOutput = addToolOutputRef.current;
    if (currentAddToolOutput === null) {
      throw new Error("The AI assistant tool host is not ready.");
    }
    pendingAutomaticToolCallExecutionsRef.current.delete(executionKey);
    // Prevent addToolOutput's fire-and-forget continuation from racing the
    // explicit continuation chained to its promise below.
    suppressedAutomaticSendsRef.current += 1;
    await Promise.resolve()
      .then(() => currentAddToolOutput(params))
      .then(
        () => {
          suppressedAutomaticSendsRef.current -= 1;
        },
        (caught: unknown) => {
          suppressedAutomaticSendsRef.current -= 1;
          throw caught;
        },
      );

    if (!canContinue()) return;
  };

  const executeToolCall = async (
    { toolCall }: Parameters<ChatOnToolCallCallback<PetrinautAiMessage>>[0],
    captureInBandOutput?: (
      output: unknown,
      metadata?: HostToolResultMetadata,
    ) => void,
  ) => {
    const generation = submissionGenerationRef.current;
    const executionConversationId = toolHostIdentityRef.current;
    if (executionConversationId === null) {
      throw new Error("The AI assistant tool host is not ready.");
    }
    // Only an in-band result carries metadata; `addToolOutput` has no place for it.
    const addAutomaticToolOutput = (
      params: Parameters<typeof addAutomaticToolOutputForGeneration>[0],
      metadata?: HostToolResultMetadata,
    ) =>
      captureInBandOutput
        ? Promise.resolve(captureInBandOutput(params.output, metadata))
        : addAutomaticToolOutputForGeneration(
            params,
            generation,
            executionConversationId,
          );
    const toolDocument = assistantDocument(
      executionConversationId,
      generation,
      toolCall.toolCallId,
    );

    if (toolCall.dynamic) {
      const automaticTool = aiAssistant.automaticTools?.find(
        ({ toolName }) => toolName === toolCall.toolName,
      );
      if (automaticTool) {
        // The plugin API does not expose the editor's handle; the host binds it.
        const handle = aiAssistant.documentHandle;
        if (handle === undefined) {
          throw new Error(
            "The AI assistant cannot run automatic tools without a bound document handle.",
          );
        }
        const abortController = new AbortController();
        automaticToolAbortsRef.current.add(abortController);
        // One of HASH's experiment tools holds its call open while the run
        // lasts, as `createExperiment`'s does, so the composer shows it.
        const runsExperiment =
          hashPetrinautPrimaryOperation(toolCall.toolName) ===
          createExperimentToolName;
        if (runsExperiment) {
          setExperimentStates((states) => ({
            ...states,
            [toolCall.toolCallId]: { active: true },
          }));
        }
        const endExperiment = () => {
          if (!runsExperiment) return;
          setExperimentStates((states) => ({
            ...states,
            [toolCall.toolCallId]: { active: false },
          }));
        };
        let handedMetadata: HostToolResultMetadata | undefined;
        let output: unknown;
        try {
          const toolInput = automaticTool.inputParser.parse(toolCall.input);
          output = automaticTool.outputParser.parse(
            await automaticTool.execute({
              input: toolInput,
              edit: toolDocument.edit,
              document: toolDocument,
              experiments,
              handle,
              readDiagnosticsContext,
              toolCallId: toolCall.toolCallId,
              signal: abortController.signal,
              handResultMetadata: (fields) => {
                handedMetadata = fields;
              },
            }),
          );
        } catch (error) {
          automaticToolAbortsRef.current.delete(abortController);
          endExperiment();
          throw error;
        }
        endExperiment();
        automaticToolAbortsRef.current.delete(abortController);
        if (abortController.signal.aborted) {
          pendingAutomaticToolCallExecutionsRef.current.delete(
            `${executionConversationId}:${toolCall.toolCallId}`,
          );
          return;
        }
        await addAutomaticToolOutput(
          {
            tool: toolCall.toolName,
            toolCallId: toolCall.toolCallId,
            output,
          } as never,
          handedMetadata,
        );
        return;
      }
      if (!aiAssistant.inBandBrowserTools?.has(toolCall.toolName)) {
        resolveDynamicInteractiveTool(
          toolCall,
          aiAssistant.interactiveTools ?? [],
        );
        return;
      }
      // I-mode canonical tools may be projected dynamically to execute while Flue is awaiting them.
      // Petrinaut's existing static executor below still owns their behavior.
    }

    if (toolCall.toolName === createExperimentToolName) {
      const request = petrinautExperimentRequestSchema.parse(toolCall.input);
      const controller = new AbortController();
      experimentControllersRef.current.set(toolCall.toolCallId, controller);
      setExperimentStates((states) => ({
        ...states,
        [toolCall.toolCallId]: { active: true },
      }));
      const isCurrentRequest = () =>
        generation === submissionGenerationRef.current &&
        executionConversationId === toolHostIdentityRef.current &&
        experimentControllersRef.current.get(toolCall.toolCallId) ===
          controller;
      // eslint-disable-next-line react/todo -- the build skips this hook, which opts out with "use no memo"; oxlint reports bailouts in opted-out functions anyway.
      try {
        const result = await runCheckedExperiment(
          { document, experiments },
          request,
          {
            signal: controller.signal,
            onProgress: (progress) => {
              if (!isCurrentRequest()) return;
              setExperimentStates((states) => ({
                ...states,
                [toolCall.toolCallId]: { active: true, progress },
              }));
            },
          },
        );
        if (isCurrentRequest()) {
          setExperimentStates((states) => ({
            ...states,
            [toolCall.toolCallId]: { active: false, result },
          }));
        }
        await addAutomaticToolOutput({
          tool: toolCall.toolName,
          toolCallId: toolCall.toolCallId,
          output: result,
        });
      } finally {
        if (isCurrentRequest()) {
          setExperimentStates((states) => ({
            ...states,
            [toolCall.toolCallId]: {
              ...states[toolCall.toolCallId],
              active: false,
            },
          }));
        }
        if (
          experimentControllersRef.current.get(toolCall.toolCallId) ===
          controller
        ) {
          experimentControllersRef.current.delete(toolCall.toolCallId);
        }
      }
      return;
    }

    if (toolCall.toolName === getLatestNetDefinitionToolName) {
      await addAutomaticToolOutput({
        tool: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        output: {
          title: document.title.get(),
          definition: document.net.get(),
          extensions: document.extensions,
        },
      });
      return;
    }

    if (toolCall.toolName === getNetCompilationErrorsToolName) {
      await addAutomaticToolOutput({
        tool: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        output: await readDiagnosticsContext(),
      });
      return;
    }

    if (toolCall.toolName === readPetrinautDocToolName) {
      const { doc } = readPetrinautDocToolInputSchema.parse(toolCall.input);
      await addAutomaticToolOutput({
        tool: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        output: readUserGuidePage(doc),
      });
      return;
    }

    if (toolCall.toolName === setNetTitleToolName) {
      await addAutomaticToolOutput({
        tool: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        output: executeSetNetTitle({ input: toolCall.input, document }),
      });
      return;
    }

    const toolName = toolCall.toolName;
    if (
      !isPetrinautAiMutationToolName(toolName) &&
      !isPetrinautAiCommandToolName(toolName)
    ) {
      throw new Error(`Unknown AI tool: ${String(toolName as string)}`);
    }

    // Refuse before consent, the host's mutation boundary or the edit, as the
    // built-in guard did; the plugin's edits below still refuse on their own.
    const blockedBy = editRefusal(toolName);
    if (blockedBy !== null) {
      await addAutomaticToolOutput({
        tool: toolName,
        toolCallId: toolCall.toolCallId,
        output: {
          applied: false,
          blocked: blockedBy.kind,
          reason: formatReadOnlyReason(blockedBy),
        } satisfies AiToolOutput,
      });
      return;
    }

    if (isPetrinautAiCommandToolName(toolName)) {
      const commandInput = aiCommandActionInputSchemas[toolName].parse(
        toolCall.input,
      );
      if (
        !aiAssistant.inBandBrowserTools?.has(toolName) &&
        getInteractiveTool(
          { toolName, toolCallId: toolCall.toolCallId, input: commandInput },
          aiAssistant.interactiveTools,
        )
      ) {
        return;
      }

      const aiToolCall = {
        toolName,
        input: commandInput,
      } as Extract<AiToolCall, { toolName: AiCommandActionName }>;

      const output = await applyPetrinautAiCommand({
        aiToolCall,
        applyAutoLayout: toolDocument.edit.applyAutoLayout,
      });
      await addAutomaticToolOutput({
        tool: toolName,
        toolCallId: toolCall.toolCallId,
        output,
      });
      return;
    }

    const toolInput = petrinautAiMutationToolInputSchemas[toolName].parse(
      toolCall.input,
    );

    const aiToolCall = {
      toolName,
      input: toolInput,
    } as Extract<AiToolCall, { toolName: PetrinautAiMutationToolName }>;

    const output = applyPetrinautAiMutation({
      aiToolCall,
      document: toolDocument,
      toolCallId: toolCall.toolCallId,
      executeMutation: aiAssistant.executeMutation,
    });

    await addAutomaticToolOutput({
      tool: toolName,
      toolCallId: toolCall.toolCallId,
      output,
    });
  };

  const inBandDocumentLaneRef = useRef<Promise<void>>(Promise.resolve());
  /** In-band calls whose execution has not begun, by tool call id. */
  const unstartedBrowserCallsRef = useRef(new Map<string, AbortController>());
  // Their ids, as state, so the conversation view shows them waiting.
  const [waitingBrowserCallIds, setWaitingBrowserCallIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const publishWaitingBrowserCalls = () => {
    setWaitingBrowserCallIds(new Set(unstartedBrowserCallsRef.current.keys()));
  };
  const executeIssuedBrowserCall = (
    toolCall: Parameters<
      ChatOnToolCallCallback<PetrinautAiMessage>
    >[0]["toolCall"],
  ) => {
    const host = aiAssistant.inBandBrowserTools;
    if (!host?.has(toolCall.toolName)) return;
    const controller = new AbortController();
    automaticToolAbortsRef.current.add(controller);
    let yieldLane = () => {};
    const laneYielded = new Promise<void>((resolve) => {
      yieldLane = resolve;
    });
    let experimentExecuting = false;
    const forgetUnstarted = () => {
      if (
        unstartedBrowserCallsRef.current.get(toolCall.toolCallId) === controller
      ) {
        unstartedBrowserCallsRef.current.delete(toolCall.toolCallId);
        publishWaitingBrowserCalls();
      }
    };
    unstartedBrowserCallsRef.current.set(toolCall.toolCallId, controller);
    publishWaitingBrowserCalls();
    const execute = async (issuedInput: unknown) => {
      forgetUnstarted();
      const outputs: {
        readonly output: unknown;
        readonly metadata?: HostToolResultMetadata;
      }[] = [];
      const execution = executeToolCall(
        { toolCall: { ...toolCall, input: issuedInput } as typeof toolCall },
        (output, metadata) => {
          outputs.push(
            metadata === undefined ? { output } : { output, metadata },
          );
        },
      );
      // A run that captured its source on entry need not hold the lane.
      if (browserToolFacts(toolCall.toolName).releasesDocumentLane) {
        experimentExecuting = true;
        yieldLane();
      }
      await execution;
      if (outputs.length === 0 && !controller.signal.aborted)
        throw new Error(
          `In-band tool ${toolCall.toolName} settled without an output.`,
        );
      return outputs[0] ?? { output: undefined };
    };
    // Run at the start of this call's document-lane turn, so a Stop while it
    // waits behind another call aborts it before the host lets it start.
    const scheduled = inBandDocumentLaneRef.current.then(() =>
      host.run(
        {
          toolCallId: toolCall.toolCallId,
          toolName: toolCall.toolName,
          input: toolCall.input,
          signal: controller.signal,
        },
        execute,
      ),
    );
    void scheduled.then(yieldLane, yieldLane);
    // Rejections have a terminal server failure; they do not strand later issued calls.
    inBandDocumentLaneRef.current = laneYielded;
    void scheduled
      .finally(() => {
        forgetUnstarted();
        automaticToolAbortsRef.current.delete(controller);
      })
      .catch((error: unknown) => {
        // A started experiment reports even after Stop, as its simulation does.
        if (!controller.signal.aborted || experimentExecuting)
          reportOperationalFailure(
            error instanceof Error ? error : new Error(String(error)),
            "browser-tool",
          );
      });
  };

  const {
    error,
    id: conversationId,
    messages,
    addToolOutput,
    sendMessage,
    setMessages,
    status: chatStatus,
    stop,
  } = useChat<PetrinautAiMessage>({
    ...(aiAssistant.conversationId === undefined
      ? {}
      : { id: aiAssistant.conversationId }),
    messages: aiAssistant.messages,
    transport: diagnosticsTransport,
    // Built-in interactive commands retain AI SDK's native continuation.
    // Automatic tools and host-owned dynamic widgets coordinate an explicit
    // continuation below so stream settlement cannot duplicate their send.
    sendAutomaticallyWhen: ({ messages: currentMessages }) => {
      const completedToolStep = completedToolStepOf(currentMessages);
      if (
        suppressedAutomaticSendsRef.current !== 0 ||
        completedToolStep === null ||
        completedToolStep === continuedToolStepRef.current?.key
      ) {
        return false;
      }
      if (automaticToolTurnIsTerminated(submissionGenerationRef.current)) {
        return false;
      }
      if (explicitContinuationToolCallIdsRef.current.size !== 0) {
        return false;
      }
      if (!stopRequestedRef.current) {
        // The follow-up begins a request, which can come after an error, so
        // that error's failure stops being the latest.
        setFailedReplyId(null);
        // The follow-up's turn isn't a send's, so no earlier send awaits it.
        setAwaitedSendId(null);
        // Left pending until the follow-up's own status change lands, so hosts
        // never observe the `ready` between this check and that request.
        continuedToolStepRef.current = {
          key: completedToolStep,
          toolCallIds: completedToolCallIdsOf(currentMessages) ?? [],
          parts: replyContentOf(currentMessages.at(-1)?.parts),
        };
        return true;
      }
      withholdContinuationForStop(currentMessages);
      return false;
    },
    // Without throttling, every reasoning-delta / text-delta chunk triggers a
    // full re-render of `AiAssistantContents`, and the SDK `structuredClone`s
    // the active message on each one. For a long markdown reply that locks
    // the main thread. 80ms still feels live (≈12 updates/sec) but lets the
    // browser breathe between chunks.
    experimental_throttle: 80,
    onError: (chatError) => {
      const submissionError =
        chatError instanceof Error ? chatError : new Error(String(chatError));
      reportOperationalFailure(submissionError, "stream");
      setStreamError(submissionError);
      // `onFinish` names the reply when the failed request had one.
      setFailedReplyId(null);
      const unadmittedUserMessageId = unadmittedUserMessageIdRef.current;
      setUnadmittedUserMessageId(null);
      // Only a failure that proves the message never arrived removes it. Any
      // other failure keeps it, since a retry reuses its delivery identity.
      // A refusal proves that only for a message no earlier send may have
      // delivered.
      const outcome =
        chatError instanceof FlueChatAdmissionError
          ? admissionOutcome(chatError.failure)
          : undefined;
      if (unadmittedUserMessageId !== null && outcome === "maybe-admitted") {
        uncertainUserMessageIdsRef.current.add(unadmittedUserMessageId);
      }
      const notAdmitted =
        outcome === "not-admitted" &&
        (unadmittedUserMessageId === null ||
          !uncertainUserMessageIdsRef.current.has(unadmittedUserMessageId));
      setUnconfirmedUserMessageId(notAdmitted ? null : unadmittedUserMessageId);
      if (unadmittedUserMessageId !== null && notAdmitted) {
        setMessages((currentMessages) =>
          currentMessages.filter(
            (message) =>
              !(
                message.id === unadmittedUserMessageId &&
                message.role === "user"
              ),
          ),
        );
      }
      const recoverPendingSubmission = pendingSubmissionRecoveryRef.current;
      pendingSubmissionRecoveryRef.current = null;
      recoverPendingSubmission?.();
    },
    onFinish: ({ message, messages: finishedMessages, isAbort, isError }) => {
      pendingSubmissionRecoveryRef.current = null;
      setUnadmittedUserMessageId(null);
      if (isError) {
        // The request's own response: in the transcript once it streamed a
        // part, or when it continued the reply before it. A send refused
        // before any part has a response that never joined it.
        setFailedReplyId(
          finishedMessages.some(
            (candidate) =>
              candidate.id === message.id && candidate.role === "assistant",
          )
            ? message.id
            : null,
        );
      }
      const termination = automaticToolTerminationRef.current;
      const failed =
        termination?.generation === submissionGenerationRef.current &&
        termination.kind === "failed";
      // A server abort can finish the stream without aborting the SDK's local
      // request. Its durable metadata still rules out a clean completion.
      const ending = finishedMessages.at(-1)?.metadata;
      const completedNormally =
        !failed && !isAbort && !isError && !ending?.stopped && !ending?.failed;
      const alreadyContinuedToolStep =
        completedNormally &&
        continuedToolStepRef.current !== null &&
        completedToolStepOf(finishedMessages) ===
          continuedToolStepRef.current.key;
      // A reply may append content without opening another step, and a clean
      // follow-up may publish an empty step with its metadata. The tool IDs
      // prevent a repeat send; only the continued parts, followed by nothing
      // that is reply content, mean no reply.
      const finishedParts = finishedMessages.at(-1)?.parts ?? [];
      const noReplyToToolStep =
        completedNormally &&
        continuedToolStepRef.current !== null &&
        replyContentOf(finishedParts) === continuedToolStepRef.current.parts;
      // In-band tools continue on the server, not through sendAutomaticallyWhen.
      // A clean finish with no reply content after their result has no reply,
      // unless the turn ended on the tool and the response it closes replied
      // before it.
      const lastReplyIndex = finishedParts.findLastIndex(isReplyContent);
      const lastReplyPart = finishedParts[lastReplyIndex];
      const noReplyToServerToolStep =
        completedNormally &&
        lastReplyPart !== undefined &&
        isToolUIPart(lastReplyPart) &&
        lastReplyPart.providerExecuted === true &&
        (lastReplyPart.state === "output-available" ||
          lastReplyPart.state === "output-error") &&
        !repliedInClosingResponse(
          finishedParts,
          lastReplyIndex,
          continuedToolStepRef.current?.toolCallIds ?? [],
        );
      // A step that ended in client tool calls is followed automatically by
      // the SDK unless it was aborted or errored; that follow-up is still part
      // of this turn.
      const followUpPending =
        completedNormally &&
        !alreadyContinuedToolStep &&
        (lastAssistantMessageIsCompleteWithToolCalls({
          messages: finishedMessages,
        }) ||
          hasRunnableAutomaticToolCalls(
            finishedMessages,
            aiAssistant.automaticTools,
          ));
      setContinuationPending(followUpPending);
      if (isAbort) {
        // The SDK fires `onFinish` for every abort. Only act on a deliberate
        // Stop — clearing the chat or unmounting also aborts, and those paths
        // own their own state updates. Running here (rather than in `onStop`)
        // guarantees the stream has fully unwound, so no late chunk can revert
        // the parts we settle back to `"streaming"`.
        if (!stopRequestedRef.current) {
          return;
        }
        setStopRequested(false);

        // `stop()` only aborts the request — it leaves the active
        // reasoning/text parts in their `"streaming"` state, so the
        // elapsed-time counter and shimmer keep running. Settle them, then
        // mirror the finalized transcript into the chat and persistence.
        const finalized = finalizeStreamingMessageParts(finishedMessages);
        setMessages(finalized);
        setStreamError(null);
        aiAssistant.onMessages?.(finalized);
        setStoppedAnchor(lastMessageAnchorOf(finalized));
        return;
      }

      aiAssistant.onMessages?.(finishedMessages);
      // A rejected durable Stop remains an error even if the provider later
      // completes. Neither completion nor deferred tools may report success.
      if (failed) return;
      if (followUpPending) {
        // The turn is not over: a Stop pressed during this step must still be
        // able to withhold the follow-up, so its intent survives this step.
        return;
      }

      // A response that runs to completion clears any pending Stop intent so a
      // later incidental abort can't replay the deliberate-stop path, and
      // drops a stale "Response stopped" note left over from an earlier turn.
      setStopRequested(false);
      setStreamError(null);
      setStoppedAnchor(null);
      // Both endings without a reply end in the tool result that went
      // unanswered, so its call anchors the note.
      setNoReplyAnchor(
        !(noReplyToToolStep || noReplyToServerToolStep)
          ? null
          : lastReplyPart !== undefined && isToolUIPart(lastReplyPart)
            ? { toolCallId: lastReplyPart.toolCallId }
            : lastMessageAnchorOf(finishedMessages),
      );
    },
    // AI SDK does not auto-submit outputs added while a response is still
    // streaming. The ready-state effect below owns static tool execution.
    onToolCall: ({ toolCall }) => {
      locallyStreamedToolCallsRef.current.set(
        `${toolHostIdentityRef.current}:${toolCall.toolCallId}`,
        submissionGenerationRef.current,
      );
      setToolCallDeliveries((deliveries) => deliveries + 1);
      if (aiAssistant.inBandBrowserTools?.has(toolCall.toolName)) {
        executeIssuedBrowserCall(toolCall);
        return undefined;
      }
      if (!toolCall.dynamic) return undefined;
      if (
        aiAssistant.automaticTools?.some(
          ({ toolName }) => toolName === toolCall.toolName,
        )
      )
        return undefined;
      return executeToolCall({ toolCall });
    },
  });
  // Followed history can replace the transcript under a local ending note;
  // the note stays only while the transcript still ends in its turn.
  const noReply = endsInAnchoredTurn(messages, noReplyAnchor);
  const stopped = endsInAnchoredTurn(messages, stoppedAnchor);
  useLayoutEffect(() => {
    transcriptRef.current = messages;
  }, [messages]);
  useLayoutEffect(() => {
    toolHostIdentityRef.current = conversationId;
    addToolOutputRef.current = addToolOutput;
    sendAutomaticToolContinuationRef.current = () => sendMessage();
    return () => {
      if (addToolOutputRef.current === addToolOutput) {
        addToolOutputRef.current = null;
      }
      sendAutomaticToolContinuationRef.current = null;
      toolHostIdentityRef.current = null;
    };
  }, [addToolOutput, conversationId, sendMessage]);
  // The server can settle an issued call itself, as when it refuses one
  // before issuing it. A call whose output has arrived before its execution
  // began stops claiming: there is nothing left for this page to run.
  useEffect(() => {
    const unstarted = unstartedBrowserCallsRef.current;
    if (unstarted.size === 0) return;
    const waitingBefore = unstarted.size;
    for (const message of messages) {
      for (const part of message.parts) {
        if (
          !isToolUIPart(part) ||
          (part.state !== "output-available" && part.state !== "output-error")
        )
          continue;
        const controller = unstarted.get(part.toolCallId);
        if (controller === undefined) continue;
        unstarted.delete(part.toolCallId);
        controller.abort();
      }
    }
    if (unstarted.size !== waitingBefore)
      setWaitingBrowserCallIds(new Set(unstarted.keys()));
  }, [messages]);
  useEffect(() => {
    if (
      chatStatus !== "ready" ||
      !continuationPending ||
      pendingAutomaticToolCallExecutionsRef.current.size > 0 ||
      !lastAssistantMessageIsCompleteWithToolCalls({ messages }) ||
      automaticToolContinuationTimerRef.current !== null
    ) {
      return;
    }

    const generation = submissionGenerationRef.current;
    automaticToolContinuationTimerRef.current = setTimeout(() => {
      automaticToolContinuationTimerRef.current = null;
      if (
        generation !== submissionGenerationRef.current ||
        toolHostIdentityRef.current !== conversationId ||
        automaticToolTurnIsTerminatedRef.current(generation)
      ) {
        return;
      }
      const sendContinuation = sendAutomaticToolContinuationRef.current;
      explicitContinuationToolCallIdsRef.current.clear();
      if (sendContinuation === null) {
        setContinuationPending(false);
        const hostError = new Error("The AI assistant tool host is not ready.");
        reportOperationalFailure(hostError, "continuation");
        setStreamError(hostError);
        return;
      }
      const completedToolStep = completedToolStepOf(messages);
      continuedToolStepRef.current =
        completedToolStep === null
          ? null
          : {
              key: completedToolStep,
              toolCallIds: completedToolCallIdsOf(messages) ?? [],
              parts: replyContentOf(messages.at(-1)?.parts),
            };
      void sendContinuation().catch((caught: unknown) => {
        if (generation !== submissionGenerationRef.current) return;
        setContinuationPending(false);
        reportOperationalFailure(caught, "continuation");
        setStreamError(
          caught instanceof Error ? caught : new Error(String(caught)),
        );
      });
    }, 0);
  }, [
    automaticToolTurnIsTerminatedRef,
    chatStatus,
    continuationPending,
    conversationId,
    messages,
    reportOperationalFailure,
  ]);
  useEffect(
    () => () => {
      for (const [
        timer,
        executionKey,
      ] of automaticToolExecutionTimersRef.current) {
        clearTimeout(timer);
        // Cancelled-before-start work is claimable on StrictMode's next setup.
        automaticToolCallExecutionsRef.current.delete(executionKey);
        pendingAutomaticToolCallExecutionsRef.current.delete(executionKey);
      }
      automaticToolExecutionTimersRef.current.clear();
      if (automaticToolContinuationTimerRef.current !== null) {
        clearTimeout(automaticToolContinuationTimerRef.current);
        automaticToolContinuationTimerRef.current = null;
      }
    },
    [conversationId],
  );
  const executeToolCallRef = useLatest(executeToolCall);
  const submissionConversationIdRef = useRef(conversationId);
  useLayoutEffect(() => {
    if (submissionConversationIdRef.current === conversationId) return;
    for (const controller of experimentControllersRef.current.values())
      controller.abort();
    experimentControllersRef.current.clear();
    setExperimentStates({});
    submissionConversationIdRef.current = conversationId;
    followedMessagesRef.current = undefined;
    locallyStreamedToolCallsRef.current.clear();
    abortAndClear(automaticToolAbortsRef.current);
    explicitContinuationToolCallIdsRef.current.clear();
    submissionGenerationRef.current += 1;
    setStopRequested(false);
    setContinuationPending(false);
    setStreamError(null);
    setFailedReplyId(null);
    setDismissedNotice(null);
    setStoppedAnchor(null);
    setNoReplyAnchor(null);
    setUnconfirmedUserMessageId(null);
    setAwaitedSendId(null);
    continuedToolStepRef.current = null;
  }, [conversationId, setStopRequested]);
  const status: PetrinautAiComposerStatus =
    chatStatus === "ready" && streamError !== null
      ? "error"
      : continuationPending && chatStatus === "ready"
        ? "submitted"
        : chatStatus;

  useEffect(() => {
    if (aiAssistant.followMessages !== undefined) {
      if (
        aiAssistant.messages === undefined ||
        (chatStatus !== "ready" && chatStatus !== "error") ||
        continuationPending ||
        followedMessagesRef.current === aiAssistant.messages ||
        !aiAssistant.followMessages.canReplace()
      )
        return;
      followedMessagesRef.current = aiAssistant.messages;
      setMessages(aiAssistant.messages);
      return;
    }
    if (
      aiAssistant.messages === undefined ||
      status !== "ready" ||
      hydratedConversationIdRef.current === conversationId
    ) {
      return;
    }
    if (aiAssistant.messages.length === 0 && messages.length === 0) {
      return;
    }
    // A turn submitted before the host's history arrived is already visible
    // locally. A snapshot that predates it would erase that turn and latch, so
    // wait for a snapshot that carries every locally streamed reply.
    const canonicalMessageIds = new Set(
      aiAssistant.messages.map((message) => message.id),
    );
    if (
      messages.some(
        (message) =>
          message.role === "assistant" && !canonicalMessageIds.has(message.id),
      )
    ) {
      return;
    }
    hydratedConversationIdRef.current = conversationId;
    setMessages(aiAssistant.messages);
  }, [
    aiAssistant.followMessages,
    aiAssistant.messages,
    chatStatus,
    continuationPending,
    conversationId,
    messages,
    setMessages,
    status,
  ]);

  useEffect(() => {
    // Keyed on the SDK's own status: the derived composer status stays busy
    // for exactly the continuation this effect drives.
    if (chatStatus !== "ready") {
      return;
    }

    for (const message of messages) {
      // A stopped or failed response's unanswered calls will not get a result.
      if (message.metadata?.stopped || message.metadata?.failed) continue;
      for (const part of message.parts) {
        const isStatic = isRunnableStaticToolPart(part);
        const isAutomaticDynamic = isRunnableAutomaticDynamicToolPart(
          part,
          aiAssistant.automaticTools,
        );
        if (!isStatic && !isAutomaticDynamic) continue;
        // A tool the in-band path owns runs only there, behind its admission
        // check; running it here as well would bypass consent.
        if (
          aiAssistant.inBandBrowserTools?.has(
            isAutomaticDynamic ? part.toolName : getStaticToolName(part),
          )
        )
          continue;

        const toolCall = isAutomaticDynamic
          ? {
              dynamic: true as const,
              input: part.input,
              toolCallId: part.toolCallId,
              toolName: part.toolName,
            }
          : ({
              dynamic: false,
              input: part.input,
              toolCallId: part.toolCallId,
              toolName: getStaticToolName(part),
            } as Extract<PetrinautAiToolCall, { dynamic?: false }>);
        const executionKey = `${conversationId}:${toolCall.toolCallId}`;
        if (
          aiAssistant.followMessages !== undefined &&
          locallyStreamedToolCallsRef.current.get(executionKey) !==
            submissionGenerationRef.current
        )
          continue;
        if (automaticToolCallExecutionsRef.current.has(executionKey)) continue;
        automaticToolCallExecutionsRef.current.add(executionKey);
        pendingAutomaticToolCallExecutionsRef.current.add(executionKey);
        const generation = submissionGenerationRef.current;
        // Hydrated calls have no onFinish; claim both their execution and busy
        // state before scheduling, so another render cannot queue them again.
        setContinuationPending(true);
        const timer = setTimeout(() => {
          automaticToolExecutionTimersRef.current.delete(timer);
          if (
            generation !== submissionGenerationRef.current ||
            toolHostIdentityRef.current !== conversationId
          ) {
            pendingAutomaticToolCallExecutionsRef.current.delete(executionKey);
            return;
          }
          if (automaticToolTurnIsTerminatedRef.current(generation)) {
            pendingAutomaticToolCallExecutionsRef.current.delete(executionKey);
            return;
          }
          void Promise.resolve()
            .then(() => executeToolCallRef.current({ toolCall }))
            .catch(async (caught: unknown) => {
              pendingAutomaticToolCallExecutionsRef.current.delete(
                executionKey,
              );
              if (
                generation !== submissionGenerationRef.current ||
                toolHostIdentityRef.current !== conversationId
              )
                return;
              if (automaticToolTurnIsTerminatedRef.current(generation)) return;
              automaticToolTerminationRef.current = {
                generation,
                kind: "failed",
              };
              setFailedReplyId(
                transcriptRef.current.find((candidate) =>
                  candidate.parts.some(
                    (part) =>
                      isToolUIPart(part) &&
                      part.toolCallId === toolCall.toolCallId,
                  ),
                )?.id ?? null,
              );
              setContinuationPending(false);
              reportOperationalFailure(caught, "automatic-tool", {
                toolName: toolCall.toolName,
                toolCallId: toolCall.toolCallId,
              });
              setStreamError(
                caught instanceof Error
                  ? caught
                  : new Error(browserToolErrorText(caught)),
              );
              // An automatic-tool failure belongs to this call, not just the toast. Do
              // not let recording its error trigger an implicit continuation.
              suppressedAutomaticSendsRef.current += 1;
              await Promise.resolve()
                .then(() => {
                  const currentAddToolOutput = addToolOutputRef.current;
                  return currentAddToolOutput
                    ? addDynamicToolOutput(currentAddToolOutput, {
                        tool: toolCall.toolName,
                        toolCallId: toolCall.toolCallId,
                        state: "output-error",
                        errorText: browserToolErrorText(caught),
                      })
                    : undefined;
                })
                .catch((outputError: unknown) => {
                  // The failed call's error part could not be recorded; the
                  // toast already shows the original failure.
                  reportOperationalFailure(outputError, "tool-output", {
                    toolName: toolCall.toolName,
                    toolCallId: toolCall.toolCallId,
                  });
                })
                .then(() => {
                  suppressedAutomaticSendsRef.current -= 1;
                });
            });
        }, 0);
        automaticToolExecutionTimersRef.current.set(timer, executionKey);
      }
    }
  }, [
    aiAssistant.automaticTools,
    aiAssistant.followMessages,
    aiAssistant.inBandBrowserTools,
    automaticToolTurnIsTerminatedRef,
    chatStatus,
    conversationId,
    executeToolCallRef,
    messages,
    reportOperationalFailure,
    toolHostIdentityRef,
  ]);

  // The same authority `onInteractiveToolSubmit` checks, for widgets that act
  // on a call before submitting it.
  const deliveredHere = (toolCallId: string): boolean =>
    aiAssistant.followMessages === undefined ||
    locallyStreamedToolCallsRef.current.get(
      `${toolHostIdentityRef.current}:${toolCallId}`,
    ) === submissionGenerationRef.current;

  const displayMessages =
    aiAssistant.mapMessagesForDisplay?.(messages) ?? messages;
  const composerSubmissionStateRef = useLatest({
    addToolOutput,
    deliveredHere,
    displayMessages,
    interactiveTools: aiAssistant.interactiveTools,
    messages,
    sendMessage,
    setMessages,
    status,
  });

  const composerToolSubmissionsRef = useRef(new Set<string>());
  useEffect(() => {
    const pendingToolCallIds = new Set<string>();
    for (const message of messages) {
      for (const part of message.parts) {
        if (part.type === "dynamic-tool" && part.state === "input-available") {
          pendingToolCallIds.add(part.toolCallId);
        }
      }
    }

    for (const toolCallId of composerToolSubmissionsRef.current) {
      if (!pendingToolCallIds.has(toolCallId)) {
        composerToolSubmissionsRef.current.delete(toolCallId);
      }
    }
  }, [messages]);

  // Hosts retain this callback across transport-driven rerenders, so its
  // identity is part of the public composer-control contract. The ref keeps
  // its implementation current without forcing host controls to resubscribe.
  const submitText = useCallback<PetrinautAiComposerSubmitText>(
    async ({
      id,
      source,
      ledgerComments,
      target = "auto",
      preserveDraft = false,
      selection,
      text,
    }) => {
      const submissionText = source === "voice" ? text : text.trim();
      if (!submissionText.trim()) {
        const submissionError = new Error(
          "AI assistant text must not be empty.",
        );
        setStreamError(submissionError);
        throw submissionError;
      }

      const {
        addToolOutput: submitToolOutput,
        deliveredHere: isDeliveredHere,
        displayMessages: currentDisplayMessages,
        interactiveTools,
        messages: currentMessages,
        sendMessage: submitMessage,
        setMessages: updateMessages,
        status: currentStatus,
      } = composerSubmissionStateRef.current;
      if (isBusy(currentStatus)) {
        const submissionError = busySubmissionRefusal();
        setStreamError(submissionError);
        throw submissionError;
      }

      const mappedToolCalls = (
        target === "auto" && !ledgerComments
          ? toolCallsTakingTypedText({
              messages: currentMessages,
              displayedMessages: currentDisplayMessages,
              interactiveTools,
              deliveredHere: isDeliveredHere,
            })
          : []
      ).map(({ part, mapText }) => ({
        input: part.input,
        mapText,
        toolCallId: part.toolCallId,
        toolName: part.toolName,
      }));

      if (mappedToolCalls.length > 1) {
        const submissionError = new Error(
          "Text matches more than one pending interactive AI tool.",
        );
        setStreamError(submissionError);
        throw submissionError;
      }

      const mappedToolCall = mappedToolCalls[0];
      if (mappedToolCall) {
        if (composerToolSubmissionsRef.current.has(mappedToolCall.toolCallId)) {
          const submissionError = new Error(
            "This interactive AI tool is already being submitted.",
          );
          setStreamError(submissionError);
          throw submissionError;
        }

        let output: unknown;
        try {
          output = mappedToolCall.mapText({
            input: mappedToolCall.input,
            text: submissionText,
          });
        } catch (caught) {
          // A host `fromComposerText` threw: a host defect, not a refusal.
          reportOperationalFailure(caught, "composer-mapping", {
            toolName: mappedToolCall.toolName,
            toolCallId: mappedToolCall.toolCallId,
          });
          const submissionError =
            caught instanceof Error ? caught : new Error(String(caught));
          setStreamError(submissionError);
          throw submissionError;
        }

        if (source !== "voice" && !preserveDraft) {
          setInput("");
        }
        setStreamError(null);
        setDismissedNotice(null);
        setStoppedAnchor(null);
        setNoReplyAnchor(null);
        continuedToolStepRef.current = null;
        setStopRequested(false);
        submissionGenerationRef.current += 1;
        setFailedReplyId(null);
        setAwaitedSendId(null);
        composerToolSubmissionsRef.current.add(mappedToolCall.toolCallId);
        countSend();
        try {
          await addMappedToolOutput({
            addToolOutput: submitToolOutput,
            currentMessages,
            params: {
              output,
              tool: mappedToolCall.toolName,
              toolCallId: mappedToolCall.toolCallId,
            },
            source,
            updateMessages,
          });
        } catch (caught) {
          composerToolSubmissionsRef.current.delete(mappedToolCall.toolCallId);
          reportOperationalFailure(caught, "tool-output", {
            toolName: mappedToolCall.toolName,
            toolCallId: mappedToolCall.toolCallId,
          });
          const submissionError =
            caught instanceof Error ? caught : new Error(String(caught));
          setStreamError(submissionError);
          throw submissionError;
        }

        return {
          kind: "interactive-tool",
          toolCallId: mappedToolCall.toolCallId,
        };
      }

      const messageId = id ?? generateId();
      // A host retry reuses its delivery identity so Flue can deduplicate it;
      // replace the unconfirmed local copy rather than showing it twice.
      if (
        id !== undefined &&
        currentMessages.some(
          (message) => message.id === id && message.role === "user",
        )
      ) {
        updateMessages((latestMessages) =>
          latestMessages.filter(
            (message) => !(message.id === id && message.role === "user"),
          ),
        );
      }
      if (source !== "voice" && !preserveDraft) {
        setInput("");
      }
      setStreamError(null);
      setDismissedNotice(null);
      setStoppedAnchor(null);
      setNoReplyAnchor(null);
      continuedToolStepRef.current = null;
      setStopRequested(false);
      abortAndClear(automaticToolAbortsRef.current);
      explicitContinuationToolCallIdsRef.current.clear();
      submissionGenerationRef.current += 1;
      setFailedReplyId(null);
      setUnadmittedUserMessageId(messageId);
      setAwaitedSendId(messageId);
      countSend();
      setUnconfirmedUserMessageId(null);
      await submitMessage(
        {
          id: messageId,
          ...(source === "voice" || ledgerComments
            ? {
                metadata: {
                  ...(source === "voice" ? { source } : {}),
                  ...(ledgerComments ? { ledgerComments } : {}),
                },
              }
            : {}),
          parts: [{ text: submissionText, type: "text" }],
          role: "user",
        },
        selection === undefined
          ? undefined
          : { body: { [selectionContextKey]: selection } },
      );
      return { kind: "message", messageId };
    },
    [
      composerSubmissionStateRef,
      countSend,
      reportOperationalFailure,
      setInput,
      setStopRequested,
      setUnadmittedUserMessageId,
    ],
  );

  const stopStateRef = useLatest({
    requestStop: aiAssistant.requestStop,
    status,
    stop,
  });

  const readSelection = useCallback(() => {
    const items = editorRef.current.navigation.get().selection;
    const net = document.net.get();
    return { items, labels: items.map((item) => itemLabel(net, item)) };
  }, [document.net, editorRef]);

  const submitVoiceInput = useCallback<
    PetrinautAiVoiceModeContext["submitVoiceInput"]
  >(
    (voiceInput) => {
      if (queuedVoiceInputRef.current) {
        return Promise.reject(
          new Error("The previous voice input is still being submitted."),
        );
      }
      const currentStatus = composerSubmissionStateRef.current.status;
      if (currentStatus === "error") {
        return Promise.reject(
          new Error("Voice mode is not ready to accept input."),
        );
      }
      if (currentStatus === "ready") {
        return submitText({ ...voiceInput, source: "voice" });
      }

      const { signal } = voiceInput;
      if (signal?.aborted) {
        return Promise.reject(voiceInputWithdrawn(signal));
      }

      setVoiceInputQueued(true);
      return new Promise((resolve, reject) => {
        const withdraw = (): void => {
          // Only the entry still holding this input may be withdrawn; a
          // dequeued input has already been handed to the composer.
          if (queuedVoiceInputRef.current?.input !== voiceInput) {
            return;
          }
          queuedVoiceInputRef.current = null;
          setVoiceInputQueued(false);
          reject(voiceInputWithdrawn(signal));
        };
        signal?.addEventListener("abort", withdraw, { once: true });
        queuedVoiceInputRef.current = {
          input: voiceInput,
          reject,
          release: () => signal?.removeEventListener("abort", withdraw),
          resolve,
        };
      });
    },
    [composerSubmissionStateRef, submitText],
  );

  useEffect(() => {
    const queued = queuedVoiceInputRef.current;
    if (!queued) {
      return;
    }
    if (status === "error") {
      queuedVoiceInputRef.current = null;
      // eslint-disable-next-line react/set-state-in-effect -- settling the queued input's promise is the effect; the flag follows it.
      setVoiceInputQueued(false);
      queued.release();
      queued.reject(new Error("Voice mode could not accept that input."));
      return;
    }
    if (status !== "ready") {
      return;
    }

    queuedVoiceInputRef.current = null;
    setVoiceInputQueued(false);
    queued.release();
    void submitText({ ...queued.input, source: "voice" }).then(
      (result) => queued.resolve(result),
      (caught: unknown) => queued.reject(caught),
    );
  }, [status, submitText]);

  useEffect(
    () => () => {
      const queued = queuedVoiceInputRef.current;
      queued?.release();
      queued?.reject(new Error("The voice conversation changed."));
      queuedVoiceInputRef.current = null;
      setVoiceInputQueued(false);
    },
    [conversationId],
  );

  // Like submitText, stop is exposed to host controls and must stay stable.
  const stopComposer = useCallback(async () => {
    const {
      requestStop,
      status: currentStatus,
      stop: stopCurrentResponse,
    } = stopStateRef.current;
    if (!isBusy(currentStatus)) {
      return;
    }

    const generation = submissionGenerationRef.current;
    automaticToolTerminationRef.current = { generation, kind: "stopped" };
    abortAndClear(automaticToolAbortsRef.current);
    for (const controller of experimentControllersRef.current.values())
      controller.abort();
    setStopRequested(true);
    if (requestStop !== undefined) {
      try {
        const result = await requestStop();
        if (submissionGenerationRef.current !== generation) {
          // A newer turn started while the durable stop was in flight; that
          // turn owns its own Stop and must not inherit this result.
          return;
        }
        if (result === "stop-requested") {
          await stopCurrentResponse();
        }
      } catch (caught) {
        if (submissionGenerationRef.current !== generation) {
          return;
        }
        automaticToolTerminationRef.current = { generation, kind: "failed" };
        setStopRequested(false);
        setContinuationPending(false);
        setStoppedAnchor(null);
        reportOperationalFailure(caught, "stop");
        setStreamError(
          caught instanceof Error ? caught : new Error(String(caught)),
        );
      }
      return;
    }
    await stopCurrentResponse();
  }, [reportOperationalFailure, setStopRequested, stopStateRef]);

  const submitUserText = useCallback(
    (
      text: string,
      target: "auto" | "message" = "auto",
      preserveDraft = false,
    ) => {
      if (!text.trim() || voiceHandoffPendingRef.current) {
        return;
      }

      const restoreInputAfterFailure = () => {
        setInput((currentInput) => currentInput || text);
      };
      const submitAndRecover = async () => {
        pendingSubmissionRecoveryRef.current = restoreInputAfterFailure;
        try {
          await submitText({ target, text, preserveDraft });
        } catch (caught) {
          if (
            pendingSubmissionRecoveryRef.current === restoreInputAfterFailure
          ) {
            pendingSubmissionRecoveryRef.current = null;
          }
          const submissionError =
            caught instanceof Error ? caught : new Error(String(caught));
          setStreamError(submissionError);
          restoreInputAfterFailure();
        }
      };

      if (interactionModeRef.current !== "voice" && !voiceActiveRef.current) {
        void submitAndRecover();
        return;
      }

      const controls = voiceModeControlsRef.current;
      if (controls === null) {
        setStreamError(
          new Error(
            "Voice mode could not stop safely. End Voice mode and retry.",
          ),
        );
        return;
      }

      voiceHandoffPendingRef.current = true;
      setVoiceHandoffPending(true);
      selectInteractionMode("text");

      let voiceEnd: Promise<void>;
      try {
        voiceEnd = controls.end();
      } catch (caught) {
        const invalidationError =
          caught instanceof Error ? caught : new Error(String(caught));
        setStreamError(invalidationError);
        restoreInputAfterFailure();
        voiceHandoffPendingRef.current = false;
        setVoiceHandoffPending(false);
        selectInteractionMode("voice");
        return;
      }

      void voiceEnd
        .catch(() => {
          // Generation invalidation happens synchronously at the start of end().
          // A later disconnect failure must not discard the typed fallback.
        })
        .then(() => {
          setVoiceActive(false);
          return submitAndRecover();
        })
        .finally(() => {
          voiceHandoffPendingRef.current = false;
          setVoiceHandoffPending(false);
          setComposerFocusRequest((request) => request + 1);
        });
    },
    [selectInteractionMode, setInput, setVoiceActive, submitText],
  );

  useEffect(() => {
    if (
      interactionMode === "voice" &&
      aiAssistant.renderVoiceMode === undefined
    ) {
      // eslint-disable-next-line react/set-state-in-effect -- the mode setter also moves a ref and the voice dock, so it cannot run during render.
      selectInteractionMode("text");
    }
  }, [aiAssistant.renderVoiceMode, interactionMode, selectInteractionMode]);

  useEffect(() => {
    const trimmedInitialMessage = initialMessage?.trim();
    if (!trimmedInitialMessage) {
      submittedInitialMessageRef.current = null;
      return;
    }

    if (!isAiAssistantOpen) {
      return;
    }

    if (submittedInitialMessageRef.current === trimmedInitialMessage) {
      return;
    }

    submittedInitialMessageRef.current = trimmedInitialMessage;
    onInitialMessageConsumed?.();
    setInput("");
    setStreamError(null);
    setStoppedAnchor(null);
    setStopRequested(false);

    // The prompt is typed, so the panel returns to text. An active Voice
    // session still ends before the message goes.
    selectInteractionMode("text");
    submitUserText(trimmedInitialMessage);
  }, [
    initialMessage,
    isAiAssistantOpen,
    onInitialMessageConsumed,
    selectInteractionMode,
    setInput,
    setStopRequested,
    submitUserText,
  ]);

  const composerControlContext: PetrinautAiComposerControlContext = {
    conversationId,
    inputMode: interactionMode,
    messages,
    status,
    stopped,
    stop: stopComposer,
    submitText,
    reportExperimentRunning,
  };
  const composerControl = aiAssistant.renderComposerControl?.(
    // eslint-disable-next-line react/refs -- the context's callbacks read refs when called, not while rendering; see the "use no memo" comment above.
    composerControlContext,
  );
  const composerStatus = aiAssistant.renderComposerStatus?.(
    // eslint-disable-next-line react/refs -- the context's callbacks read refs when called, not while rendering; see the "use no memo" comment above.
    composerControlContext,
  );
  // eslint-disable-next-line react/refs -- the context's callbacks read refs when called, not while rendering; see the "use no memo" comment above.
  const voiceMode = aiAssistant.renderVoiceMode?.({
    ...composerControlContext,
    canAcceptVoiceInput: !voiceInputQueued,
    inputMode: interactionMode,
    isAiAssistantOpen,
    readSelection,
    registerVoiceModeControls,
    registerVoiceModeSessionControls,
    reportVoiceSessionState,
    setInputMode: requestInputMode,
    setVoiceActive,
    submitVoiceInput,
  });

  const onClearMessages = () => {
    abortAndClear(automaticToolAbortsRef.current);
    for (const controller of experimentControllersRef.current.values())
      controller.abort();
    experimentControllersRef.current.clear();
    setExperimentStates({});
    explicitContinuationToolCallIdsRef.current.clear();
    submissionGenerationRef.current += 1;
    setFailedReplyId(null);
    // Clearing aborts any in-flight response too, which fires `onFinish`
    // with `isAbort`. Drop the stop flag first so that handler treats this
    // as an incidental abort and doesn't repopulate or persist the
    // transcript we're about to wipe.
    setStopRequested(false);
    if (isBusy(status)) {
      void stop();
    }
    setInput("");
    setStreamError(null);
    // The dismissal stays: `useChat` keeps its `error` until the next submit,
    // so resetting it here would show the dismissed notice again.
    setStoppedAnchor(null);
    setNoReplyAnchor(null);
    setUnconfirmedUserMessageId(null);
    setAwaitedSendId(null);
    continuedToolStepRef.current = null;
    setContinuationPending(false);
    setMessages([]);
    aiAssistant.onMessages?.([]);
    aiAssistant.onClearMessages?.();
  };

  const onInteractiveToolSubmit: OnInteractiveToolSubmit = ({
    toolCallId,
    toolName,
    output,
  }) => {
    // Widgets (including built-in layout consent) can outlive their stream.
    // Observed/reloaded calls must not gain authority through completion.
    if (
      aiAssistant.followMessages !== undefined &&
      locallyStreamedToolCallsRef.current.get(
        `${toolHostIdentityRef.current}:${toolCallId}`,
      ) !== submissionGenerationRef.current
    ) {
      return Promise.reject(
        new Error("This observed AI tool is display-only."),
      );
    }
    if (!isPetrinautAiCommandToolName(toolName)) {
      if (
        !aiAssistant.interactiveTools?.some(
          (tool) => tool.toolName === toolName,
        )
      ) {
        throw new Error(`Unknown AI tool: ${toolName}`);
      }
      countSend();
      setAwaitedSendId(null);

      // Retain suppression through stream settlement: addToolOutput skips
      // its own continuation while streaming, but AI SDK checks again when
      // the stream reaches ready. The ready-state effect owns the one send.
      explicitContinuationToolCallIdsRef.current.add(toolCallId);
      return addDynamicToolOutput(addToolOutput, {
        tool: toolName,
        toolCallId,
        output,
      }).then(
        () => {
          setContinuationPending(true);
        },
        (caught: unknown) => {
          explicitContinuationToolCallIdsRef.current.delete(toolCallId);
          throw caught;
        },
      );
    }

    countSend();
    setAwaitedSendId(null);
    const petrinautOutput = output as AiToolOutput;

    // applyAutoLayout is the only interactive command today. The widget
    // signals "apply" by passing `{ applied: true }`; we still need to
    // run the command to compute the real commitCount before reporting
    // the outcome to the AI. Decline outputs are forwarded verbatim.
    if (petrinautOutput.applied !== true) {
      safelyAddToolOutput(addToolOutput, {
        tool: toolName,
        toolCallId,
        output: petrinautOutput,
      });
      return;
    }

    // Refuse at submit when the editor turned read-only after consent
    // showed, as the built-in guard did; the edit refuses on its own too.
    const readOnlyAtSubmit = editRefusal(toolName);
    if (readOnlyAtSubmit !== null) {
      safelyAddToolOutput(addToolOutput, {
        tool: toolName,
        toolCallId,
        output: {
          applied: false,
          blocked: readOnlyAtSubmit.kind,
          reason: formatReadOnlyReason(readOnlyAtSubmit),
        } satisfies AiToolOutput,
      });
      return;
    }

    void assistantDocument(
      conversationId,
      submissionGenerationRef.current,
      toolCallId,
    )
      .edit.applyAutoLayout()
      .then((result) => {
        safelyAddToolOutput(addToolOutput, {
          tool: toolName,
          toolCallId,
          output: result.applied
            ? toPetrinautAiToolOutput(
                summarizeApplyAutoLayout({
                  commitCount: result.value.commitCount,
                }),
              )
            : toBlockedOutput(result.reason),
        });
      });
  };

  const isRunning = isBusy(status);
  // Read from the conversation's own messages, not the host's display of
  // them, which may leave the sent message or its reply out.
  const awaitingReplyToSend =
    awaitedSendId !== null && !replyFollows(messages, awaitedSendId);
  const wasRunningRef = useRef(isRunning);
  useEffect(() => {
    const turnEnded = wasRunningRef.current && !isRunning;
    wasRunningRef.current = isRunning;
    if (awaitedSendId !== null && (turnEnded || !awaitingReplyToSend)) {
      setAwaitedSendId(null);
    }
  }, [isRunning, awaitingReplyToSend, awaitedSendId]);
  const toolApprovals = aiAssistant.toolApprovals;
  const pendingApprovals = useSyncExternalStore(
    toolApprovals?.subscribe ?? subscribeToNothing,
    toolApprovals?.getPendingSnapshot ?? readNoPendingApprovals,
  );
  // Read while rendering the view: a failed automatic tool or durable Stop
  // records its termination before the error that renders it.
  const automaticToolTurnFailed = () => {
    const termination = automaticToolTerminationRef.current;
    return (
      termination?.kind === "failed" &&
      termination.generation === submissionGenerationRef.current
    );
  };
  const lastTurnFailed =
    // eslint-disable-next-line react/refs -- the termination is read while rendering the view, as above; this hook opts out of the compiler.
    chatStatus === "error" || (status === "error" && automaticToolTurnFailed());
  const latestError = streamError ?? error;
  // The error the view's notice shows, minus a dismissed one.
  const shownError = latestError === dismissedNotice ? undefined : latestError;
  // Typed text with target "auto" would answer a pending tool, as `submitText`
  // decides.
  const typedTextAnswersTool =
    // eslint-disable-next-line react/refs -- `deliveredHere` reads the delivery refs while rendering, as the view below does.
    toolCallsTakingTypedText({
      messages,
      displayedMessages: displayMessages,
      interactiveTools: aiAssistant.interactiveTools,
      deliveredHere,
    }).length > 0;
  // Rebuilt on every render from the controller's whole state, then kept
  // identical by comparison below rather than memoised on a dependency list.
  // eslint-disable-next-line react/refs -- `deliveredHere` reads the delivery refs while rendering the view, as the panel's contents do when they call it.
  const candidateView = conversationViewOf({
    messages: displayMessages,
    isRunning,
    stoppedMessageId: anchoredMessageIdOf(messages, stoppedAnchor),
    noReplyMessageId: anchoredMessageIdOf(messages, noReplyAnchor),
    failedMessageId: lastTurnFailed ? failedReplyId : null,
    sendingMessageId: sendingUserMessageId,
    awaitingReplyToSend,
    unconfirmedMessageId: unconfirmedUserMessageId,
    stopPending,
    calls: {
      isBrowserTool: (toolName) =>
        aiAssistant.inBandBrowserTools?.has(toolName) === true,
      waiting: waitingBrowserCallIds,
      deliveredHere,
      approvals:
        toolApprovals === undefined
          ? undefined
          : {
              pending: pendingApprovals,
              approvalState: toolApprovals.approvalState,
              refusedByPerson: toolApprovals.refusedByPerson,
              optionsFor: approvalOptionsFor,
            },
    },
    outOfDate: aiAssistant.messagesOutOfDate === true,
    notice: shownError,
  });
  const bridgeHandlersRef = useLatest<BridgeHandlers>({
    isRunning: () => isBusy(composerSubmissionStateRef.current.status),
    refuseBusySend: () => setStreamError(busySubmissionRefusal()),
    // The composer cleared its text when it sent, so the bridge doesn't clear
    // it again once the send is accepted: were accepting asynchronous, a
    // second clear would wipe text typed in between. A failed send still
    // restores the text.
    submitTypedText: (text) => submitUserText(text, "auto", true),
    stop: () => {
      void stopComposer();
    },
    resolveApproval: (toolCallId, kind) => {
      // `false` means the call left the gate since the thread drew it; the
      // next view shows where it stands, so there is nothing to undo.
      toolApprovals?.resolve(toolCallId, kind);
    },
    // Sends again under the message's own id, so Flue can deduplicate it and
    // the panel replaces its local copy.
    retrySend: (messageId) => {
      if (messageId !== unconfirmedUserMessageId) return;
      const message = composerSubmissionStateRef.current.messages.find(
        (candidate) => candidate.id === messageId && candidate.role === "user",
      );
      const text = message && messageTextOf(message.parts);
      if (!text) return;
      void submitText({
        id: messageId,
        target: "message",
        preserveDraft: true,
        text,
      }).catch((caught: unknown) => {
        setStreamError(
          caught instanceof Error ? caught : new Error(String(caught)),
        );
      });
    },
    dismissNotice: () => setDismissedNotice(latestError ?? null),
  });
  // eslint-disable-next-line react/refs -- the handlers are read when an action runs, not while rendering.
  const [sourceStore] = useState(() =>
    createConversationSourceStore(
      () => bridgeHandlersRef.current,
      candidateView,
    ),
  );
  // The published view changes only when something it shows changed.
  const view = sourceStore.update(candidateView);
  useLayoutEffect(() => {
    sourceStore.publish();
  }, [sourceStore, view]);

  return {
    source: sourceStore.source,
    composerHandleRef,
    panel: {
      awaitingReplyToSend,
      composerControl,
      composerFocusRequest,
      composerStatus,
      deliveredHere,
      displayMessages,
      experimentStates,
      hostExperimentRunning: hostExperimentReport?.running ?? false,
      inputMode: interactionMode,
      messages,
      noReply,
      onCancelExperiment: cancelExperiment,
      onClearMessages,
      onInputModeChange: selectInteractionMode,
      onInteractiveToolSubmit,
      sendCount,
      status,
      stopped,
      submitUserText,
      toolCallDeliveries,
      typedTextAnswersTool,
      voiceActive,
      voiceHandoffPending,
      voiceMode,
    },
  };
};
