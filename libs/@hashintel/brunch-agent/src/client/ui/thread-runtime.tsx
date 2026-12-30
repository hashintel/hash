import {
  AssistantRuntimeProvider,
  AuiConfig,
  Tools,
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

import { approvedByKind } from "../thread/approval";
import { messageTextOf, promptToResend } from "../thread/reading";
import {
  pendingApprovalOptionsOf,
  toThreadMessages,
  type ToThreadMessagesOptions,
} from "../thread/to-thread-messages";

import type { ThreadSource, ThreadView } from "../thread/view";
import type { ThreadExtras } from "./shared/thread-extras";

/**
 * Translates an answer the runtime accepted into the source's terms. It reads
 * the call's entry and its part with the converter's own rule for a pending
 * approval: assistant-ui checks the part only for an answer given through the
 * part, and the source may have a newer view than the part the answer was
 * given on.
 */
const toApprovalResponse = (
  view: ThreadView,
  options: ToThreadMessagesOptions,
  { approvalId, approved, optionId }: RespondToToolApprovalOptions,
) => {
  const answeredWith =
    optionId === undefined
      ? `no option and approved: ${approved}`
      : `option "${optionId}" and approved: ${approved}`;
  const offered = pendingApprovalOptionsOf(view, approvalId, options);
  if (offered === undefined) {
    throw new Error(
      `Tool call "${approvalId}" was answered with ${answeredWith}, but no tool call has that approval pending`,
    );
  }
  const answered = optionId ?? (approved ? "allow-once" : "reject-once");
  const kind = offered.find((offer) => offer === answered);
  // assistant-ui's core takes `approved` over the option's kind when both are
  // given and never checks a bare `approved` against the options, so both
  // checks are made here.
  if (kind === undefined) {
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
  return { toolCallId: approvalId, kind };
};

/**
 * Stable across renders: assistant-ui drops its conversion cache whenever
 * `convertMessage` changes identity.
 */
const keepMessage = (message: ThreadMessageLike) => message;

/**
 * Sends a prompt as a new user message. It must always send a message, never
 * answer a pending tool with the text as the composer's send may.
 */
type ResendPrompt = (message: { readonly text: string }) => void;

export type ThreadRuntimeProps = {
  readonly source: ThreadSource;
  /**
   * What the thread draws in place of the view's messages: a host's display
   * of them, keeping the view's object for each message it leaves alone, as a
   * source keeps unchanged messages. Its own rows (a note, a spoken line) are
   * drawn only: Stop, approvals and the source's actions read the source's
   * view. The view's messages when omitted.
   */
  readonly messages?: ThreadView["messages"];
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

export const ThreadRuntimeProvider = ({
  source,
  messages: shownMessages,
  resendPrompt,
  suggestions,
  toolkit,
  onAddToolResult,
  hiddenToolNames,
  awaitsPerson,
  children,
}: ThreadRuntimeProps) => {
  const sourceView = useSyncExternalStore(source.subscribe, source.getView);
  // `messages` below is converted again for a new view, and assistant-ui then
  // syncs its whole thread, so shown messages keep one view until they change.
  const view = useMemo(
    () =>
      shownMessages === undefined || shownMessages === sourceView.messages
        ? sourceView
        : { ...sourceView, messages: shownMessages },
    [sourceView, shownMessages],
  );
  // Reload hands over the id of the message before the answer; the prompt
  // is read from the thread's own messages, as the thread's Retry rule reads it.
  const runtimeRef = useRef<AssistantRuntime | null>(null);
  const { actions } = source;
  const { stopPending, outOfDate, notice } = view;
  const { retrySend, reconnect } = actions;
  const extras = useMemo(
    (): ThreadExtras => ({
      stopPending,
      outOfDate,
      notice,
      retrySend,
      reconnect,
    }),
    [stopPending, outOfDate, notice, retrySend, reconnect],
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
    onNew: async (message) => {
      actions.send({ text: messageTextOf(message.content).trim() });
    },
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
      {children}
    </AssistantRuntimeProvider>
  );
};
