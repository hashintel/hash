import type {
  ConversationRecord,
  ConversationRecordPart,
  ObservedConversation,
} from "./conversation-record";
import type { CallStatus } from "./conversation-view";
import type { PetrinautSubmissionContext } from "@hashintel/brunch-agent";

/** Which tools this page's browser runs on its own when the server issues a call. */
export type ConversationTools = {
  readonly runsInBrowser: (toolName: string) => boolean;
};

/** A message this page has sent that the record does not show yet. */
export type ConversationSend = {
  /** The page's id, kept as the message's display id until the record shows it. */
  readonly messageId: string;
  readonly text: string;
  /** The host context framed into the message, read once at the send. */
  readonly context: PetrinautSubmissionContext;
  readonly state: "sending" | "admitted";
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

export type ConversationState = {
  readonly observation: ObservedConversation;
  /** This page's messages the record does not show yet, in order. */
  readonly sends: readonly ConversationSend[];
  /** Submissions admitted from this page, whose browser calls this page runs. */
  readonly submissionsStartedHere: ReadonlySet<string>;
  /** Browser calls this page has started, by `toolCallId`. */
  readonly calls: ReadonlyMap<string, StartedCall>;
};

export type ConversationEvent =
  | { readonly type: "observed"; readonly observation: ObservedConversation }
  | {
      readonly type: "sendRequested";
      readonly messageId: string;
      readonly text: string;
      readonly context?: PetrinautSubmissionContext;
    }
  | {
      readonly type: "sendAdmitted";
      readonly messageId: string;
      readonly submissionId: string;
    }
  | {
      readonly type: "callStatusChanged";
      readonly toolCallId: string;
      readonly status: StartedCallStatus;
    };

/** A call the server issued to this page, as the record shows it. */
export type IssuedBrowserCall = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly submissionId: string;
  readonly input: unknown;
};

export type ConversationCommand =
  | { readonly type: "submit"; readonly send: ConversationSend }
  | { readonly type: "startCall"; readonly call: IssuedBrowserCall }
  | { readonly type: "abortCall"; readonly toolCallId: string };

export type ConversationStep = {
  readonly state: ConversationState;
  readonly commands: readonly ConversationCommand[];
};

export const initialConversationState: ConversationState = {
  observation: { phase: "loading", record: undefined, error: undefined },
  sends: [],
  submissionsStartedHere: new Set(),
  calls: new Map(),
};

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
 * yet finished whose part has left the record, has an output, or whose
 * submission has settled.
 */
const reconcileCalls = (
  state: ConversationState,
  tools: ConversationTools,
): ConversationStep => {
  const record = state.observation.record;
  const recorded = recordedCallsOf(record);
  const settled = new Set(
    (record?.settlements ?? []).map(({ submissionId }) => submissionId),
  );
  const commands: ConversationCommand[] = [];
  const calls = new Map(state.calls);

  const byId = new Map(recorded.map((call) => [call.toolCallId, call]));
  for (const call of state.calls.values()) {
    if (finished.has(call.status)) continue;
    const part = byId.get(call.toolCallId);
    if (
      part === undefined ||
      part.state === "output-available" ||
      part.state === "output-error" ||
      settled.has(call.submissionId)
    ) {
      calls.set(call.toolCallId, { ...call, status: "ended" });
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
const dropRecordedSends = (state: ConversationState): ConversationState => {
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
 * What this page does next: the state after `event` and the commands it
 * emits. Pure: every send and every browser call starts from a command here.
 */
export const reduceConversation = (
  state: ConversationState,
  event: ConversationEvent,
  tools: ConversationTools,
): ConversationStep => {
  switch (event.type) {
    case "observed":
      return reconcileCalls(
        dropRecordedSends({ ...state, observation: event.observation }),
        tools,
      );
    case "sendRequested": {
      const send: ConversationSend = {
        messageId: event.messageId,
        text: event.text,
        context: event.context ?? {},
        state: "sending",
      };
      return {
        state: { ...state, sends: [...state.sends, send] },
        commands: [{ type: "submit", send }],
      };
    }
    case "sendAdmitted": {
      const sends = state.sends.map((send) =>
        send.messageId === event.messageId
          ? {
              ...send,
              state: "admitted" as const,
              submissionId: event.submissionId,
            }
          : send,
      );
      const submissionsStartedHere = new Set(state.submissionsStartedHere);
      submissionsStartedHere.add(event.submissionId);
      // The record can show the submission, and its calls, before the admission arrives.
      return reconcileCalls(
        dropRecordedSends({ ...state, sends, submissionsStartedHere }),
        tools,
      );
    }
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
