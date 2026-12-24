import pMemoize from "p-memoize";
import { createContext } from "react";

/**
 * The host's error tracker. Absent when a renderer draws outside a host that
 * gives one.
 */
export type RendererErrorTracker =
  | {
      capture: (
        error: unknown,
        context: { source: string; tags: Record<string, string> },
      ) => void;
    }
  | undefined;

/**
 * The error tracker Markdown reports a renderer's load failure to. The host
 * composing the chat provides it (Brunch's panel, from its plugin `api`), so
 * the standalone thread draws Markdown without reading the editor.
 */
export const MarkdownErrorTrackerContext =
  createContext<RendererErrorTracker>(undefined);

/**
 * A renderer loaded with its first use and kept for the page. Loading is
 * tried once: a failure is reported once and turns the renderer off for the
 * rest of the page, so every later call resolves to `null` without loading
 * again.
 */
export type LoadOnce<Value> = {
  /**
   * The renderer, or `null` once it is off. Callers that ask while it loads
   * share the one load; a failure goes to the last `errors` a caller gave.
   */
  load: (errors: RendererErrorTracker) => Promise<Value | null>;
  /**
   * The renderer if it has loaded, `null` if it is off, or `undefined` while
   * it hasn't finished loading or hasn't been asked for.
   */
  current: () => Value | null | undefined;
  /**
   * Turns the renderer off for the page, as when a part of it that loads
   * later fails. Reports `error` only the first time.
   */
  turnOff: (error: unknown, errors: RendererErrorTracker) => void;
};

export const loadOnce = <Value>({
  load,
  renderer,
  failureMessage,
}: {
  load: () => Promise<Value>;
  /** Tags the report to the host's error tracker. */
  renderer: "streamdown" | "highlighter" | "diagrams";
  /** Logged with the error when there is no error tracker to report to. */
  failureMessage: string;
}): LoadOnce<Value> => {
  let state: Value | null | undefined;
  let loadErrors: RendererErrorTracker;

  const turnOff = (error: unknown, errors: RendererErrorTracker) => {
    if (state === null) {
      return;
    }
    state = null;
    if (errors) {
      errors.capture(error, {
        source: "ai-assistant.markdown-renderer",
        tags: { renderer },
      });
    } else {
      // eslint-disable-next-line no-console
      console.error(failureMessage, error);
    }
  };

  // `p-memoize` shares the load between callers and keeps what it resolves
  // to. It drops a rejected load, so the next call would load again: a
  // failure resolves to `null` instead, which it keeps like a renderer. It
  // takes no argument, which would key a separate load per tracker.
  const loadValue = pMemoize((): Promise<Value | null> =>
    load().then(
      (value) => {
        state = value;
        return value;
      },
      (error: unknown) => {
        turnOff(error, loadErrors);
        return null;
      },
    ),
  );

  return {
    // Turned off after loading, the renderer stays off.
    load: (errors) => {
      loadErrors = errors ?? loadErrors;
      return state === null ? Promise.resolve(null) : loadValue();
    },
    current: () => state,
    turnOff,
  };
};
