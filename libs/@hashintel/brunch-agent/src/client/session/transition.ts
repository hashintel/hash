import { recordedCallsOf } from "./server-record";

import type { CallStatus } from "../thread/view";
import type { SessionStopResult, SendRefusalReason } from "./server-adapter";
import type { ObservationSnapshot } from "./server-record";

/** Which tools this page's browser runs on its own when the server issues a call. */
export type BrowserToolPolicy = {
  readonly runsInBrowser: (toolName: string) => boolean;
  /** Whether a tool releases the document lane once it starts executing. */
  readonly releasesDocumentLane?: (toolName: string) => boolean;
};

/**
 * A message this page has sent that the record does not show yet: `sending`
 * until the server answers, `confirming` while it is sent once more after an
 * answer was lost, `admitted` once the server admitted it, and `unconfirmed`
 * when the repeat's answer was lost too, until the person retries it.
 */
export type LocalSend<Context = unknown> = {
  /** The page's id, kept as the message's display id until the record shows it. */
  readonly messageId: string;
  readonly text: string;
  /**
   * The host context the backend frames into the message, read once at the
   * send so a repeat carries the same payload. Opaque to the model.
   */
  readonly context: Context | undefined;
  readonly state: "sending" | "confirming" | "admitted" | "unconfirmed";
  /**
   * Set once the person retries the send after it was unconfirmed: an earlier
   * attempt may have arrived, so a refusal of a later one does not prove the
   * message was never sent.
   */
  readonly retried?: true;
  /** Set by the admission; the record ties its message to the send only by it. */
  readonly submissionId?: string;
  /**
   * Set when a host sent it beside the composer (Ledger comments, an
   * experiment's results): it never owned the composer's draft, so a refusal
   * restores none, and its sender hears how it ended (`receipt`).
   */
  readonly host?: true;
  /** Set when the text is a batch of Ledger comments, which the backend frames as their own turn. */
  readonly ledgerComments?: true;
};

/**
 * How a host turn ended for its sender: `admitted` once the server admitted
 * it (not once its reply finished), `not-admitted` when it is known never to
 * have reached the conversation, `unconfirmed` when it may have.
 */
export type SendOutcome = "admitted" | SendRefusalReason;

/** A browser call's status as its runner last reported it. */
export type StartedCallStatus = Exclude<
  CallStatus,
  "awaiting-consent" | "held-elsewhere"
>;

/** A browser call this page has started. */
export type StartedCall = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly submissionId: string;
  readonly status: StartedCallStatus;
};

/** An operational failure shown to the person until dismissed or superseded. */
export type SessionNotice = {
  readonly source: string;
  readonly message: string;
};

/**
 * A Stop the record has not confirmed, and the cohort it ends: the
 * submissions known unsettled when it was asked for, and this page's sends
 * still being admitted then. `leave` when the page asked for it on its way
 * out rather than the person, and then only this page's own submissions; a
 * send from this page withdraws that one, and it never ends a submission a
 * Stop's answer said was not running (`answeredNotRunning`) or that the
 * person's pending Stop holds, even one a retry is admitted as. It goes out
 * once, while one of `submissionIds` it may end is left, when none of its
 * sends is pending; with neither left, it ends. Leaving while the person's Stop is pending asks for a Stop of its
 * own only for this page's work that one does not hold, a retry made after
 * it included (`overtakenStop`).
 */
export type StopAttempt = {
  /**
   * This Stop's own, never reused: the backend's answer to it carries this,
   * so the answer to an earlier Stop, withdrawn or ended, changes nothing of
   * a later one, however their submissions overlap.
   */
  readonly id: number;
  /**
   * The cohort's submissions not yet settled, in the order the Stop learned
   * them: those known unsettled when it was asked for, then each that a send
   * it awaits was admitted as. Empty while it knows none.
   */
  readonly submissionIds: readonly string[];
  /**
   * This page's sends still being admitted when the Stop was asked for,
   * while each still is (`sending`, or `confirming` in its automatic
   * repeat). Flue's abort ends the conversation's work as it stands, so it
   * waits for what those sends start. One that is not admitted leaves the
   * cohort without ending the Stop. A send made after the Stop, a retry
   * included, is never added, even under the same delivery key. Absent
   * when none.
   */
  readonly awaiting?: readonly string[];
  readonly reason: "user" | "leave";
  /** `failed` once the backend could not ask the server to stop. */
  readonly state: "requested" | "failed";
};

