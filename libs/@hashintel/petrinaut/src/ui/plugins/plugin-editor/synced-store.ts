import type { ReadableStore } from "@hashintel/petrinaut-core";

/**
 * A store that can take a value before its subscribers hear of it, so
 * several stores change together: a subscriber of one finds the new value of
 * every other, and what it sets in one of them stays.
 */
export type SyncedStore<Value> = ReadableStore<Value> & {
  readonly set: (next: Value) => void;
  /**
   * Takes the value, and returns the call that tells the subscribers. The
   * call does nothing once they have heard a later value.
   */
  readonly take: (next: Value) => () => void;
};

export const createSyncedStore = <Value>(
  initial: Value,
): SyncedStore<Value> => {
  let current = initial;
  let version = 0;
  let told = 0;
  const listeners = new Set<(value: Value) => void>();
  const tell = () => {
    if (told === version) {
      return;
    }
    told = version;
    const telling = version;
    for (const listener of listeners) {
      listener(current);
      if (version !== telling) {
        // The listener set another value, which its own call tells.
        return;
      }
    }
  };
  const take = (next: Value) => {
    if (!Object.is(next, current)) {
      current = next;
      version += 1;
    }

    return tell;
  };

  return {
    get: () => current,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    take,
    set: (next) => take(next)(),
  };
};
