import {
  assertVoiceWordsBudget,
  validateWords,
  type VoiceWord,
} from "../../contracts/voice/voice-words";

/** A saved preferred spelling with the stable identity its editor row keeps. */
export type ConversationWord = VoiceWord & { readonly id: string };

/** The browser-storage key holding one actor's words for one conversation. */
export const conversationWordsKey = (
  actorKey: string,
  conversation: string,
): string =>
  `petrinaut-website:words:v1:${encodeURIComponent(actorKey)}:${encodeURIComponent(conversation)}`;

/** What a read of saved words found, with a notice when storage failed. */
export type SavedConversationWords = {
  readonly entries: readonly ConversationWord[];
  readonly notice: string | null;
};

const unavailable = "Available in this tab; browser storage is unavailable.";

/** Validate a words list, throwing on invalid identity, spelling or budget. */
export const validateConversationWords = (
  input: unknown,
): readonly ConversationWord[] => {
  if (!Array.isArray(input)) throw new Error("Invalid saved words.");
  const ids = new Set<string>();
  const entries = input.map((entry: unknown) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("id" in entry) ||
      typeof entry.id !== "string" ||
      !entry.id ||
      entry.id.length > 100 ||
      ids.has(entry.id)
    )
      throw new Error("Invalid saved word identity.");
    ids.add(entry.id);
    const { id, ...word } = entry;
    return { id, word };
  });
  const words = validateWords(entries.map((entry) => entry.word));
  assertVoiceWordsBudget(words);
  return words.map((word, index) => {
    const id = entries[index]?.id;
    if (id === undefined) throw new Error("Invalid saved word identity.");
    return { ...word, id };
  });
};

/**
 * Read the words saved under `key`. A missing key, or no key, reads as an
 * empty list; unreadable storage or invalid content reads as an empty list
 * with a notice, leaving what is stored untouched.
 */
export const readConversationWords = (
  key: string | null,
): SavedConversationWords => {
  let raw: string | null;
  try {
    raw = key === null ? null : localStorage.getItem(key);
  } catch {
    return { entries: [], notice: unavailable };
  }
  try {
    const parsed: unknown =
      raw === null ? { version: 1, entries: [] } : JSON.parse(raw);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("version" in parsed) ||
      parsed.version !== 1 ||
      !("entries" in parsed) ||
      Object.keys(parsed).length !== 2
    )
      throw new Error("Invalid saved words.");
    return { entries: validateConversationWords(parsed.entries), notice: null };
  } catch {
    return {
      entries: [],
      notice:
        "Saved words could not be loaded. No hints will be used until you save a valid list.",
    };
  }
};

/**
 * Validate and save `input` under `key`. Invalid input throws before anything
 * is written; failed persistence returns the validated entries with a notice,
 * so they stay usable in this tab.
 */
export const writeConversationWords = (
  key: string,
  input: readonly ConversationWord[],
): SavedConversationWords => {
  const entries = validateConversationWords(input);
  let notice: string | null = null;
  try {
    localStorage.setItem(key, JSON.stringify({ version: 1, entries }));
  } catch {
    notice = unavailable;
  }
  return { entries, notice };
};

/** Remove the words saved under `key`, returning a notice when that failed. */
export const removeConversationWords = (
  key: string,
): SavedConversationWords => {
  let notice: string | null = null;
  try {
    localStorage.removeItem(key);
  } catch {
    notice = unavailable;
  }
  return { entries: [], notice };
};