export type SessionState<Context = unknown> = {
  readonly observation: ObservationSnapshot;
  /** This page's messages the record does not show yet, in order. */
  readonly sends: readonly LocalSend<Context>[];
  /** Submissions admitted from this page, whose browser calls this page runs. */
  readonly submissionsStartedHere: ReadonlySet<string>;
  /** Browser calls this page has started, by `toolCallId`. */
  readonly calls: ReadonlyMap<string, StartedCall>;
  readonly stop: StopAttempt | undefined;
  /**
   * The person's Stop still pending when the page left with work of its own
   * that Stop does not cover: it finishes beside the leave's Stop, then in
   * `stop`, with its own cohort and answer, so the leave neither stretches it
   * nor loses it. Set only while `stop` holds that leave's Stop, which it
   * replaces once that one ends or is withdrawn.
   */
  readonly overtakenStop: StopAttempt | undefined;
  /**
   * The submissions of a Stop the server answered with nothing running, so
   * that leaving does not ask again for what is known to have ended before
   * the record shows it settled, though a send leaving awaits is admitted
   * as one of them (a retry the server deduplicates). Each is dropped once
   * the record shows it settled. A Stop that failed adds none.
   */
  readonly answeredNotRunning: ReadonlySet<string>;
  /** The `id` of the latest Stop asked for; the next one takes the one after. */
  readonly lastStopId: number;
  readonly notice: SessionNotice | undefined;
};

export type SessionEvent<Context = unknown> =
  | { readonly type: "observed"; readonly observation: ObservationSnapshot }
  | {
      readonly type: "sendRequested";
      readonly messageId: string;
      readonly text: string;
      readonly context?: Context;
      /** A host's turn: see `LocalSend.host`. */
      readonly host?: true;
      readonly ledgerComments?: true;
    }
  | {
      readonly type: "sendAdmitted";
      readonly messageId: string;
      readonly submissionId: string;
    }
  | {
      readonly type: "sendRefused";
      readonly messageId: string;
      readonly reason: SendRefusalReason;
      /** What the backend rejected with, for the report. */
      readonly error?: unknown;
    }
  | { readonly type: "sendRetried"; readonly messageId: string }
  | {
      readonly type: "callStatusChanged";
      readonly toolCallId: string;
      readonly status: StartedCallStatus;
    }
  /** The person stops the running reply, whichever page started it. */
  | { readonly type: "stopRequested" }
  /** The backend's answer to the `stop` command of the Stop `stopId`. */
  | {
      readonly type: "stopAnswered";
      readonly stopId: number;
      readonly result: SessionStopResult;
    }
  | {
      readonly type: "stopFailed";
      readonly stopId: number;
      readonly error: unknown;
    }
  /** The page's session ends: its calls end, and its own running reply is stopped. */
  | { readonly type: "pageLeft" }
  | { readonly type: "noticeDismissed" };

/** A call the server issued to this page, as the record shows it. */
export type IssuedBrowserCall = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly submissionId: string;
  readonly input: unknown;
};

export type SessionCommand<Context = unknown> =
  | { readonly type: "submit"; readonly send: LocalSend<Context> }
  /** Tells a host turn's sender how it ended; emitted once per send, for host turns only. */
  | {
      readonly type: "receipt";
      readonly messageId: string;
      readonly outcome: SendOutcome;
    }
  | { readonly type: "startCall"; readonly call: IssuedBrowserCall }
  | {
      readonly type: "abortCall";
      readonly toolCallId: string;
      /**
       * Set when the record ended the call with an error: the call's own
       * error is still reported, though the abort itself is not.
       */
      readonly reportsError?: true;
    }
  /**
   * Asks the server to stop the conversation's work for the Stop `stopId`,
   * unless that Stop is withdrawn or ended before it goes out.
   */
  | {
      readonly type: "stop";
      readonly stopId: number;
      readonly reason: StopAttempt["reason"];
    }
  /** Puts a refused send's text back where the person writes. */
  | { readonly type: "restoreDraft"; readonly text: string }
  | { readonly type: "report"; readonly error: unknown };

export type SessionStep<Context = unknown> = {
  readonly state: SessionState<Context>;
  readonly commands: readonly SessionCommand<Context>[];
};

export const initialSessionState: SessionState<never> = {
  observation: { phase: "loading", record: undefined, error: undefined },
  sends: [],
  submissionsStartedHere: new Set(),
  calls: new Map(),
  stop: undefined,
  overtakenStop: undefined,
  answeredNotRunning: new Set(),
  lastStopId: 0,
  notice: undefined,
};

/** What the page tells the person when a send does not go out. */
export const sendNotices = {
  notAdmitted: {
    source: "send",
    message: "The message was not sent. Its text is back in the composer.",
  },
  replyRunning: {
    source: "send",
    message: "A reply is still running. Send the message once it has finished.",
  },
  mayNotBeSent: {
    source: "send",
    message: "The message may not have been sent. Retry it to make sure.",
  },
  /** A host turn's refusal: the composer's draft was never its own. */
  notSent: {
    source: "send",
    message: "The message was not sent.",
  },
} as const satisfies Record<string, SessionNotice>;

/** What the page tells the person when a Stop does not reach the server. */
export const stopNotices = {
  failed: {
    source: "stop",
    message: "The reply could not be stopped. Try again.",
  },
} as const satisfies Record<string, SessionNotice>;

