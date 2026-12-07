import { recordedCallsOf } from "./recorded-calls";
import { mayStop } from "./reduce-conversation";
import { selectConversationView } from "./select-conversation-view";

import type { ConversationApprovalsView } from "./conversation-approvals";
import type { ConversationCall, ConversationView } from "./conversation-view";
import type {
  ConversationState,
  ConversationTools,
  StartedCall,
} from "./reduce-conversation";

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

const heldElsewhere: ConversationCall = { status: "held-elsewhere" };

/**
 * Each browser call the record shows issued and waiting, with no output, in a
 * submission this page did not start and that has not settled: another page
 * runs it, and this page never does. None while a send of this page is still
 * being admitted, since the record can show that send's submission, and its
 * calls, before the admission names it as this page's.
 */
const callsHeldElsewhereOf = (
  state: ConversationState<unknown>,
  tools: ConversationTools,
): readonly string[] => {
  if (
    state.sends.some(
      (send) => send.state === "sending" || send.state === "confirming",
    )
  ) {
    return [];
  }
  const record = state.observation.record;
  const settled = new Set(
    (record?.settlements ?? []).map(({ submissionId }) => submissionId),
  );
  return recordedCallsOf(record).flatMap((call) =>
    call.state === "input-available" &&
    call.submissionId !== undefined &&
    !settled.has(call.submissionId) &&
    !state.submissionsStartedHere.has(call.submissionId) &&
    tools.runsInBrowser(call.toolName)
      ? [call.toolCallId]
      : [],
  );
};

/**
 * The view of a conversation store's state: the observed record's view, with
 * each send the record does not show yet as a user message under the page's
 * own id, the status of each browser call this page started, and the notice.
 * A send still on its way counts as running; an unconfirmed one does not.
 * Stop is offered while a submission runs, whoever started it, until a Stop
 * waits for the record; "stopped" shows only once the record settles the
 * submission as aborted. With `approvals`, a call the approval gate holds
 * shows as awaiting consent, and one it refused or stopped as ended. With
 * `tools`, a browser call another page holds shows as held elsewhere.
 */
export const selectConversationStateView = (
  state: ConversationState<unknown>,
  approvals?: ConversationApprovalsView,
  tools?: ConversationTools,
): ConversationView => {
  const view = selectConversationView(state.observation);
  const pending = approvals?.getPendingSnapshot() ?? new Set<string>();
  const calls: Record<string, ConversationCall> = {};
  for (const toolCallId of tools === undefined
    ? []
    : callsHeldElsewhereOf(state, tools)) {
    calls[toolCallId] = heldElsewhere;
  }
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
