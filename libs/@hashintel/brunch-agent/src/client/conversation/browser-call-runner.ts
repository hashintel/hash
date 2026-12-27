import type {
  BrowserCallOutcome,
  ConversationBackend,
} from "./conversation-backend";
import type {
  IssuedBrowserCall,
  StartedCallStatus,
} from "./reduce-conversation";

/**
 * Runs a browser call against the page once it is claimed, with the claimed
 * input, and resolves with its output and, apart from it, any metadata
 * fields its tool handed its result.
 */
export type ExecuteBrowserCall = (
  call: IssuedBrowserCall & { readonly signal: AbortSignal },
) => Promise<BrowserCallOutcome>;

export type BrowserCallRunner = {
  readonly start: (call: IssuedBrowserCall) => void;
  /**
   * Aborts a call. With `reportsError`, set when the record ended the call
   * with an error, the call's own error is still reported if `run` throws
   * one; the abort itself never is.
   */
  readonly abort: (
    toolCallId: string,
    options?: { readonly reportsError?: boolean },
  ) => void;
};

/** An error a platform API throws when its signal aborts, such as `fetch`'s `DOMException`. */
const isAbortError = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "name" in error &&
  error.name === "AbortError";

/**
 * Runs started calls one at a time, in the order they were started, through
 * the backend's `run`, and reports each call's status as it changes. A call
 * aborted before its turn never runs; after an abort only an error the
 * record ended the call with is reported.
 */
export const createBrowserCallRunner = ({
  run,
  execute,
  onStatus,
  onError,
}: {
  readonly run: ConversationBackend["browserCalls"]["run"];
  readonly execute: ExecuteBrowserCall;
  readonly onStatus: (toolCallId: string, status: StartedCallStatus) => void;
  readonly onError: (error: unknown) => void;
}): BrowserCallRunner => {
  const controllers = new Map<string, AbortController>();
  const reportingErrors = new Set<string>();
  let lane: Promise<void> = Promise.resolve();

  return {
    start: (call) => {
      const controller = new AbortController();
      controllers.set(call.toolCallId, controller);
      const { signal } = controller;
      // Read again after each await: an abort can land while the call runs.
      const aborted = () => signal.aborted;
      lane = lane.then(async () => {
        if (aborted()) {
          controllers.delete(call.toolCallId);
          reportingErrors.delete(call.toolCallId);
          return;
        }
        onStatus(call.toolCallId, "running");
        try {
          await run(
            {
              toolCallId: call.toolCallId,
              toolName: call.toolName,
              input: call.input,
              signal,
            },
            // Consent can be given and the call stopped before the
            // admission's answer reaches it: a stopped call never starts.
            async (input) => {
              signal.throwIfAborted();
              return execute({ ...call, input, signal });
            },
          );
          if (!aborted()) onStatus(call.toolCallId, "done");
        } catch (error) {
          if (aborted()) {
            // The record can show the call failed, and so abort it, while
            // `run` is still posting that failure: its error is the call's
            // own, not the abort's. An `AbortError` thrown while the signal
            // is aborted is the abort itself, passed on by `execute`.
            if (
              reportingErrors.has(call.toolCallId) &&
              error !== signal.reason &&
              !isAbortError(error)
            ) {
              onError(error);
            }
            return;
          }
          onStatus(call.toolCallId, "failed");
          onError(error);
        } finally {
          controllers.delete(call.toolCallId);
          reportingErrors.delete(call.toolCallId);
        }
      });
    },
    abort: (toolCallId, options) => {
      const controller = controllers.get(toolCallId);
      if (controller === undefined || controller.signal.aborted) return;
      if (options?.reportsError === true) reportingErrors.add(toolCallId);
      controller.abort(new Error("The page stopped this browser call."));
    },
  };
};