/**
 * A notice for one failure: an object of its own, so a failure that repeats
 * an earlier one still shows as new while each notice keeps its object until
 * the next failure replaces it.
 */
const noticeFor = (notice: SessionNotice): SessionNotice => ({
  ...notice,
});

/** Whether `notice` is one `noticeFor` made from `kind`. */
const isNoticeOf = (
  notice: SessionNotice | undefined,
  kind: SessionNotice,
): boolean => notice?.source === kind.source && notice.message === kind.message;

const finished: ReadonlySet<StartedCallStatus> = new Set([
  "done",
  "failed",
  "ended",
]);

/** The Stops waiting for the record, the overtaken one first. */
export const pendingStopsOf = (
  state: SessionState<unknown>,
): readonly StopAttempt[] =>
  [state.overtakenStop, state.stop].filter(
    (stop): stop is StopAttempt => stop?.state === "requested",
  );

/**
 * `state` holding `stop` and `overtaken`: the overtaken Stop takes `stop`
 * back once the leave's Stop there has ended. The same state when neither
 * changed.
 */
const withStopsHeld = <Context>(
  state: SessionState<Context>,
  stop: StopAttempt | undefined,
  overtaken: StopAttempt | undefined,
): SessionState<Context> => {
  if (stop === state.stop && overtaken === state.overtakenStop) return state;
  return stop === undefined
    ? { ...state, stop: overtaken, overtakenStop: undefined }
    : { ...state, stop, overtakenStop: overtaken };
};

/** `state` with each Stop it holds passed through `change`, which ends it by returning `undefined`. */
const withEachStop = <Context>(
  state: SessionState<Context>,
  change: (stop: StopAttempt) => StopAttempt | undefined,
): SessionState<Context> =>
  withStopsHeld(
    state,
    state.stop && change(state.stop),
    state.overtakenStop && change(state.overtakenStop),
  );

/**
 * Starts each call the record shows waiting on a browser, of a submission
 * this page started, once, in the record's order. The record's output for a
 * call says how it ended (`done` or `failed`), even when it arrives with its
 * submission's settlement or contradicts what the runner reported, as when
 * the answer to a posted result was lost. A call not yet finished whose part
 * has an output is aborted, so a call the server gave up on stops; when the
 * output is this page's own answer, the abort comes after the result was
 * posted and changes nothing. A call the runner already finished is only
 * corrected, as there is nothing left to abort. A call not yet finished whose
 * part has left the record, or whose submission settled with no output for
 * it, ends. A call that ended (stopped, left, or gone from the record) stays
 * ended. A submission a pending Stop is ending starts no calls.
 */
const reconcileCalls = <Context>(
  state: SessionState<Context>,
  tools: BrowserToolPolicy,
): SessionStep<Context> => {
  const record = state.observation.record;
  const recorded = recordedCallsOf(record);
  const settled = new Set(
    (record?.settlements ?? []).map(({ submissionId }) => submissionId),
  );
  // A submission being stopped starts no more calls; if the Stop fails, the
  // reply runs on and its calls start again.
  const stopping = new Set(
    pendingStopsOf(state).flatMap(({ submissionIds }) => submissionIds),
  );
  const commands: SessionCommand<Context>[] = [];
  const calls = new Map(state.calls);
  let changed = false;

  const byId = new Map(recorded.map((call) => [call.toolCallId, call]));
  for (const call of state.calls.values()) {
    if (call.status === "ended") continue;
    const part = byId.get(call.toolCallId);
    const output: StartedCallStatus | undefined =
      part?.state === "output-available"
        ? "done"
        : part?.state === "output-error"
          ? "failed"
          : undefined;
    if (finished.has(call.status)) {
      if (output !== undefined && output !== call.status) {
        calls.set(call.toolCallId, { ...call, status: output });
        changed = true;
      }
      continue;
    }
    const ending: StartedCallStatus | undefined =
      output ??
      (part === undefined || settled.has(call.submissionId)
        ? "ended"
        : undefined);
    if (ending !== undefined) {
      calls.set(call.toolCallId, { ...call, status: ending });
      changed = true;
      commands.push(
        ending === "failed"
          ? {
              type: "abortCall",
              toolCallId: call.toolCallId,
              reportsError: true,
            }
          : { type: "abortCall", toolCallId: call.toolCallId },
      );
    }
  }

  for (const part of recorded) {
    const { submissionId } = part;
    if (
      part.state !== "input-available" ||
      submissionId === undefined ||
      calls.has(part.toolCallId) ||
      settled.has(submissionId) ||
      stopping.has(submissionId) ||
      !state.submissionsStartedHere.has(submissionId) ||
      !tools.runsInBrowser(part.toolName)
    ) {
      continue;
    }
    calls.set(part.toolCallId, {
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      submissionId,
      status: "waiting",
    });
    changed = true;
    commands.push({
      type: "startCall",
      call: {
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        submissionId,
        input: part.input,
      },
    });
  }

  return changed
    ? { state: { ...state, calls }, commands }
    : { state, commands };
};

