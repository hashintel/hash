import { createBrowserCallRunner } from "./browser-call-runner";
import {
  initialConversationState,
  reduceConversation,
} from "./reduce-conversation";

import type { ExecuteBrowserCall } from "./browser-call-runner";
import type { ConversationBackend } from "./conversation-backend";
import type {
  ConversationCommand,
  ConversationEvent,
  ConversationState,
  ConversationTools,
} from "./reduce-conversation";

export type ConversationStoreOptions = {
  readonly backend: ConversationBackend;
  readonly tools: ConversationTools;
  /** Runs a browser call this page started, once the backend has claimed it. */
  readonly execute: ExecuteBrowserCall;
  /** A failure no event carries: a send the backend could not submit, a call that failed. */
  readonly report: (error: unknown) => void;
  /** Sees each event and the commands its transition emitted. */
  readonly onStep?: (
    event: ConversationEvent,
    commands: readonly ConversationCommand[],
  ) => void;
};

export type ConversationStore = {
  /** Returns the same object until something changes. */
  readonly getState: () => ConversationState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly dispatch: (event: ConversationEvent) => void;
  readonly close: () => void;
};

/**
 * Holds a conversation's state and runs the commands its transitions emit
 * through the backend: nothing is sent and no call starts but from a
 * transition. Events dispatched while one is handled wait their turn.
 */
export const createConversationStore = ({
  backend,
  tools,
  execute,
  report,
  onStep,
}: ConversationStoreOptions): ConversationStore => {
  let state = initialConversationState;
  const listeners = new Set<() => void>();
  const queue: ConversationEvent[] = [];
  let dispatching = false;
  let closed = false;

  const runner = createBrowserCallRunner({
    run: backend.browserCalls.run,
    execute,
    onStatus: (toolCallId, status) =>
      dispatch({ type: "callStatusChanged", toolCallId, status }),
    onError: report,
  });

  const run = (command: ConversationCommand) => {
    switch (command.type) {
      case "submit":
        backend.submit(command.send).then(
          ({ submissionId }) =>
            dispatch({
              type: "sendAdmitted",
              messageId: command.send.messageId,
              submissionId,
            }),
          report,
        );
        return;
      case "startCall":
        runner.start(command.call);
        return;
      case "abortCall":
        runner.abort(command.toolCallId);
    }
  };

  const dispatch = (event: ConversationEvent) => {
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
