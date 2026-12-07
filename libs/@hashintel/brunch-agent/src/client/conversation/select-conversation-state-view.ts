import { selectConversationView } from "./select-conversation-view";

import type { ConversationCall, ConversationView } from "./conversation-view";
import type { ConversationState } from "./reduce-conversation";

/**
 * The view of a conversation store's state: the observed record's view, with
 * each send the record does not show yet as a user message under the page's
 * own id, and the status of each browser call this page started.
 */
export const selectConversationStateView = (
  state: ConversationState,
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
        sendState: "sending" as const,
      })),
    ],
    isRunning: view.isRunning || state.sends.length > 0,
    calls,
  };
};