/**
 * Drops each send the record shows, matched by the page's id or by its
 * submission, never by text. A host turn the record shows before an
 * admission answered it, while it is on its way or once unconfirmed, has
 * arrived: its sender hears so here.
 */
const dropRecordedSends = <Context>(
  state: SessionState<Context>,
): SessionStep<Context> => {
  const messages = state.observation.record?.messages ?? [];
  const ids = new Set(messages.map(({ id }) => id));
  const submissions = new Set(
    messages.flatMap(({ submissionId }) =>
      submissionId === undefined ? [] : [submissionId],
    ),
  );
  const sends = state.sends.filter(
    (send) =>
      !ids.has(send.messageId) &&
      (send.submissionId === undefined || !submissions.has(send.submissionId)),
  );
  if (sends.length === state.sends.length) return { state, commands: [] };
  const commands = state.sends.flatMap((send): SessionCommand<Context>[] =>
    send.host === true && send.state !== "admitted" && !sends.includes(send)
      ? [{ type: "receipt", messageId: send.messageId, outcome: "admitted" }]
      : [],
  );
  return { state: { ...state, sends }, commands };
};

/** `step` followed by `next`, the commands of both in order. */
const thenStep = <Context>(
  step: SessionStep<Context>,
  next: (state: SessionState<Context>) => SessionStep<Context>,
): SessionStep<Context> => {
  const after = next(step.state);
  return {
    state: after.state,
    commands: [...step.commands, ...after.commands],
  };
};

/** The receipt a host turn's sender hears; none for a composer send. */
const receiptFor = <Context>(
  send: Pick<LocalSend, "messageId" | "host">,
  outcome: SendOutcome,
): SessionCommand<Context>[] =>
  send.host === true
    ? [{ type: "receipt", messageId: send.messageId, outcome }]
    : [];

/** The submissions the record shows settled. */
const settledSubmissionsOf = (state: SessionState<unknown>) =>
  new Set(
    (state.observation.record?.settlements ?? []).map(
      ({ submissionId }) => submissionId,
    ),
  );

/**
 * Whether a new send must wait: a submission the record shows has not
 * settled, whichever page started it, or a send of this page is still on its
 * way. An unconfirmed send does not hold others back; if the server did admit
 * it, the record shows its submission running.
 */
const replyRunning = (state: SessionState<unknown>) => {
  const messages = state.observation.record?.messages ?? [];
  const settled = settledSubmissionsOf(state);
  return (
    messages.some(
      ({ submissionId }) =>
        submissionId !== undefined && !settled.has(submissionId),
    ) || state.sends.some((send) => send.state !== "unconfirmed")
  );
};

/** Replaces the send `messageId` names; the state unchanged when there is none. */
const withSend = <Context>(
  state: SessionState<Context>,
  messageId: string,
  change: (send: LocalSend<Context>) => LocalSend<Context>,
): SessionState<Context> => ({
  ...state,
  sends: state.sends.map((send) =>
    send.messageId === messageId ? change(send) : send,
  ),
});

/**
 * The first submission the record shows that has not settled and that this
 * page does not know it started: whichever page started it, it may be the
 * one a send whose answers were lost was admitted as.
 */
const firstUnknownRunningSubmissionOf = (state: SessionState<unknown>) => {
  const settled = settledSubmissionsOf(state);
  return (state.observation.record?.messages ?? []).find(
    ({ submissionId }) =>
      submissionId !== undefined &&
      !settled.has(submissionId) &&
      !state.submissionsStartedHere.has(submissionId),
  )?.submissionId;
};

const isBeingAdmitted = (send: LocalSend<unknown>) =>
  send.state === "sending" || send.state === "confirming";

/** This page's sends being admitted, which a Stop asked for now awaits. */
const sendsBeingAdmitted = (state: SessionState<unknown>) =>
  state.sends.filter(isBeingAdmitted).map(({ messageId }) => messageId);

/**
 * Of `awaited`, the sends still being admitted. Each left that state for good
 * once answered: a later retry of the same message is the person's new
 * attempt, not the one the Stop waits for.
 */
const stillAdmitting = (
  state: SessionState<unknown>,
  awaited: readonly string[],
): readonly string[] =>
  awaited.filter((messageId) =>
    state.sends.some(
      (send) => send.messageId === messageId && isBeingAdmitted(send),
    ),
  );

/** `stop` awaiting `awaited`, without the field when nothing is. */
const stopAwaiting = (
  stop: StopAttempt,
  awaited: readonly string[],
): StopAttempt => {
  const { awaiting: _, ...rest } = stop;
  return awaited.length === 0 ? rest : { ...rest, awaiting: awaited };
};

/**
 * Of `submissionIds`, those a Stop for `reason` may end. The person's Stop
 * may end any. Leaving ends none that a Stop's answer said were not running,
 * nor any the person's pending Stop holds, whose own abort ends it however
 * it is answered: whether leaving knew the submission when it was asked for
 * or learned it after, from a send it awaited, even once the page has
 * closed and takes in no more answers.
 */
