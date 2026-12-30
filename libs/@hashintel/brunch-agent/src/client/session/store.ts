import { createBrowserCallRunner } from "./browser-call-runner";
import { sendRefusalReasonOf } from "./server-adapter";
import {
  initialSessionState,
  pendingStopsOf,
  reduceSession,
} from "./transition";

import type { ApprovalOptionKind } from "../thread/view";
import type { ApprovalGate } from "./approval-gate";
import type { ExecuteBrowserCall } from "./browser-call-runner";
import type { ServerAdapter } from "./server-adapter";
import type {
  SessionCommand,
  SessionEvent,
  SessionState,
  SendOutcome,
  BrowserToolPolicy,
  LocalSend,
} from "./transition";

/**
 * A turn a host sends beside the composer, such as a batch of Ledger
 * comments or an experiment's results. The host names it, so sending it
 * again under the same `messageId` is the same send.
 */
export type HostTurn = {
  readonly messageId: string;
  readonly text: string;
  /** The text is a batch of Ledger comments, sent as their own turn. */
  readonly ledgerComments?: true;
};

export type SessionStoreOptions<Context> = {
  readonly serverAdapter: ServerAdapter<Context>;
  readonly tools: BrowserToolPolicy;
  /** Runs a browser call this page started, once the server adapter has claimed it. */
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
   * The approval gate the server adapter's browser calls pass through before they
   * run. The store tells its listeners when the gate changes and passes the
   * person's answers to it; the view reads it through
   * `viewFromSessionState`.
   */
  readonly approvals?: ApprovalGate;
  /** Sees each event and the commands its transition emitted. */
  readonly onStep?: (
    event: SessionEvent<Context>,
    commands: readonly SessionCommand<Context>[],
  ) => void;
};

