import type {
  ConversationRecord,
  ConversationRecordPart,
  ObservedConversation,
} from "./conversation-record";
import type { CallStatus } from "./conversation-view";
import type { SendRefusalReason } from "./send-refusal";

/** Which tools this page's browser runs on its own when the server issues a call. */
export type ConversationTools = {
  readonly runsInBrowser: (toolName: string) => boolean;
};

/**
 * A message this page has sent that the record does not show yet: `sending`
 * until the server answers, `confirming` while it is sent once more after an
 * answer was lost, `admitted` once the server admitted it, and `unconfirmed`
 * when the repeat's answer was lost too, until the person retries it.
 */
export type ConversationSend<Context = unknown> = {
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
};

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
export type ConversationNotice = {
  readonly source: string;
  readonly message: string;
};

export type ConversationState<Context = unknown> = {
  readonly observation: ObservedConversation;
  /** This page's messages the record does not show yet, in order. */
  readonly sends: readonly ConversationSend<Context>[];
  /** Submissions admitted from this page, whose browser calls this page runs. */
  readonly submissionsStartedHere: ReadonlySet<string>;
  /** Browser calls this page has started, by `toolCallId`. */
  readonly calls: ReadonlyMap<string, StartedCall>;
  readonly notice: ConversationNotice | undefined;
};

export type ConversationEvent<Context = unknown> =
  | { readonly type: "observed"; readonly observation: ObservedConversation }
  | {
      readonly type: "sendRequested";
      readonly messageId: string;
      readonly text: string;
      readonly context?: Context;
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
  | { readonly type: "noticeDismissed" };

/** A call the server issued to this page, as the record shows it. */
export type IssuedBrowserCall = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly submissionId: string;
  readonly input: unknown;
};

export type ConversationCommand<Context = unknown> =
  | { readonly type: "submit"; readonly send: ConversationSend<Context> }
  | { readonly type: "startCall"; readonly call: IssuedBrowserCall }
  | { readonly type: "abortCall"; readonly toolCallId: string }
  /** Puts a refused send's text back where the person writes. */
  | { readonly type: "restoreDraft"; readonly text: string }
  | { readonly type: "report"; readonly error: unknown };

export type ConversationStep<Context = unknown> = {
  readonly state: ConversationState<Context>;
  readonly commands: readonly ConversationCommand<Context>[];
};

export const initialConversationState: ConversationState<never> = {
  observation: { phase: "loading", record: undefined, error: undefined },
  sends: [],
  submissionsStartedHere: new Set(),
  calls: new Map(),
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
} as const satisfies Record<string, ConversationNotice>;

const finished: ReadonlySet<StartedCallStatus> = new Set([
  "done",
  "failed",
  "ended",
]);

type ToolPart = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly state: string;
  readonly input?: unknown;
};

/** A tool part's call, in either of the AI SDK's tool part shapes. */
const toolPartOf = (part: ConversationRecordPart): ToolPart | undefined => {
  if (part.type === "dynamic-tool") return part;
  if (part.type.startsWith("tool-") && "toolCallId" in part) {
    return { ...part, toolName: part.type.slice("tool-".length) };
  }
  return undefined;
};

/** Every tool call the record holds, in the order it holds them, with its submission. */
const recordedCallsOf = (record: ConversationRecord | undefined) =>
  (record?.messages ?? []).flatMap((message) =>
    message.parts.flatMap((part) => {
      const call = toolPartOf(part);
      return call === undefined
        ? []
        : [{ ...call, submissionId: message.submissionId }];
    }),
  );

/**
 * Starts each call the record shows waiting on a browser, of a submission
 * this page started, once, in the record's order; ends each started call not
 * yet finished whose part has left the record or whose submission has
 * settled, and each whose part has an output, whether it waits or runs: the
 * output gives its ending (`done` or `failed`), and the call is aborted, so a
 * call the server gave up on stops. When the output is this page's own
 * answer, the abort comes after the result was posted and changes nothing.
 */