const stoppableFor = (
  state: SessionState<unknown>,
  reason: StopAttempt["reason"],
  submissionIds: readonly string[],
): readonly string[] => {
  if (reason === "user") return submissionIds;
  const pressed = new Set(
    pendingStopsOf(state).flatMap((stop) =>
      stop.reason === "user" ? stop.submissionIds : [],
    ),
  );
  return submissionIds.filter(
    (submissionId) =>
      !state.answeredNotRunning.has(submissionId) && !pressed.has(submissionId),
  );
};

/**
 * Drops each send a pending Stop awaits that has been answered since. Once
 * none is left, the Stop goes out while its cohort holds a submission it may
 * end (`stoppableFor`), or ends when it has none: no send of its cohort was
 * admitted, or leaving was told that each it learned was not running. Each
 * Stop held goes out on its own cohort alone.
 */
const releaseAwaitedStop = <Context>(
  step: SessionStep<Context>,
): SessionStep<Context> => {
  const commands = [...step.commands];
  const state = withEachStop(step.state, (stop) => {
    if (stop.awaiting === undefined) return stop;
    const awaited = stillAdmitting(step.state, stop.awaiting);
    if (awaited.length === stop.awaiting.length) return stop;
    const released = stopAwaiting(stop, awaited);
    if (awaited.length > 0 || released.state !== "requested") return released;
    const submissionIds = stoppableFor(
      step.state,
      released.reason,
      released.submissionIds,
    );
    if (submissionIds.length === 0) return undefined;
    commands.push({
      type: "stop",
      stopId: released.id,
      reason: released.reason,
    });
    return { ...released, submissionIds };
  });
  return state === step.state ? step : { state, commands };
};

/**
 * The submissions a pressed Stop ends: each the record shows running,
 * whichever page started it, then each of this page's admitted ones the
 * record does not show yet. Its one request names none of them; that
 * relies on Flue's abort, which ends the whole conversation's work, so they
 * all end; a backend that stops one submission at a time needs this
 * revisited.
 */
const stopTargetsOf = (state: SessionState<unknown>) => {
  const settled = settledSubmissionsOf(state);
  const targets = new Set(
    (state.observation.record?.messages ?? []).flatMap(({ submissionId }) =>
      submissionId === undefined || settled.has(submissionId)
        ? []
        : [submissionId],
    ),
  );
  for (const send of state.sends) {
    if (
      send.state === "admitted" &&
      send.submissionId !== undefined &&
      !settled.has(send.submissionId)
    ) {
      targets.add(send.submissionId);
    }
  }
  return [...targets];
};

/**
 * The submissions leaving ends: only the running ones this page started that
 * it may end (`stoppableFor`). Another page's reply runs on.
 */
const leaveTargetsOf = (state: SessionState<unknown>) => {
  const settled = settledSubmissionsOf(state);
  return stoppableFor(
    state,
    "leave",
    [...state.submissionsStartedHere].filter(
      (submissionId) => !settled.has(submissionId),
    ),
  );
};

/**
 * Whether the person may stop now: the record shows a running submission,
 * whoever started it, or this page's send is being admitted or admitted and
 * not settled, and no Stop is already waiting for the record.
 */
export const mayStop = (state: SessionState<unknown>): boolean =>
  pendingStopsOf(state).length === 0 &&
  (stopTargetsOf(state).length > 0 || state.sends.some(isBeingAdmitted));

/** One recorded call; a later turn may reuse the call id, so its submission is part of it. */
type RecordedCallId = {
  readonly toolCallId: string;
  readonly submissionId: string;
};

/** The latest call the record holds under `toolCallId` in a submission this page started. */
export const ownCallOf = (
  state: SessionState<unknown>,
  toolCallId: string,
): RecordedCallId | undefined => {
  const submissionId = recordedCallsOf(state.observation.record).findLast(
    (call) =>
      call.toolCallId === toolCallId &&
      call.submissionId !== undefined &&
      state.submissionsStartedHere.has(call.submissionId),
  )?.submissionId;
  return submissionId === undefined ? undefined : { toolCallId, submissionId };
};

/**
 * Where a call that a card runs itself stands: `answered` once the record
 * holds its output, and otherwise `ended` once it failed or left the record,
 * its submission settled, or a Stop that has not failed covers it.
 */
export const cardCallStanding = (
  state: SessionState<unknown>,
  { toolCallId, submissionId }: RecordedCallId,
): "open" | "answered" | "ended" => {
  const call = recordedCallsOf(state.observation.record).findLast(
    (recorded) =>
      recorded.toolCallId === toolCallId &&
      recorded.submissionId === submissionId,
  );
  if (call?.state === "output-available") return "answered";
  return call === undefined ||
    call.state.startsWith("output-") ||
    settledSubmissionsOf(state).has(submissionId) ||
    state.answeredNotRunning.has(submissionId) ||
    pendingStopsOf(state).some((stop) =>
      stop.submissionIds.includes(submissionId),
    )
    ? "ended"
    : "open";
};