export type SessionStore<Context = unknown> = {
  /** Returns the same object until something changes. */
  readonly getState: () => SessionState<Context>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly dispatch: (event: SessionEvent<Context>) => void;
  /**
   * Sends a host's turn as the composer's sends go, under the same rules,
   * and resolves with how it ended: `admitted` once the server admitted it,
   * whether or not its reply has finished; `not-admitted` when it never
   * reached the conversation, refused while a reply runs included; and
   * `unconfirmed` when it may have, its automatic repeat lost too. It never
   * touches the composer's draft.
   *
   * The store keeps each host turn, by its `messageId`, for as long as it
   * lives, longer than the turn's row in the thread. The first send of it
   * reads `contextFor` once, and the store pins that context with the text:
   * every later send of it goes out as the first did, whatever the call
   * carries. Sending it again while it is on its way waits for the same
   * answer; once admitted, it answers `admitted`, even after the record
   * replaced its row; otherwise it is sent once more. After `close` no send
   * of it starts, and its context is not read: a send answers what is known
   * of the turn, `admitted`, `unconfirmed` if it may have gone out, and
   * `not-admitted` otherwise.
   */
  readonly sendFromHost: (
    turn: HostTurn,
    contextFor?: () => Context | undefined,
  ) => Promise<SendOutcome>;
  /**
   * Passes the person's answer for a call awaiting consent to the approval
   * gate. An answer for a call the gate no longer holds (ended by a Stop, by
   * leaving, or by the record) changes nothing.
   */
  readonly respondToApproval: (response: {
    readonly toolCallId: string;
    readonly kind: ApprovalOptionKind;
  }) => void;
  /** Follows the conversation again once its observation has failed; sends nothing, and does nothing after `close`. */
  readonly reconnect: () => void;
  /**
   * Stops observing, notifying and starting anything new: a send or retry
   * asked for but not yet taken in, as a listener may ask while the store
   * closes, never goes out. Browser calls
   * already running are not aborted here, and the reply is not stopped:
   * dispatch `pageLeft` for that first. A Stop already requested, by leaving
   * or by the person (and, beside the person's, the leave's own for this
   * page's work it does not hold), still finishes its course: one that has
   * gone to the
   * server adapter runs on, and one still waiting for this page's sends pending when
   * it was asked for still takes their answers (and the automatic repeat
   * after a lost answer), which the server adapter's `submit` gives without the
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
 * through the server adapter: nothing is sent and no call starts but from a
 * transition. Events dispatched while one is handled wait their turn.
 */
export const createSessionStore = <Context>({
  serverAdapter,
  tools,
  execute,
  restoreDraft,
  report,
  approvals,
  onStep,
}: SessionStoreOptions<Context>): SessionStore<Context> => {
  let state: SessionState<Context> = initialSessionState;
  const listeners = new Set<() => void>();
  const queue: SessionEvent<Context>[] = [];
  let dispatching = false;
  let closed = false;

  /**
   * Each host turn this store sent, by its id: its pinned text and context,
   * what its sender last heard, and the senders still waiting for an answer.
   * A turn may have gone out once a submit of it was emitted, unless the
   * server has since refused it outright.
   */
  const hostTurns = new Map<
    string,
    {
      readonly send: Pick<
        LocalSend<Context>,
        "text" | "context" | "ledgerComments"
      >;
      admitted: boolean;
      mayHaveArrived: boolean;
      readonly waiting: Array<(outcome: SendOutcome) => void>;
    }
  >();
  type HostTurnEntry = NonNullable<ReturnType<typeof hostTurns.get>>;
  const answerHost = (entry: HostTurnEntry, outcome: SendOutcome) => {
    for (const answer of entry.waiting.splice(0)) answer(outcome);
  };
  /** What is known of a turn when no request of it is on its way. */
  const knownOutcomeOf = (entry: HostTurnEntry): SendOutcome =>
    entry.admitted
      ? "admitted"
      : entry.mayHaveArrived
        ? "unconfirmed"
        : "not-admitted";
  /**
   * Takes in what a step emitted for host turns before anyone hears of the
   * step: a listener that closes the store or sends the turn again sees its
   * submit and answer already counted.
   */
  const followHostTurns = (commands: readonly SessionCommand<Context>[]) => {
    for (const command of commands) {
      if (command.type === "submit") {
        const entry = hostTurns.get(command.send.messageId);
        if (entry !== undefined) entry.mayHaveArrived = true;
      } else if (command.type === "receipt") {
        const entry = hostTurns.get(command.messageId);
        if (entry === undefined || entry.admitted) continue;
        if (command.outcome === "admitted") entry.admitted = true;
        else entry.mayHaveArrived = command.outcome === "unconfirmed";
        answerHost(entry, command.outcome);
      }
    }
  };
  const isOnItsWay = (messageId: string) =>
    state.sends.some(
      (send) =>
        send.messageId === messageId &&
        (send.state === "sending" || send.state === "confirming"),
    );
  /**
   * Once the queue is empty, a sender still waiting for a turn none of whose
   * requests is on its way hears what is known of it: a send of it found
   * nothing left to send, its row gone or no longer retried.
   */
  const answerSettledHostTurns = () => {
    for (const [messageId, entry] of hostTurns) {
      if (entry.waiting.length > 0 && !isOnItsWay(messageId)) {
        answerHost(entry, knownOutcomeOf(entry));
      }
    }
  };

  // After `close`, only the answers to a send a pending Stop awaits (one of
  // its cohort, with its automatic repeat) are taken in, and the failure of
  // another pending Stop's abort while one still awaits a send, as leaving
  // ends what the person's Stop holds only once that one has failed
  // (`stoppableFor`). Only what finishes that Stop goes out, or is reported.
  const finishingStop = (event: SessionEvent<Context>) => {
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
  const runsAfterClose: ReadonlySet<SessionCommand<Context>["type"]> = new Set([
    "submit",
    "stop",
    "abortCall",
    "report",
  ]);

  const runner = createBrowserCallRunner({
    run: serverAdapter.browserCalls.run,
    execute,
    ...(tools.releasesDocumentLane === undefined
      ? {}
      : { releasesDocumentLane: tools.releasesDocumentLane }),
    onStatus: (toolCallId, status) =>
      dispatch({ type: "callStatusChanged", toolCallId, status }),
    onError: report,
  });

  const run = (command: SessionCommand<Context>) => {
    switch (command.type) {
      case "submit": {
        const { messageId } = command.send;
        serverAdapter.submit(command.send).then(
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
        const { stopId } = command;
        const stillWanted = () =>
          pendingStopsOf(state).some(({ id }) => id === stopId);
        serverAdapter.stop({ stillWanted }).then(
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
        return;
      case "receipt":
        // Taken in before the step's listeners heard of it (`followHostTurns`).
        return;
    }
  };

  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const dispatch = (event: SessionEvent<Context>) => {
    if (closed && !finishingStop(event)) return;
    queue.push(event);
    if (dispatching) return;
    dispatching = true;
    try {
      let next = queue.shift();
      while (next !== undefined) {
        const step = reduceSession(state, next, tools);
        onStep?.(next, step.commands);
        followHostTurns(step.commands);
        if (step.state !== state) {
          state = step.state;
          notify();
        }
        for (const command of step.commands) {
          if (!closed || runsAfterClose.has(command.type)) run(command);
        }
        next = queue.shift();
      }
      answerSettledHostTurns();
    } finally {
      dispatching = false;
    }
  };

  const unobserve = serverAdapter.observe((observation) =>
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
    sendFromHost: ({ messageId, text, ledgerComments }, contextFor) => {
      const known = hostTurns.get(messageId);
      if (closed) {
        return Promise.resolve(
          known === undefined ? "not-admitted" : knownOutcomeOf(known),
        );
      }
      if (known?.admitted === true) return Promise.resolve("admitted");
      const entry: HostTurnEntry = known ?? {
        send: {
          text,
          context: contextFor?.(),
          ...(ledgerComments === true ? { ledgerComments: true } : {}),
        },
        admitted: false,
        mayHaveArrived: false,
        waiting: [],
      };
      hostTurns.set(messageId, entry);
      const onItsWay = entry.waiting.length > 0 || isOnItsWay(messageId);
      const answer = new Promise<SendOutcome>((resolve) => {
        entry.waiting.push(resolve);
      });
      // On its way: the answer it waits for is this one's too.
      if (onItsWay) return answer;
      if (state.sends.some((send) => send.messageId === messageId)) {
        dispatch({ type: "sendRetried", messageId });
      } else {
        const { send } = entry;
        dispatch({
          type: "sendRequested",
          messageId,
          text: send.text,
          ...(send.context === undefined ? {} : { context: send.context }),
          host: true,
          ...(send.ledgerComments === true ? { ledgerComments: true } : {}),
        });
      }
      return answer;
    },
    respondToApproval: ({ toolCallId, kind }) => {
      if (closed) return;
      approvals?.resolve(toolCallId, kind);
    },
    reconnect: () => {
      if (!closed) serverAdapter.reconnect();
    },
    close: () => {
      closed = true;
      // Nothing new goes out after this: a send or retry still queued, the
      // composer's, the thread's or a host's, is dropped. What a step
      // already emitted runs on, with its automatic repeat and the Stop a
      // leave owes. A host's sender hears what is known of its turn.
      for (let index = queue.length - 1; index >= 0; index -= 1) {
        const event = queue[index];
        if (event?.type === "sendRequested" || event?.type === "sendRetried") {
          queue.splice(index, 1);
        }
      }
      for (const entry of hostTurns.values()) {
        answerHost(entry, knownOutcomeOf(entry));
      }
      unobserve();
      unfollowApprovals?.();
      listeners.clear();
    },
  };
};
