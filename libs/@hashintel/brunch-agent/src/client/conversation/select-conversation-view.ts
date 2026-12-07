import {
  brunchSignals,
  petrinautUserMessageText,
} from "@hashintel/brunch-agent";

import type {
  ObservedConversation,
  ConversationRecordMessage,
  ConversationRecordSettlement,
} from "./conversation-record";
import type {
  ConversationMessage,
  ConversationMessagePart,
  ConversationMessageStatus,
  ConversationView,
} from "./conversation-view";

type Outcome = ConversationRecordSettlement["outcome"];

/**
 * Each submission's outcome. An aborted submission also stops the response
 * of the submission it carried on.
 */
const outcomesOf = (
  settlements: readonly ConversationRecordSettlement[],
): ReadonlyMap<string, Outcome> => {
  const outcomes = new Map<string, Outcome>();
  for (const { submissionId, outcome } of settlements) {
    outcomes.set(submissionId, outcome);
  }
  for (const { answeredBySubmissionId, outcome } of settlements) {
    if (outcome === "aborted" && answeredBySubmissionId !== undefined) {
      outcomes.set(answeredBySubmissionId, outcome);
    }
  }
  return outcomes;
};

const endingOf = (outcome: Outcome | undefined): ConversationMessageStatus => {
  switch (outcome) {
    case undefined:
      return { type: "running" };
    case "completed":
      return { type: "complete" };
    case "aborted":
      return { type: "incomplete", reason: "cancelled" };
    case "failed":
      return { type: "incomplete", reason: "error" };
  }
};

/**
 * The record's parts carry each tool's input and output as the server holds
 * them; Brunch's message type names them per tool without checking, as its
 * reopened history does.
 */
const partsOf = (message: ConversationRecordMessage) =>
  message.parts as readonly ConversationMessagePart[];

/** A recorded user turn shows the human's text, never its host framing. */
const humanPartsOf = (message: ConversationRecordMessage) =>
  partsOf(message).map((part) =>
    part.type === "text"
      ? { ...part, text: petrinautUserMessageText(part.text) }
      : part,
  );

const isCommentSignal = (message: ConversationRecordMessage) =>
  message.role === "system" &&
  message.signal?.tagName === brunchSignals.ledgerComments;

const isShown = (message: ConversationRecordMessage) =>
  message.display === "visible" &&
  (message.purpose === "user" || message.purpose === "assistant") &&
  (message.role === "user" || message.role === "assistant");

/**
 * The conversation view an observed record shows, read-only: each visible
 * user and assistant message, and a comment signal as the user's turn. The
 * last assistant message of each submission carries its ending, running while
 * the record shows no settlement for it; earlier ones are complete. An empty
 * assistant message is shown only while it runs or once it was stopped.
 */
export const selectConversationView = (
  observed: ObservedConversation,
): ConversationView => {
  const record = observed.record;
  const recordMessages = record?.messages ?? [];
  const outcomes = outcomesOf(record?.settlements ?? []);
  const lastAssistantIndexBySubmission = new Map<string, number>();
  recordMessages.forEach((message, index) => {
    if (message.role === "assistant" && message.submissionId !== undefined) {
      lastAssistantIndexBySubmission.set(message.submissionId, index);
    }
  });

  const messages: ConversationMessage[] = [];
  recordMessages.forEach((message, index) => {
    if (isCommentSignal(message)) {
      messages.push({
        id: message.id,
        role: "user",
        parts: partsOf(message),
        metadata: { ledgerComments: true },
      });
      return;
    }
    if (!isShown(message)) return;
    if (message.role === "user") {
      messages.push({
        id: message.id,
        role: "user",
        parts: humanPartsOf(message),
      });
      return;
    }
    const { submissionId } = message;
    const status: ConversationMessageStatus =
      submissionId !== undefined &&
      lastAssistantIndexBySubmission.get(submissionId) === index
        ? endingOf(outcomes.get(submissionId))
        : { type: "complete" };
    const showsEmpty =
      status.type === "running" ||
      (status.type === "incomplete" && status.reason === "cancelled");
    if (message.parts.length === 0 && !showsEmpty) {
      return;
    }
    messages.push({
      id: message.id,
      role: "assistant",
      parts: partsOf(message),
      status,
    });
  });

  const isRunning = recordMessages.some(
    (message) =>
      message.submissionId !== undefined && !outcomes.has(message.submissionId),
  );
  return {
    messages,
    isRunning,
    stopPending: false,
    mayStop: false,
    calls: {},
    outOfDate: observed.phase === "connecting",
    notice: undefined,
  };
};
