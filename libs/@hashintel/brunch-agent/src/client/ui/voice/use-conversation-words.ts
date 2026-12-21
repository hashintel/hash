import { useEffect, useState } from "react";

import {
  conversationWordsKey,
  readConversationWords,
  removeConversationWords,
  writeConversationWords,
  type ConversationWord,
  type SavedConversationWords,
} from "../../voice/words";

export { conversationWordsKey, type ConversationWord } from "../../voice/words";

type ConversationWordsState = SavedConversationWords & {
  readonly key: string | null;
};

const loadConversationWords = (key: string | null): ConversationWordsState => ({
  key,
  ...readConversationWords(key),
});

/** Unlike general preferences, this store reports failed persistence and never exposes the previous binding. */
export const useConversationWords = (
  actorKey: string,
  conversation: string | null,
) => {
  const key =
    conversation === null ? null : conversationWordsKey(actorKey, conversation);
  const [stored, setState] = useState(() => loadConversationWords(key));
  // Loaded during render: Voice can start from a child layout effect, which
  // runs before this component's effects.
  let state = stored;
  if (state.key !== key) {
    state = loadConversationWords(key);
    setState(state);
  }
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return;
      try {
        if (event.storageArea === localStorage) {
          setState(loadConversationWords(key));
        }
      } catch {
        /* Keep tab-local edits. */
      }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [key]);
  const save = (input: readonly ConversationWord[]) => {
    if (key === null) throw new Error("This conversation has no words list.");
    setState({ key, ...writeConversationWords(key, input) });
  };
  const clear = () => {
    if (key === null) return;
    setState({ key, ...removeConversationWords(key) });
  };
  return {
    key,
    entries: key === null ? [] : state.entries,
    notice: key === null ? null : state.notice,
    save,
    clear,
  };
};
