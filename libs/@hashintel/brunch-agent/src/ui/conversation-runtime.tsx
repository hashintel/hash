import {
  AssistantRuntimeProvider,
  AuiConfig,
  Tools,
  useAssistantDataUI,
  useAssistantToolUI,
  useAuiState,
  useExternalStoreRuntime,
  type AssistantRuntime,
  type ExternalStoreAdapter,
  type RespondToToolApprovalOptions,
  type ThreadMessageLike,
  type ThreadSuggestion,
  type Toolkit,
} from "@assistant-ui/react";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { promptToResend } from "./conversation-runtime/prompt-to-resend";
import {
  hasPendingApproval,
  toThreadMessages,
  type ToThreadMessagesOptions,
} from "./conversation-runtime/to-thread-messages";
import { messageTextOf } from "./shared/message-text";

import type {
  ApprovalOptionKind,
  ConversationActions,
  ConversationSource,
  ConversationView,
} from "../client/conversation/conversation-view";
import type { ConversationBlock } from "./conversation-runtime/conversation-block";

export { latestReplyOf } from "./conversation-runtime/latest-reply";
export { promptToResend } from "./conversation-runtime/prompt-to-resend";
export { messageTextOf } from "./shared/message-text";

export type ConversationExtras = Pick<
  ConversationView,
  "calls" | "stopPending" | "outOfDate" | "notice"
> &
  Pick<ConversationActions, "retrySend" | "dismissNotice">;

/** Whether answering with an option of each kind Brunch offers approves the call. */
export const approvedByKind: Record<ApprovalOptionKind, boolean> = {
  "allow-once": true,
  "allow-always": true,
  "reject-once": false,
};

/** An approval without options is a plain decision: allow once or refuse once. */
const plainDecision = [
  { id: "allow-once", kind: "allow-once" },
  { id: "reject-once", kind: "reject-once" },
] as const;

export const isApprovalOptionKind = (
  kind: string,
): kind is ApprovalOptionKind => Object.hasOwn(approvedByKind, kind);

/** The tool call whose converted part carries the approval with this id. */
const toolCallWithApproval = (
  view: ConversationView,
  options: ToThreadMessagesOptions,
  approvalId: string,
) => {
  for (const message of toThreadMessages(view, options)) {
    if (typeof message.content === "string") {
      continue;
    }
    for (const part of message.content) {
      if (
        part.type === "tool-call" &&
        part.toolCallId !== undefined &&
        part.approval?.id === approvalId
      ) {
        return { toolCallId: part.toolCallId, approval: part.approval };
      }
    }
  }
  return undefined;
};

/**
 * Translates an answer the runtime accepted into the source's terms. It reads
 * the converted part, with the converter's own rule for a pending approval:
 * assistant-ui checks the part only for an answer given through the part, and
 * the source may have a newer view than the part the answer was given on.
 */
const toApprovalResponse = (
  view: ConversationView,
  options: ToThreadMessagesOptions,
  { approvalId, approved, optionId }: RespondToToolApprovalOptions,
) => {
  const answeredWith =
    optionId === undefined
      ? `no option and approved: ${approved}`
      : `option "${optionId}" and approved: ${approved}`;
  const call = toolCallWithApproval(view, options, approvalId);
  if (call === undefined || !hasPendingApproval(call)) {
    throw new Error(
      `Tool call "${approvalId}" was answered with ${answeredWith}, but ${
        call === undefined
          ? "no tool call carries that approval"
          : "its approval is not pending"
      }`,
    );
  }
  const offers = call.approval.options ?? plainDecision;
  const offered = offers.map((option) => option.id);
  const answered = optionId ?? (approved ? "allow-once" : "reject-once");
  const kind = offers.find((option) => option.id === answered)?.kind;
  // assistant-ui's core takes `approved` over the option's kind when both are
  // given and never checks a bare `approved` against the options, so both
  // checks are made here.
  if (kind === undefined || !isApprovalOptionKind(kind)) {
    throw new Error(
      `Tool call "${approvalId}" was answered with ${answeredWith}, ${
        optionId === undefined ? `which stands for "${answered}", ` : ""
      }but it offers only ${JSON.stringify(offered)}`,
    );
  }
  if (approvedByKind[kind] !== approved) {
    throw new Error(
      `Tool call "${approvalId}" was answered with ${answeredWith}, but that option decides approved: ${approvedByKind[kind]}; it offers ${JSON.stringify(offered)}`,
    );
  }
  return { toolCallId: call.toolCallId, kind };
};

const ToolBlock = ({
  block,
}: {
  block: Extract<ConversationBlock, { kind: "tool" }>;
}) => {
  useAssistantToolUI({ toolName: block.toolName, render: block.render });
  return null;
};

const DataBlock = ({
  block,
}: {
  block: Extract<ConversationBlock, { kind: "data" }>;
}) => {
  useAssistantDataUI({ name: block.name, render: block.render });
  return null;
};

