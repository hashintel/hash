import type { ConversationBackend } from "./conversation-backend";
import type {
  IssuedBrowserCall,
  StartedCallStatus,
} from "./reduce-conversation";

/** Runs a browser call against the page once it is claimed, with the claimed input. */
export type ExecuteBrowserCall = (
  call: IssuedBrowserCall & { readonly signal: AbortSignal },
) => Promise<unknown>;

export type BrowserCallRunner = {
  readonly start: (call: IssuedBrowserCall) => void;
  readonly abort: (toolCallId: string) => void;
};

/**
 * Runs started calls one at a time, in the order they were started, through
 * the backend's `run`, and reports each call's status as it changes. A call
 * aborted before its turn never runs; nothing is reported after an abort.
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
            (input) => execute({ ...call, input, signal }),
          );
          if (!aborted()) onStatus(call.toolCallId, "done");
        } catch (error) {
          if (aborted()) return;
          onStatus(call.toolCallId, "failed");
          onError(error);
        } finally {
          controllers.delete(call.toolCallId);
        }
      });
    },
    abort: (toolCallId) => {
      controllers
        .get(toolCallId)
        ?.abort(new Error("The page stopped this browser call."));
    },
  };
};
