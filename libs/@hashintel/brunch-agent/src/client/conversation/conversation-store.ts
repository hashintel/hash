import { createBrowserCallRunner } from "./browser-call-runner";
import {
  initialConversationState,
  reduceConversation,
} from "./reduce-conversation";
import { sendRefusalReasonOf } from "./send-refusal";

import type { ExecuteBrowserCall } from "./browser-call-runner";
import type { ConversationBackend } from "./conversation-backend";
import type {
  ConversationCommand,
  ConversationEvent,
  ConversationState,
  ConversationTools,
} from "./reduce-conversation";

export type ConversationStoreOptions<Context> = {
  readonly backend: ConversationBackend<Context>;
  readonly tools: ConversationTools;
  /** Runs a browser call this page started, once the backend has claimed it. */
  readonly execute: ExecuteBrowserCall;
  /** Puts a refused send's text back where the person writes. */
  readonly restoreDraft: (text: string) => void;
  /** A failure to pass on to the host: a refused or unconfirmed send, a call that failed, a Stop that did not reach the server. */
  readonly report: (error: unknown) => void;
  /** Sees each event and the commands its transition emitted. */
  readonly onStep?: (
    event: ConversationEvent<Context>,
    commands: readonly ConversationCommand<Context>[],
  ) => void;
};

export type ConversationStore<Context = unknown> = {
  /** Returns the same object until something changes. */
  readonly getState: () => ConversationState<Context>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly dispatch: (event: ConversationEvent<Context>) => void;
  /**
   * Stops observing and dispatching. Browser calls already running are not
   * aborted here, and the reply is not stopped: dispatch `pageLeft` for that
   * first. A leave Stop still waiting for an admission when the store closes
   * never goes out, since the admission is no longer dispatched.
   */
  readonly close: () => void;
};

/**
 * Holds a conversation's state and runs the commands its transitions emit
 * through the backend: nothing is sent and no call starts but from a
 * transition. Events dispatched while one is handled wait their turn.
 */
export const createConversationStore = <Context>({
  backend,
  tools,
  execute,
  restoreDraft,
  report,
  onStep,
}: ConversationStoreOptions<Context>): ConversationStore<Context> => {
  let state: ConversationState<Context> = initialConversationState;
  const listeners = new Set<() => void>();
  const queue: ConversationEvent<Context>[] = [];
  let dispatching = false;
  let closed = false;

  const runner = createBrowserCallRunner({
    run: backend.browserCalls.run,
    execute,
    onStatus: (toolCallId, status) =>
      dispatch({ type: "callStatusChanged", toolCallId, status }),
    onError: report,
  });

  const run = (command: ConversationCommand<Context>) => {
    switch (command.type) {
      case "submit": {
        const { messageId } = command.send;
        backend.submit(command.send).then(
          ({ submissionId }) =>
            dispatch({ type: "sendAdmitted", messageId, submissionId }),
          (error: unknown) =>
            dispatch({
              type: "sendRefused",
              messageId,
              // A rejection that is not a typed refusal leaves it unknown
              // whether the message arrived: it may have, so it counts as
              // unconfirmed and is repeated, never restored as unsent.
              reason: sendRefusalReasonOf(error),
              error,
            }),
        );
        return;
      }
      case "startCall":
        runner.start(command.call);
        return;
      case "abortCall":
        runner.abort(command.toolCallId, {
          reportsError: command.reportsError === true,
        });
        return;
      case "stop": {
        // Still wanted while the state holds this same Stop: a send of this
        // page after a leave withdraws it, and a settlement clears it.
        const pending = state.stop;
        const { submissionId } = command;
        backend
          .stop(submissionId, { stillWanted: () => state.stop === pending })
          .then(
            (result) =>
              dispatch({ type: "stopAnswered", submissionId, result }),
            (error: unknown) =>
              dispatch({ type: "stopFailed", submissionId, error }),
          );
        return;
      }
      case "restoreDraft":
        restoreDraft(command.text);
        return;
      case "report":
        report(command.error);
    }
  };

  const dispatch = (event: ConversationEvent<Context>) => {
    if (closed) return;
    queue.push(event);
    if (dispatching) return;
    dispatching = true;
    try {
      let next = queue.shift();
      while (next !== undefined) {
        const step = reduceConversation(state, next, tools);
        onStep?.(next, step.commands);
        if (step.state !== state) {
          state = step.state;
          for (const listener of listeners) {
            listener();
          }
        }
        for (const command of step.commands) {
          run(command);
        }
        next = queue.shift();
      }
    } finally {
      dispatching = false;
    }
  };

  const unobserve = backend.observe((observation) =>
    dispatch({ type: "observed", observation }),
  );

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispatch,
    close: () => {
      closed = true;
      unobserve();
      listeners.clear();
    },
  };
};
