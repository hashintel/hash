import { createBrowserCallRunner } from "./browser-call-runner";
import {
  initialConversationState,
  pendingStopsOf,
  reduceConversation,
} from "./reduce-conversation";
import { sendRefusalReasonOf } from "./send-refusal";

import type { ExecuteBrowserCall } from "./browser-call-runner";
import type { ConversationApprovals } from "./conversation-approvals";
import type { ConversationBackend } from "./conversation-backend";
import type { ApprovalOptionKind } from "./conversation-view";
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
  /**
   * A failure to pass on to the host: a refused or unconfirmed send, a call
   * that failed, a Stop that did not reach the server. Still called after
   * `close`, for a Stop finishing its course.
   */
  readonly report: (error: unknown) => void;
  /**
   * The approval gate the backend's browser calls pass through before they
   * run. The store tells its listeners when the gate changes and passes the
   * person's answers to it; the view reads it through
   * `selectConversationStateView`.
   */
  readonly approvals?: ConversationApprovals;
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
   * Passes the person's answer for a call awaiting consent to the approval
   * gate. An answer for a call the gate no longer holds (ended by a Stop, by
   * leaving, or by the record) changes nothing.
   */
  readonly respondToApproval: (response: {
    readonly toolCallId: string;
    readonly kind: ApprovalOptionKind;
  }) => void;
  /**
   * Stops observing, notifying and starting anything new. Browser calls
   * already running are not aborted here, and the reply is not stopped:
   * dispatch `pageLeft` for that first. A Stop already requested, by leaving
   * or by the person (and, beside the person's, the leave's own for this
   * page's work it does not hold), still finishes its course: one that has
   * gone to the
   * backend runs on, and one still waiting for this page's sends pending when
   * it was asked for still takes their answers (and the automatic repeat
   * after a lost answer), which the backend's `submit` gives without the
   * observation. A send of that cohort not admitted drops out alone; once
   * none is pending, the Stop goes out once if the cohort holds an unsettled
   * submission (one known unsettled when it was asked for, or one its sends
   * were admitted as), unless no longer wanted, and ends otherwise. While
   * the leave's Stop still awaits a send, the failure of the person's Stop
   * beside it is taken in too, so the leave ends what that one held. After
   * that, nothing more is taken in. What that course reports, a failed Stop
   * included, still reaches `report`.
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
  approvals,
  onStep,
}: ConversationStoreOptions<Context>): ConversationStore<Context> => {
  let state: ConversationState<Context> = initialConversationState;
  const listeners = new Set<() => void>();
  const queue: ConversationEvent<Context>[] = [];
  let dispatching = false;
  let closed = false;

  // After `close`, only the answers to a send a pending Stop awaits (one of
  // its cohort, with its automatic repeat) are taken in, and the failure of
  // another pending Stop's abort while one still awaits a send, as leaving
  // ends what the person's Stop holds only once that one has failed
  // (`stoppableFor`). Only what finishes that Stop goes out, or is reported.
  const finishingStop = (event: ConversationEvent<Context>) => {
    const pending = pendingStopsOf(state);
    if (event.type === "stopFailed") {
      return (
        pending.some(({ id }) => id === event.stopId) &&
        pending.some(({ awaiting }) => awaiting !== undefined)
      );
    }
    if (event.type !== "sendAdmitted" && event.type !== "sendRefused") {
      return false;
    }
    const { messageId } = event;
    return pending.some(
      ({ awaiting }) => awaiting?.includes(messageId) === true,
    );
  };
  const runsAfterClose: ReadonlySet<ConversationCommand<Context>["type"]> =
    new Set(["submit", "stop", "abortCall", "report"]);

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
        // Emitted only once no send the Stop waits for is pending. Still
        // wanted while this same Stop, by its id, is pending, whichever of
        // its submissions has settled since: a send of this page after a
        // leave withdraws it, and the settlement of its last clears it.
        const { stopId, submissionId } = command;
        const stillWanted = () =>
          pendingStopsOf(state).some(({ id }) => id === stopId);
        backend.stop(submissionId, { stillWanted }).then(
          (result) => dispatch({ type: "stopAnswered", stopId, result }),
          (error: unknown) => {
            // A closed store takes in a failure only while it finishes a
            // Stop, but the host always hears that a Stop did not reach the
            // server: once, from the transition when it is taken in.
            const failed = { type: "stopFailed", stopId, error } as const;
            if (closed && !finishingStop(failed)) report(error);
            else dispatch(failed);
          },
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

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const dispatch = (event: ConversationEvent<Context>) => {
    if (closed && !finishingStop(event)) return;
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
          notify();
        }
        for (const command of step.commands) {
          if (!closed || runsAfterClose.has(command.type)) run(command);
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
  // The view reads the gate: a call starts or stops awaiting consent there.
  const unfollowApprovals = approvals?.subscribe(notify);

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispatch,
    respondToApproval: ({ toolCallId, kind }) => {
      if (closed) return;
      approvals?.resolve(toolCallId, kind);
    },
    close: () => {
      closed = true;
      unobserve();
      unfollowApprovals?.();
      listeners.clear();
    },
  };
};