const noBlocks: readonly ConversationBlock[] = [];

/**
 * Stable across renders: assistant-ui drops its conversion cache whenever
 * `convertMessage` changes identity.
 */
const keepMessage = (message: ThreadMessageLike) => message;

/**
 * Sends a prompt as a new user message. It must always send a message, never
 * answer a pending tool with the text as the composer's send may.
 */
export type ResendPrompt = (message: { readonly text: string }) => void;

export type ConversationRuntimeProviderProps = {
  readonly source: ConversationSource;
  readonly blocks?: readonly ConversationBlock[];
  /**
   * Sends a prompt again as a new message, for Retry: assistant-ui's reload of
   * an answer resends the prompt `promptToResend` finds before it. Without it
   * the thread offers no Retry.
   */
  readonly resendPrompt?: ResendPrompt;
  /** What the thread offers to send, such as a host's prompt chips. */
  readonly suggestions?: readonly ThreadSuggestion[];
  /**
   * The thread's tool UIs, by tool name. Brunch's tools run on its server or
   * in the host, so an entry only draws its calls: it describes nothing to a
   * model and runs nothing. Keep its identity stable, since a new toolkit
   * registers every entry again.
   */
  readonly toolkit?: Toolkit;
  /** Takes a result a tool UI adds with `addResult`. */
  readonly onAddToolResult?: ExternalStoreAdapter["onAddToolResult"];
  readonly children?: ReactNode;
} & ToThreadMessagesOptions;

export const ConversationRuntimeProvider = ({
  source,
  blocks = noBlocks,
  resendPrompt,
  suggestions,
  toolkit,
  onAddToolResult,
  hiddenToolNames,
  awaitsPerson,
  children,
}: ConversationRuntimeProviderProps) => {
  const view = useSyncExternalStore(source.subscribe, source.getView);
  // Reload hands over the id of the message before the answer; the prompt
  // is read from the thread's own messages, as the thread's Retry rule reads it.
  const runtimeRef = useRef<AssistantRuntime | null>(null);
  const { actions } = source;
  const { calls, stopPending, outOfDate, notice } = view;
  const { retrySend, dismissNotice } = actions;
  const extras = useMemo(
    (): ConversationExtras => ({
      calls,
      stopPending,
      outOfDate,
      notice,
      retrySend,
      dismissNotice,
    }),
    [calls, stopPending, outOfDate, notice, retrySend, dismissNotice],
  );
  // The thread and the approval handler convert with the same options, so
  // the handler takes an answer only for a call the thread shows.
  const threadOptions = useMemo(
    (): ToThreadMessagesOptions => ({ hiddenToolNames, awaitsPerson }),
    [hiddenToolNames, awaitsPerson],
  );
  const messages = useMemo(
    () => toThreadMessages(view, threadOptions),
    [view, threadOptions],
  );
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: keepMessage,
    isRunning: view.isRunning,
    isSendDisabled: view.isRunning,
    onNew: async (message) =>
      actions.send({ text: messageTextOf(message.content) }),
    onReload:
      resendPrompt === undefined
        ? undefined
        : async (parentId) => {
            const messages = runtimeRef.current?.thread.getState().messages;
            const prompt =
              messages === undefined
                ? undefined
                : promptToResend(messages, parentId);
            if (prompt !== undefined) resendPrompt({ text: prompt });
          },
    // assistant-ui installs these handlers in an effect, so they can run after
    // the source has a newer view: each reads the source's view when it runs,
    // not the one from this render.
    onCancel: view.mayStop
      ? async () => {
          if (source.getView().mayStop) {
            actions.stop();
          }
        }
      : undefined,
    onRespondToToolApproval: (response) =>
      actions.respondToApproval(
        toApprovalResponse(source.getView(), threadOptions, response),
      ),
    onAddToolResult,
    suggestions,
    extras,
  });
  const config = useMemo(
    () =>
      toolkit === undefined
        ? undefined
        : // assistant-ui's resources are factories, called without `new`.
          // eslint-disable-next-line new-cap
          AuiConfig({ tools: Tools({ toolkit }) }),
    [toolkit],
  );
  useLayoutEffect(() => {
    runtimeRef.current = runtime;
  }, [runtime]);
  return (
    <AssistantRuntimeProvider runtime={runtime} config={config}>
      {blocks.map((block) =>
        block.kind === "tool" ? (
          <ToolBlock key={`tool:${block.toolName}`} block={block} />
        ) : (
          <DataBlock key={`data:${block.name}`} block={block} />
        ),
      )}
      {children}
    </AssistantRuntimeProvider>
  );
};

/** Reads Brunch's extras from inside `ConversationRuntimeProvider`. */
export const useConversationExtras = <Selected,>(
  selector: (extras: ConversationExtras) => Selected,
): Selected =>
  // The provider is the only writer of the thread's extras.
  useAuiState((state) => selector(state.thread.extras as ConversationExtras));
