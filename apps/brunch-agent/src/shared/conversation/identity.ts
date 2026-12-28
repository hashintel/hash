/**
 * Flue's names for a conversation's instance ID, which this app's adapter,
 * CLIs, evals and tests address stored conversations by:
 * `conversationInstanceId` and `ownsConversationInstance` of
 * `@hashintel/brunch-agent/server/http`, the hash of one actor key and panel
 * conversation.
 */
export {
  conversationInstanceId as flueConversationId,
  ownsConversationInstance as ownsFlueInstance,
} from "@hashintel/brunch-agent/server/http";
