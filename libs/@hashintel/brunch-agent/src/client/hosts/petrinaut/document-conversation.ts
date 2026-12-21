const conversationStorageKey = "brunch-conversation-id-v1";

/** Net-scoped Flue conversation for ordinary configured Brunch. */
const ordinaryConstructionConversationIdPrefix = "brunch-construction-v1";

export const ordinaryConstructionConversationIdFrom = (netId: string): string =>
  `${ordinaryConstructionConversationIdPrefix}:${netId}`;

/** Preserve the `evaluation-I` conversation namespace for existing local history. */
export const brunchEvaluationConversationIdFrom = (
  conversationId: string,
): string => `${conversationId}:evaluation-I`;

type ConversationStorage = Pick<Storage, "getItem" | "setItem">;

/** Change only the pointer; old conversation history and the model are retained. */
export const replaceBrunchConversationId = (
  netId: string,
  conversationId: string,
  storage: ConversationStorage = window.localStorage,
): void => {
  let stored: Record<string, string> = {};
  try {
    stored = JSON.parse(
      storage.getItem(conversationStorageKey) ?? "{}",
    ) as Record<string, string>;
  } catch {
    // A broken pointer cache must not prevent starting a new conversation.
  }
  try {
    storage.setItem(
      conversationStorageKey,
      JSON.stringify({ ...stored, [netId]: conversationId }),
    );
  } catch {
    // The host retains the new id for this page load.
  }
};

export const getOrCreateBrunchConversationId = (
  netId: string,
  storage: ConversationStorage = window.localStorage,
  createId: () => string = () => crypto.randomUUID(),
): string => {
  let stored: Record<string, string> = {};
  try {
    const raw = storage.getItem(conversationStorageKey);
    stored = raw === null ? {} : (JSON.parse(raw) as Record<string, string>);
  } catch {
    stored = {};
  }
  const existing = stored[netId];
  if (typeof existing === "string" && existing.length > 0) {
    return existing;
  }
  const conversationId = createId();
  try {
    storage.setItem(
      conversationStorageKey,
      JSON.stringify({ ...stored, [netId]: conversationId }),
    );
  } catch {
    // The generated id remains valid for this page load.
  }
  return conversationId;
};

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