/** Ends each started call `which` picks that has not finished, aborting it. */
const endCalls = <Context>(
  state: SessionState<Context>,
  which: (call: StartedCall) => boolean,
): SessionStep<Context> => {
  const calls = new Map(state.calls);
  const commands: SessionCommand<Context>[] = [];
  for (const call of state.calls.values()) {
    if (finished.has(call.status) || !which(call)) continue;
    calls.set(call.toolCallId, { ...call, status: "ended" });
    commands.push({ type: "abortCall", toolCallId: call.toolCallId });
  }
  return commands.length === 0
    ? { state, commands }
    : { state: { ...state, calls }, commands };
};

/**
 * Records a new Stop of `submissionIds` and of the sends in `awaited`, or
 * nothing when both are empty. The submissions' started calls end at once;
 * the server is asked to stop the conversation's work unless the Stop awaits
 * a send or knows no submission (`releaseAwaitedStop` asks once none is
 * awaited).
 */
const requestStop = <Context>(
  state: SessionState<Context>,
  submissionIds: readonly string[],
  reason: StopAttempt["reason"],
  awaited: readonly string[],
): SessionStep<Context> => {
  if (submissionIds.length === 0 && awaited.length === 0) {
    return { state, commands: [] };
  }
  const id = state.lastStopId + 1;
  const stop = stopAwaiting(
    { id, submissionIds, reason, state: "requested" },
    awaited,
  );
  const cohort = new Set(submissionIds);
  const ended = endCalls(state, (call) => cohort.has(call.submissionId));
  return {
    state: { ...ended.state, stop, overtakenStop: undefined, lastStopId: id },
    commands:
      submissionIds.length > 0 && stop.awaiting === undefined
        ? [...ended.commands, { type: "stop", stopId: id, reason }]
        : ended.commands,
  };
};

/**
 * A send from this page withdraws a Stop asked for on leaving: the new
 * message wins. A Stop the person pressed before it stays.
 */
const withoutLeaveStop = <Context>(
  state: SessionState<Context>,
): SessionState<Context> =>
  state.stop?.reason === "leave"
    ? withStopsHeld(state, undefined, state.overtakenStop)
    : state;

/**
 * Each pending Stop's cohort with `submissionId` added, when it awaited the
 * send `messageId` and the submission has not settled.
 */
const stopsWithAdmission = <Context>(
  state: SessionState<Context>,
  messageId: string,
  submissionId: string,
): SessionState<Context> => {
  const settled = settledSubmissionsOf(state).has(submissionId);
  return withEachStop(state, (stop) =>
    stop.state !== "requested" ||
    stop.awaiting?.includes(messageId) !== true ||
    stop.submissionIds.includes(submissionId) ||
    settled
      ? stop
      : { ...stop, submissionIds: [...stop.submissionIds, submissionId] },
  );
};

/** `answeredNotRunning` without the submissions the record shows settled. */
const withoutSettledAnswered = <Context>(
  state: SessionState<Context>,
): SessionState<Context> => {
  const settled = settledSubmissionsOf(state);
  const answeredNotRunning = new Set(
    [...state.answeredNotRunning].filter(
      (submissionId) => !settled.has(submissionId),
    ),
  );
  return answeredNotRunning.size === state.answeredNotRunning.size
    ? state
    : { ...state, answeredNotRunning };
};

/**
 * Each Stop without the submissions the record shows settled. One ends with
 * the last of them, unless it still awaits a send that may start another.
 */
const stopsWithoutSettled = <Context>(
  state: SessionState<Context>,
): SessionState<Context> => {
  const settled = settledSubmissionsOf(state);
  return withEachStop(state, (stop) => {
    const submissionIds = stop.submissionIds.filter(
      (submissionId) => !settled.has(submissionId),
    );
    if (submissionIds.length === stop.submissionIds.length) return stop;
    return submissionIds.length === 0 && stop.awaiting === undefined
      ? undefined
      : { ...stop, submissionIds };
  });
};

/**
 * Follows a send a pressed Stop awaited, now unconfirmed, while the Stop
 * knows no submission. Flue's record keeps neither the page's message id nor
 * its delivery key, so the Stop cannot follow that message into the record.
 * A pressed Stop may stop any running submission, so it takes the first the
 * record shows that this page does not know it started, if any: one this
 * page knows is not the lost send, and the Stop already holds it if its
 * cohort does, so it was started after the press. Such a submission has no
 * calls started here to end. A leave Stop stops only this page's own reply,
 * which the page cannot tell apart, so it drops the send alone. Either way
 * the send leaves the cohort (`releaseAwaitedStop`).
 */
