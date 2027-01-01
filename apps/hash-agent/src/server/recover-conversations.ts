import {
  type ConversationRegistry,
  ConversationRegistryClosed,
} from "./conversation-registry.ts";

/** How many conversations are opened at once: under half of `pg`'s default pool of 10, which requests share. */
export const maxRecoveringOpens = 4;

/**
 * Open the conversation of each storage key, so that its writer resumes the work a stopped server left, a few at a
 * time and without waiting for that work to end. One that fails to open is told to `onError` and not tried again. Once
 * the registry is sealed it opens nothing more and tells nothing for the keys left.
 *
 * Opening takes a conversation from whichever process holds it, so the server that left the work must have stopped.
 */
export const recoverConversations = async (
  conversations: Pick<ConversationRegistry, "acquire">,
  storageKeys: readonly string[],
  onError: (storageKey: string, error: unknown) => void,
): Promise<void> => {
  // One iterator for every opener: each key is taken once.
  const remaining = storageKeys.values();
  const openRemaining = async () => {
    for (const storageKey of remaining) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Each opener opens one conversation at a time.
        await conversations.acquire(storageKey);
      } catch (error) {
        if (error instanceof ConversationRegistryClosed) {
          return;
        }
        onError(storageKey, error);
      }
    }
  };
  await Promise.all(Array.from({ length: maxRecoveringOpens }, openRemaining));
};
