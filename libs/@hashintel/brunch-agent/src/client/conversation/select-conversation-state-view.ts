import { selectConversationView } from "./select-conversation-view";

import type { ConversationCall, ConversationView } from "./conversation-view";
import type { ConversationState } from "./reduce-conversation";

/**
 * The view of a conversation store's state: the observed record's view, with
 * each send the record does not show yet as a user message under the page's
 * own id, the status of each browser call this page started, and the notice.
 * A send still on its way counts as running; an unconfirmed one does not.
 */
export const selectConversationStateView = (
  state: ConversationState<unknown>,
): ConversationView => {
  const view = selectConversationView(state.observation);
  const calls: Record<string, ConversationCall> = {};
  for (const call of state.calls.values()) {
    calls[call.toolCallId] = { status: call.status };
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
    calls,
    notice: state.notice,
  };
};
