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

/** What `useConversationExtras` reads: the view, plus its actions. */
export type ConversationExtras = ConversationView & {
  readonly actions: ConversationActions;
};

const approvalOptionKinds: readonly string[] = [
  "allow-once",
  "allow-always",
  "reject-once",
] satisfies readonly ApprovalOptionKind[];

const isApprovalOptionKind = (value: string): value is ApprovalOptionKind =>
  approvalOptionKinds.includes(value);

/** `toThreadMessages` gives each approval the call's id and each option its kind as id. */
const toApprovalResponse = ({
  approvalId,
  approved,
  optionId,
}: RespondToToolApprovalOptions) => ({
  toolCallId: approvalId,
  kind:
    optionId !== undefined && isApprovalOptionKind(optionId)
      ? optionId
      : approved
        ? ("allow-once" as const)
        : ("reject-once" as const),
});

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

/**
 * Builds assistant-ui's runtime over a `ConversationSource`, as decision record
 * 5.2 says, and mounts the host's blocks as tool and data UIs. The runtime
 * never runs a tool, edits, reloads or resumes. Its extras are the view plus
 * its actions, read through `useConversationExtras`.
 */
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
  const extras = useMemo(
    (): ConversationExtras => ({ ...view, actions }),
    [view, actions],
  );
  const messages = useMemo(() => toThreadMessages(view), [view]);
  const runtime = useExternalStoreRuntime({
    messages,
    convertMessage: keepMessage,
    isRunning: view.isRunning,
    isSendDisabled: view.isRunning,
    onNew: async (message) => actions.send({ text: textOf(message) }),
    onCancel: view.mayStop ? async () => actions.stop() : undefined,
    onRespondToToolApproval: (response) =>
      actions.respondToApproval(toApprovalResponse(response)),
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
