import type { UIMessage } from "ai";

/** One part of a recorded message, in the AI SDK's part shapes. */
export type ConversationRecordPart = UIMessage["parts"][number];

/**
 * One message the server's conversation holds, whatever its role, purpose or
 * display: what to show is the view's choice, not the record's.
 */
export type ConversationRecordMessage = {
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
  readonly parts: readonly ConversationRecordPart[];
};

/** How a submission ended. */
export type ConversationRecordSettlement = {
  readonly submissionId: string;
  readonly outcome: "completed" | "failed" | "aborted";
  /** A submission whose response this one carried on: when this one is aborted, that response reads as stopped too. */
  readonly answeredBySubmissionId?: string;
};

/** The server's whole conversation as this page last observed it. */
export type ConversationRecord = {
  readonly conversationId: string;
  readonly messages: readonly ConversationRecordMessage[];
  readonly settlements: readonly ConversationRecordSettlement[];
};

/**
 * Where the observation stands: `connecting` while it reconnects and shows the
 * last record it had, `absent` while the server has no such conversation.
 */
export type ConversationObservationPhase =
  | "loading"
  | "connecting"
  | "live"
  | "absent"
  | "error"
  | "closed";

/** What an observation of the server's conversation shows at one moment. */
export type ObservedConversation = {
  readonly phase: ConversationObservationPhase;
  readonly record: ConversationRecord | undefined;
  readonly error: Error | undefined;
};
