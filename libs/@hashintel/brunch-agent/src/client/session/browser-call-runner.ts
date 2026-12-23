import type { ServerAdapter } from "./server-adapter";
import type { IssuedBrowserCall, StartedCallStatus } from "./transition";

/**
 * Runs a browser call against the page once it is claimed, with the claimed
 * input, and resolves with its output.
 */
export type ExecuteBrowserCall = (
  call: IssuedBrowserCall & { readonly signal: AbortSignal },
) => Promise<unknown>;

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
 *
 * A call whose tool releases the document lane, an experiment, lets the next
 * call start once it is executing: it read the net it runs on as it started.
 * It still runs, reports and can be aborted until it settles.
 */
export const createBrowserCallRunner = ({
  run,
  execute,
  releasesDocumentLane,
  onStatus,
  onError,
}: {
  readonly run: ServerAdapter["browserCalls"]["run"];
  readonly execute: ExecuteBrowserCall;
  readonly releasesDocumentLane?: (toolName: string) => boolean;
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
      const turnEnded = Promise.withResolvers<void>();
      const releasesLane = releasesDocumentLane?.(call.toolName) === true;
      const turn = lane.then(async () => {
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
              // Executing reads what the call runs on before it awaits
              // anything, so the lane is free once it has begun.
              const execution = execute({ ...call, input, signal });
              if (releasesLane) turnEnded.resolve();
              return execution;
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
      // A call that never executes, or fails, frees the lane when it ends.
      void turn.then(turnEnded.resolve, turnEnded.resolve);
      lane = turnEnded.promise;
    },
    abort: (toolCallId, options) => {
      const controller = controllers.get(toolCallId);
      if (controller === undefined || controller.signal.aborted) return;
      if (options?.reportsError === true) reportingErrors.add(toolCallId);
      controller.abort(new Error("The page stopped this browser call."));
    },
  };
};