const stopAfterUnconfirmedSend = <Context>(
  state: SessionState<Context>,
  messageId: string,
): SessionState<Context> => {
  const running = firstUnknownRunningSubmissionOf(state);
  return running === undefined
    ? state
    : withEachStop(state, (stop) =>
        stop.state !== "requested" ||
        stop.reason !== "user" ||
        stop.awaiting?.includes(messageId) !== true ||
        stop.submissionIds.length > 0
          ? stop
          : { ...stop, submissionIds: [running] },
      );
};

/** The step `event` makes, before a Stop it awaited is released. */
const reduceEvent = <Context>(
  state: SessionState<Context>,
  event: SessionEvent<Context>,
  tools: BrowserToolPolicy,
): SessionStep<Context> => {
  switch (event.type) {
    case "observed": {
      const dropped = dropRecordedSends({
        ...state,
        observation: event.observation,
      });
      // However a submission settled, the record now says how it ended.
      return thenStep(dropped, (next) =>
        reconcileCalls(
          stopsWithoutSettled(withoutSettledAnswered(next)),
          tools,
        ),
      );
    }
    case "sendRequested": {
      if (replyRunning(state)) {
        return {
          state: { ...state, notice: noticeFor(sendNotices.replyRunning) },
          commands:
            event.host === true
              ? receiptFor(event, "not-admitted")
              : [{ type: "restoreDraft", text: event.text }],
        };
      }
      const send: LocalSend<Context> = {
        messageId: event.messageId,
        text: event.text,
        context: event.context,
        state: "sending",
        ...(event.host === true ? { host: true } : {}),
        ...(event.ledgerComments === true ? { ledgerComments: true } : {}),
      };
      return {
        state: withoutLeaveStop({ ...state, sends: [...state.sends, send] }),
        commands: [{ type: "submit", send }],
      };
    }
    case "sendAdmitted": {
      const submissionsStartedHere = new Set(state.submissionsStartedHere);
      submissionsStartedHere.add(event.submissionId);
      const admittedSend = state.sends.find(
        (send) => send.messageId === event.messageId,
      );
      const wasRetried = admittedSend?.retried === true;
      const admitted = withSend(state, event.messageId, (send) => ({
        ...send,
        state: "admitted",
        submissionId: event.submissionId,
      }));
      // The retried send the notice was about has arrived.
      const notice =
        isNoticeOf(state.notice, sendNotices.mayNotBeSent) &&
        wasRetried &&
        !admitted.sends.some((send) => send.state === "unconfirmed")
          ? undefined
          : state.notice;
      // A Stop that awaited this send now knows its submission, unless it
      // has already settled; it goes out once it awaits no other.
      const stopped = stopsWithAdmission(
        { ...admitted, submissionsStartedHere, notice },
        event.messageId,
        event.submissionId,
      );
      // The record can show the submission, and its calls, before the
      // admission arrives, and so drop the send in this same step.
      const receipt =
        admittedSend !== undefined && isBeingAdmitted(admittedSend)
          ? receiptFor<Context>(admittedSend, "admitted")
          : [];
      return thenStep({ state: stopped, commands: receipt }, (next) =>
        thenStep(dropRecordedSends(next), (dropped) =>
          reconcileCalls(dropped, tools),
        ),
      );
    }
    case "sendRefused": {
      const send = state.sends.find(
        ({ messageId }) => messageId === event.messageId,
      );
      if (
        send === undefined ||
        send.state === "admitted" ||
        send.state === "unconfirmed"
      ) {
        return { state, commands: [] };
      }
      if (
        event.reason === "not-admitted" &&
        send.state === "sending" &&
        send.retried !== true
      ) {
        // A host turn's text was never in the composer: its sender keeps it.
        return {
          state: {
            ...state,
            sends: state.sends.filter((entry) => entry !== send),
            notice: noticeFor(
              send.host === true
                ? sendNotices.notSent
                : sendNotices.notAdmitted,
            ),
          },
          commands: [
            ...(send.host === true
              ? []
              : [
                  {
                    type: "restoreDraft" as const,
                    text: send.text,
                  },
                ]),
            { type: "report", error: event.error },
            ...receiptFor<Context>(send, "not-admitted"),
          ],
        };
      }
      if (event.reason === "unconfirmed" && send.state === "sending") {
        // Sent once more under the same delivery key: a server that admitted
        // it answers with the original submission.
        const confirming = { ...send, state: "confirming" as const };
        return {
          state: withSend(state, send.messageId, () => confirming),
          commands: [{ type: "submit", send: confirming }],
        };
      }
      // After a lost answer, a refusal proves only that this attempt was not
      // admitted; an earlier one may have been, so the send is never
      // reported as not sent. A Stop that awaited it follows it as far as it
      // can (`stopAfterUnconfirmedSend`) and lets it go.
      const stopped = releaseAwaitedStop({
        state: stopAfterUnconfirmedSend(
          withSend(state, send.messageId, (entry) => ({
            ...entry,
            state: "unconfirmed",
          })),
          send.messageId,
        ),
        commands: [],
      });
      return {
        state: {
          ...stopped.state,
          notice:
            event.reason === "not-admitted"
              ? noticeFor(sendNotices.mayNotBeSent)
              : state.notice,
        },
        commands: [
          ...stopped.commands,
          { type: "report", error: event.error },
          ...receiptFor<Context>(send, "unconfirmed"),
        ],
      };
    }
    case "sendRetried": {
      const send = state.sends.find(
        ({ messageId }) => messageId === event.messageId,
      );
      if (send?.state !== "unconfirmed") return { state, commands: [] };
      // Allowed while a reply runs: if the lost send was admitted, its
      // submission may be the one running, and only a retry under the same
      // delivery key (answered with that submission) lets this page run its
      // browser calls. The cost: a retry of a send that never arrived starts
      // a second submission beside the running one, which the rule that a
      // send waits for a running reply would otherwise refuse.
      const sending = {
        ...send,
        state: "sending" as const,
        retried: true as const,
      };
      return {
        state: withoutLeaveStop(withSend(state, send.messageId, () => sending)),
        commands: [{ type: "submit", send: sending }],
      };
    }
    case "stopRequested": {
      if (pendingStopsOf(state).length > 0) return { state, commands: [] };
      return requestStop(
        state,
        stopTargetsOf(state),
        "user",
        sendsBeingAdmitted(state),
      );
    }
    case "stopAnswered": {
      // The server had nothing running to stop: the Stop it answers no
      // longer waits, even before the record shows the settlement, and its
      // submissions are not asked for again on leaving. An answer to an
      // earlier Stop, withdrawn or ended, changes nothing.
      const answered = pendingStopsOf(state).find(
        ({ id }) => id === event.stopId,
      );
      if (event.result !== "already-settled" || answered === undefined) {
        return { state, commands: [] };
      }
      return {
        state: {
          ...withEachStop(state, (stop) =>
            stop === answered ? undefined : stop,
          ),
          answeredNotRunning: new Set([
            ...state.answeredNotRunning,
            ...answered.submissionIds,
          ]),
        },
        commands: [],
      };
    }
    case "stopFailed": {
      // Always reported; only the pending Stop it answers is marked failed
      // and shown, never a later Stop that replaced it, nor a leave's Stop
      // beside the person's one that failed.
      const report: SessionCommand<Context> = {
        type: "report",
        error: event.error,
      };
      const failed = withEachStop(state, (stop) =>
        stop.id === event.stopId && stop.state === "requested"
          ? { ...stop, state: "failed" }
          : stop,
      );
      return failed === state
        ? { state, commands: [report] }
        : {
            state: { ...failed, notice: noticeFor(stopNotices.failed) },
            commands: [report],
          };
    }
    case "pageLeft": {
      const ended = endCalls(state, () => true);
      const { stop } = state;
      if (stop?.state === "requested" && stop.reason === "leave") return ended;
      // A Stop the person pressed still pending ends the conversation's work
      // as it holds it: its submissions, and those its pending sends are
      // admitted as. Leaving is an action of its own: it asks for a Stop only
      // of this page's work that one does not hold (a retry made after the
      // press, say, unless it is admitted as a submission the press holds:
      // `stoppableFor`), beside it, so neither waits for the other's sends
      // and each goes out at most once. With none, the leave changes nothing.
      // This relies on Flue's abort, which ends the whole conversation's
      // work: a backend that stops one submission at a time needs this
      // revisited, as a pending Stop of another page's submission would
      // leave this page's own reply running.
      const pressed = stop?.state === "requested" ? stop : undefined;
      const step = requestStop(
        ended.state,
        leaveTargetsOf(state),
        "leave",
        sendsBeingAdmitted(state).filter(
          (messageId) => pressed?.awaiting?.includes(messageId) !== true,
        ),
      );
      return {
        state:
          pressed !== undefined && step.state.stop !== pressed
            ? { ...step.state, overtakenStop: pressed }
            : step.state,
        commands: [...ended.commands, ...step.commands],
      };
    }
    case "noticeDismissed":
      return state.notice === undefined
        ? { state, commands: [] }
        : { state: { ...state, notice: undefined }, commands: [] };
    case "callStatusChanged": {
      const call = state.calls.get(event.toolCallId);
      if (call === undefined || finished.has(call.status)) {
        return { state, commands: [] };
      }
      const calls = new Map(state.calls);
      calls.set(event.toolCallId, { ...call, status: event.status });
      return { state: { ...state, calls }, commands: [] };
    }
  }
};

/**
 * What this page does next: the state after `event` and the commands it
 * emits. Pure: every send and every browser call starts from a command here.
 */
export const reduceSession = <Context>(
  state: SessionState<Context>,
  event: SessionEvent<Context>,
  tools: BrowserToolPolicy,
): SessionStep<Context> => releaseAwaitedStop(reduceEvent(state, event, tools));
