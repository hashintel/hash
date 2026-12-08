import {
  AssistantRuntimeProvider,
  useAssistantDataUI,
  useAssistantToolUI,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
  type RespondToToolApprovalOptions,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { useMemo, useSyncExternalStore, type ReactNode } from "react";

import { toThreadMessages } from "./conversation-runtime/to-thread-messages";

import type {
  ApprovalOptionKind,
  ConversationActions,
  ConversationSource,
  ConversationView,
} from "../client/conversation/conversation-view";
import type { ConversationBlock } from "./conversation-runtime/conversation-block";

export type ConversationExtras = Pick<
  ConversationView,
  "calls" | "stopPending" | "outOfDate" | "notice"
> &
  Pick<ConversationActions, "retrySend" | "dismissNotice">;

const approvedByKind: Record<ApprovalOptionKind, boolean> = {
  "allow-once": true,
  "allow-always": true,
  "reject-once": false,
};

/** `toThreadMessages` gives each approval the call's id and each option its kind as id. */
const toApprovalResponse = (
  calls: ConversationView["calls"],
  { approvalId, approved, optionId }: RespondToToolApprovalOptions,
) => {
  const answeredWith =
    optionId === undefined
      ? `no option and approved: ${approved}`
      : `option "${optionId}" and approved: ${approved}`;
  const call = calls[approvalId];
  if (call?.status !== "awaiting-consent") {
    throw new Error(
      `Tool call "${approvalId}" was answered with ${answeredWith}, but it is not awaiting consent; ${
        call === undefined
          ? "it has no entry"
          : `its status is "${call.status}"`
      }`,
    );
  }
  const { options } = call.approval;
  const answered = optionId ?? (approved ? "allow-once" : "reject-once");
  const kind = options.find((offered) => offered === answered);
  if (kind === undefined) {
    throw new Error(
      `Tool call "${approvalId}" was answered with ${answeredWith}, ${
        optionId === undefined ? `which stands for "${answered}", ` : ""
      }but it offers only ${JSON.stringify(options)}`,
    );
  }
  if (approvedByKind[kind] !== approved) {
    throw new Error(
      `Tool call "${approvalId}" was answered with ${answeredWith}, but that option decides approved: ${approvedByKind[kind]}; it offers ${JSON.stringify(options)}`,
    );
  }
  return { toolCallId: approvalId, kind };
};

const textOf = (message: AppendMessage) =>
  message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");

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

export const ConversationRuntimeProvider = ({
  source,
  blocks = noBlocks,
  children,
}: {
  source: ConversationSource;
  blocks?: readonly ConversationBlock[];
  children?: ReactNode;
}) => {
  const view = useSyncExternalStore(source.subscribe, source.getView);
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
  const messages = useMemo(() => toThreadMessages(view), [view]);
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: keepMessage,
    isRunning: view.isRunning,
    isSendDisabled: view.isRunning,
    onNew: async (message) => actions.send({ text: textOf(message) }),
    onCancel: view.mayStop ? async () => actions.stop() : undefined,
    // Read at the answer, not from this render: assistant-ui installs the
    // handler in an effect, so it can run after the source has a newer view.
    onRespondToToolApproval: (response) =>
      actions.respondToApproval(
        toApprovalResponse(source.getView().calls, response),
      ),
    extras,
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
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