const reconcileCalls = <Context>(
  state: ConversationState<Context>,
  tools: ConversationTools,
): ConversationStep<Context> => {
  const record = state.observation.record;
  const recorded = recordedCallsOf(record);
  const settled = new Set(
    (record?.settlements ?? []).map(({ submissionId }) => submissionId),
  );
  const commands: ConversationCommand<Context>[] = [];
  const calls = new Map(state.calls);

  const byId = new Map(recorded.map((call) => [call.toolCallId, call]));
  for (const call of state.calls.values()) {
    if (finished.has(call.status)) continue;
    const part = byId.get(call.toolCallId);
    const ending: StartedCallStatus | undefined =
      part === undefined || settled.has(call.submissionId)
        ? "ended"
        : part.state === "output-available"
          ? "done"
          : part.state === "output-error"
            ? "failed"
            : undefined;
    if (ending !== undefined) {
      calls.set(call.toolCallId, { ...call, status: ending });
      commands.push({ type: "abortCall", toolCallId: call.toolCallId });
    }
  }

  for (const part of recorded) {
    const { submissionId } = part;
    if (
      part.state !== "input-available" ||
      submissionId === undefined ||
      calls.has(part.toolCallId) ||
      settled.has(submissionId) ||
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

  return commands.length === 0
    ? { state, commands }
    : { state: { ...state, calls }, commands };
};

/** Drops each send the record shows, matched by the page's id or by its submission, never by text. */
const dropRecordedSends = <Context>(
  state: ConversationState<Context>,
): ConversationState<Context> => {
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
  return sends.length === state.sends.length ? state : { ...state, sends };
};

/**
 * Whether a new send must wait: a submission the record shows has not
 * settled, whichever page started it, or a send of this page is still on its
 * way. An unconfirmed send does not hold others back; if the server did admit
 * it, the record shows its submission running.
 */
const replyRunning = (state: ConversationState<unknown>) => {
  const messages = state.observation.record?.messages ?? [];
  const settled = new Set(
    (state.observation.record?.settlements ?? []).map(
      ({ submissionId }) => submissionId,
    ),
  );
  return (
    messages.some(
      ({ submissionId }) =>
        submissionId !== undefined && !settled.has(submissionId),
    ) || state.sends.some((send) => send.state !== "unconfirmed")
  );
};

/** Replaces the send `messageId` names; the state unchanged when there is none. */
const withSend = <Context>(
  state: ConversationState<Context>,
  messageId: string,
  change: (send: ConversationSend<Context>) => ConversationSend<Context>,
): ConversationState<Context> => ({
  ...state,
  sends: state.sends.map((send) =>
    send.messageId === messageId ? change(send) : send,
  ),
});

/**
 * What this page does next: the state after `event` and the commands it
 * emits. Pure: every send and every browser call starts from a command here.
 */
export const reduceConversation = <Context>(
  state: ConversationState<Context>,
  event: ConversationEvent<Context>,
  tools: ConversationTools,
): ConversationStep<Context> => {
  switch (event.type) {
    case "observed":
      return reconcileCalls(
        dropRecordedSends({ ...state, observation: event.observation }),
        tools,
      );
    case "sendRequested": {
      if (replyRunning(state)) {
        return {
          state: { ...state, notice: sendNotices.replyRunning },
          commands: [{ type: "restoreDraft", text: event.text }],
        };
      }
      const send: ConversationSend<Context> = {
        messageId: event.messageId,
        text: event.text,
        context: event.context,
        state: "sending",
      };
      return {
        state: { ...state, sends: [...state.sends, send] },
        commands: [{ type: "submit", send }],
      };
    }
    case "sendAdmitted": {
      const submissionsStartedHere = new Set(state.submissionsStartedHere);
      submissionsStartedHere.add(event.submissionId);
      const admitted = withSend(state, event.messageId, (send) => ({
        ...send,
        state: "admitted",
        submissionId: event.submissionId,
      }));
      // The record can show the submission, and its calls, before the admission arrives.
      return reconcileCalls(
        dropRecordedSends({ ...admitted, submissionsStartedHere }),
        tools,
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
        return {
          state: {
            ...state,
            sends: state.sends.filter((entry) => entry !== send),
            notice: sendNotices.notAdmitted,
          },
          commands: [
            { type: "restoreDraft", text: send.text },
            { type: "report", error: event.error },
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
      // reported as not sent.
      return {
        state: {
          ...withSend(state, send.messageId, (entry) => ({
            ...entry,
            state: "unconfirmed",
          })),
          notice:
            event.reason === "not-admitted"
              ? sendNotices.mayNotBeSent
              : state.notice,
        },
        commands: [{ type: "report", error: event.error }],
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
        state: withSend(state, send.messageId, () => sending),
        commands: [{ type: "submit", send: sending }],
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
