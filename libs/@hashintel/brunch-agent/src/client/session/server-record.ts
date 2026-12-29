import type { UIMessage } from "ai";

/** One part of a recorded message, in the AI SDK's part shapes. */
export type RecordedPart = UIMessage["parts"][number];

/**
 * One message the server's conversation holds, whatever its role, purpose or
 * display: what to show is the view's choice, not the record's.
 */
export type RecordedMessage = {
  readonly id: string;
  readonly role: "user" | "assistant" | "system";
  readonly purpose: "user" | "assistant" | "dispatch" | "advisory";
  readonly display: "visible" | "hidden" | "diagnostic";
  readonly submissionId?: string;
  readonly turnId?: string;
  /** Present on a signal's message; `tagName` names the signal. */
  readonly signal?: { readonly tagName?: string };
  /** The agent's metadata as the server holds it. */
  readonly metadata?: Readonly<Record<string, unknown>>;
  /** Live tool input the server has not recorded yet is laid in as an `input-streaming` tool part. */
  readonly parts: readonly RecordedPart[];
};

/** How a submission ended. */
export type RecordedSettlement = {
  readonly submissionId: string;
  readonly outcome: "completed" | "failed" | "aborted";
  /** The submission whose response answered this one, when another's reply carried it. */
  readonly answeredBySubmissionId?: string;
};

/** The server's whole conversation as this page last observed it. */
export type ServerRecord = {
  readonly conversationId: string;
  readonly messages: readonly RecordedMessage[];
  readonly settlements: readonly RecordedSettlement[];
};

/**
 * Where the observation stands: `connecting` while it reconnects and shows the
 * last record it had, `absent` while the server has no such conversation.
 */
export type ObservationPhase =
  | "loading"
  | "connecting"
  | "live"
  | "absent"
  | "error"
  | "closed";

/** One part of a committed message as the server recorded it, before view projection. */
export type CommittedPart =
  | {
      readonly type: "text";
      readonly text: string;
      readonly state?: "streaming" | "done";
    }
  | {
      readonly type: "reasoning";
      readonly text: string;
      readonly state?: "streaming" | "done";
    }
  | {
      readonly type: `data-${string}`;
      readonly data: unknown;
    }
  | {
      readonly type: "file";
      readonly mediaType: string;
      readonly url?: string;
      readonly filename?: string;
    }
  | {
      readonly type: "dynamic-tool";
      readonly toolName: string;
      readonly toolCallId: string;
      readonly state: string;
      readonly input?: unknown;
      readonly output?: unknown;
      readonly errorText?: string;
    };

/** One message as the server recorded it, before live input or view projection. */
export type CommittedMessage = Omit<RecordedMessage, "parts"> & {
  readonly parts: readonly CommittedPart[];
};

/**
 * The conversation as the server's own observation holds it, before any live
 * tool input is laid in or any part is renamed for the view. `messages` is
 * `undefined` until the server has a conversation (`loading` while the first
 * read is in flight, `absent` when the server knows it lacks one).
 */
export type CommittedObservation = {
  readonly phase: ObservationPhase;
  readonly messages: readonly CommittedMessage[] | undefined;
  readonly settlements?: readonly RecordedSettlement[];
  readonly error: Error | undefined;
};

/** A subscription to one observation's committed conversation. */
export type CommittedConversation = {
  /** Returns the same object until the committed observation changes. */
  readonly getSnapshot: () => CommittedObservation;
  /** Called on each change to the committed observation, and once more when it closes. */
  readonly subscribe: (listener: () => void) => () => void;
};

/** What an observation of the server's conversation shows at one moment. */
export type ObservationSnapshot = {
  readonly phase: ObservationPhase;
  readonly record: ServerRecord | undefined;
  readonly error: Error | undefined;
};

type ToolPart = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly state: string;
  readonly input?: unknown;
};

/** A tool part's call, in either of the AI SDK's tool part shapes. */
const toolPartOf = (part: RecordedPart): ToolPart | undefined => {
  if (part.type === "dynamic-tool") return part;
  if (part.type.startsWith("tool-") && "toolCallId" in part) {
    return { ...part, toolName: part.type.slice("tool-".length) };
  }
  return undefined;
};

/** Every tool call the record holds, in the order it holds them, with its submission. */
export const recordedCallsOf = (record: ServerRecord | undefined) =>
  (record?.messages ?? []).flatMap((message) =>
    message.parts.flatMap((part) => {
      const call = toolPartOf(part);
      return call === undefined
        ? []
        : [{ ...call, submissionId: message.submissionId }];
    }),
  );
