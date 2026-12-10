import pMemoize from "p-memoize";

/**
 * A renderer loaded with its first use and kept for the page. Loading is
 * tried once: a failure is logged once and turns the renderer off for the
 * rest of the page, so every later call resolves to `null` without loading
 * again.
 */
export type LoadOnce<Value> = {
  /**
   * The renderer, or `null` once it is off. Callers that ask while it loads
   * share the one load.
   */
  load: () => Promise<Value | null>;
  /**
   * The renderer if it has loaded, `null` if it is off, or `undefined` while
   * it hasn't finished loading or hasn't been asked for.
   */
  current: () => Value | null | undefined;
  /**
   * Turns the renderer off for the page, as when a part of it that loads
   * later fails. Logs `error` only the first time.
   */
  turnOff: (error: unknown) => void;
};

export const loadOnce = <Value>({
  load,
  failureMessage,
}: {
  load: () => Promise<Value>;
  /** Logged with the error when loading fails. */
  failureMessage: string;
}): LoadOnce<Value> => {
  let state: Value | null | undefined;

  const turnOff = (error: unknown) => {
    if (state === null) {
      return;
    }
    state = null;
    // eslint-disable-next-line no-console
    console.error(failureMessage, error);
  };

  // `p-memoize` shares the load between callers and keeps what it resolves
  // to. It drops a rejected load, so the next call would load again: a
  // failure resolves to `null` instead, which it keeps like a renderer.
  const loadValue = pMemoize((): Promise<Value | null> =>
    load().then(
      (value) => {
        state = value;
        return value;
      },
      (error: unknown) => {
        turnOff(error);
        return null;
      },
    ),
  );

  return {
    // Turned off after loading, the renderer stays off.
    load: () => (state === null ? Promise.resolve(null) : loadValue()),
    current: () => state,
    turnOff,
  };
};
