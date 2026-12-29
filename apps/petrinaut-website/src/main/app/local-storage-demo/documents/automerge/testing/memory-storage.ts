import { MemoryBackend, Repo } from "@automerge/automerge-repo/slim";

// A repo works on Automerge documents, so Automerge is loaded before it.
import "../automerge";

/** Local storage that lasts as long as the test. */
export const memoryLocalStorage = (): Storage => {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => {
      entries.delete(key);
    },
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
};

/**
 * A repo in memory whose storage refuses every write once `refuse` is
 * called, as a browser does when its storage is full. A refused write fails
 * with the error given, or with one that says the storage is full.
 */
export const refusingRepo = (): {
  repo: Repo;
  refuse: (error?: Error) => void;
} => {
  let refusal: Error | undefined;
  const repo = new Repo({
    backend: new MemoryBackend({
      beforeStore: () => {
        if (refusal !== undefined) {
          throw refusal;
        }
      },
    }),
  });
  return {
    repo,
    refuse: (
      error = new DOMException("Storage full", "QuotaExceededError"),
    ) => {
      refusal = error;
    },
  };
};
