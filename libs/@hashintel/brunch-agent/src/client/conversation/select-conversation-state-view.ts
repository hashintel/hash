import { mayStop } from "./reduce-conversation";
import { selectConversationView } from "./select-conversation-view";

import type { ConversationApprovalsView } from "./conversation-approvals";
import type { ConversationCall, ConversationView } from "./conversation-view";
import type { ConversationState, StartedCall } from "./reduce-conversation";

/**
 * A started call's entry: awaiting consent while the approval gate holds it,
 * with the answers its policy offers; ended once its approval was refused or
 * stopped, though the refusal is posted as its output and its runner reports
 * it done; otherwise its runner's status.
 */
const callOf = (
  call: StartedCall,
  approvals: ConversationApprovalsView | undefined,
  pending: ReadonlySet<string>,
): ConversationCall => {
  if (pending.has(call.toolCallId)) {
    return {
      status: "awaiting-consent",
      approval: { options: [...(approvals?.optionsFor(call.toolName) ?? [])] },
    };
  }
  return approvals?.approvalState(call.toolCallId) === "refused"
    ? { status: "ended" }
    : { status: call.status };
};

/**
 * The view of a conversation store's state: the observed record's view, with
 * each send the record does not show yet as a user message under the page's
 * own id, the status of each browser call this page started, and the notice.
 * A send still on its way counts as running; an unconfirmed one does not.
 * Stop is offered while a submission runs, whoever started it, until a Stop
 * waits for the record; "stopped" shows only once the record settles the
 * submission as aborted. With `approvals`, a call the approval gate holds
 * shows as awaiting consent, and one it refused or stopped as ended.
 */
export const selectConversationStateView = (
  state: ConversationState<unknown>,
  approvals?: ConversationApprovalsView,
): ConversationView => {
  const view = selectConversationView(state.observation);
  const pending = approvals?.getPendingSnapshot() ?? new Set<string>();
  const calls: Record<string, ConversationCall> = {};
  for (const call of state.calls.values()) {
    calls[call.toolCallId] = callOf(call, approvals, pending);
  }
  return {
    ...view,
    messages: [
      ...view.messages,
      ...state.sends.map((send) => ({
        id: send.messageId,
        role: "user" as const,
        parts: [{ type: "text" as const, text: send.text }],
        sendState:
          send.state === "unconfirmed"
            ? ("unconfirmed" as const)
            : ("sending" as const),
      })),
    ],
    isRunning:
      view.isRunning ||
      state.sends.some((send) => send.state !== "unconfirmed"),
    stopPending: state.stop?.state === "requested",
    mayStop: mayStop(state),
    calls,
    notice: state.notice,
  };
};
