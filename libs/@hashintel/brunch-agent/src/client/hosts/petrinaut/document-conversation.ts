import {
  getOrCreateBrunchConversationId,
  ordinaryConstructionConversationIdFrom,
  replaceBrunchConversationId,
} from "./brunch-conversation-id";

/**
 * Where a host keeps which conversation the open document uses. A host that
 * passes none leaves it in this browser's storage.
 */
export interface BrunchConversationPointer {
  /**
   * The conversation stored for the open document: `undefined` while the host
   * reads it, `null` when it stores none and the document's first conversation
   * applies. Brunch binds no conversation until it is read.
   */
  readonly conversationId: string | null | undefined;
  /**
   * The user sent a message in this conversation. Called for every message,
   * so a host that records a conversation when it starts ignores the repeats.
   */
  readonly start: (conversationId: string) => void;
  /**
   * The user cleared the chat: this conversation is bound in place of the
   * one before it. What becomes of the earlier one is the host's to decide.
   */
  readonly replace: (conversationId: string) => void;
}

/**
 * Which conversation `documentId` uses, kept in this browser's storage: the
 * pointer for a host that passes none. The document's first conversation
 * applies, and is stored, until Clear stores the one replacing it. It reads
 * the storage each time it is asked, and records nothing when a message is
 * sent.
 */
export const browserConversationPointer = (
  documentId: string,
): BrunchConversationPointer => {
  const initialId = ordinaryConstructionConversationIdFrom(documentId);
  return {
    get conversationId() {
      return getOrCreateBrunchConversationId(
        initialId,
        window.localStorage,
        () => initialId,
      );
    },
    start: () => {},
    replace: (conversationId) =>
      replaceBrunchConversationId(initialId, conversationId),
  };
};
