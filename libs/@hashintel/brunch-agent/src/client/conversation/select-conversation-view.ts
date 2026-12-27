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
  ConversationUserMessagePart,
  ConversationView,
} from "./conversation-view";

type Outcome = ConversationRecordSettlement["outcome"];

/** Each submission's outcome, as its settlement records it. */
const outcomesOf = (
  settlements: readonly ConversationRecordSettlement[],
): ReadonlyMap<string, Outcome> =>
  new Map(
    settlements.map(({ submissionId, outcome }) => [submissionId, outcome]),
  );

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

const isUserPart = (
  part: ConversationMessagePart,
): part is ConversationUserMessagePart =>
  part.type === "text" || part.type === "file" || part.type.startsWith("data-");

/**
 * A user turn's parts: its text, files and data. The record's user turns
 * carry text and a comment signal may carry data; any other part has no place
 * in a user message and is left out.
 */
const userPartsOf = (message: ConversationRecordMessage) =>
  partsOf(message).filter(isUserPart);

/** A recorded user turn shows the human's text, never its host framing. */
const humanPartsOf = (message: ConversationRecordMessage) =>
  userPartsOf(message).map((part) =>
    part.type === "text"
      ? { ...part, text: petrinautUserMessageText(part.text) }
      : part,
  );

/** Each record message's view message, kept while the record keeps its object and its ending holds. */
const viewMessages = new WeakMap<
  ConversationRecordMessage,
  ConversationMessage
>();

/** What distinguishes a status beyond its type: an ending's reason, or that a reply is missing. */
const statusDetailOf = (status: ConversationMessageStatus) => {
  switch (status.type) {
    case "running":
      return undefined;
    case "complete":
      return status.noReply;
    case "incomplete":
      return status.reason;
  }
};

const sameStatus = (
  left: ConversationMessageStatus,
  right: ConversationMessageStatus,
) => left.type === right.type && statusDetailOf(left) === statusDetailOf(right);

/** A user turn's view message, kept while the record keeps the message's object. */
const userMessageOf = (
  message: ConversationRecordMessage,
  build: () => ConversationMessage,
): ConversationMessage => {
  const cached = viewMessages.get(message);
  if (cached !== undefined) return cached;
  const built = build();
  viewMessages.set(message, built);
  return built;
};

/** An assistant message's view message, kept while the record keeps its object and its ending holds. */
const assistantMessageOf = (
  message: ConversationRecordMessage,
  status: ConversationMessageStatus,
): ConversationMessage => {
  const cached = viewMessages.get(message);
  if (cached?.role === "assistant" && sameStatus(cached.status, status)) {
    return cached;
  }
  const built: ConversationMessage = {
    id: message.id,
    role: "assistant",
    parts: partsOf(message),
    status,
  };
  viewMessages.set(message, built);
  return built;
};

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
 * assistant message is shown while it runs and once it was stopped or failed,
 * so its ending shows; a completed one is left out. A message keeps its view
 * message from one selection to the next while the record keeps the
 * message's object and its ending holds.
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
      messages.push(
        userMessageOf(message, () => ({
          id: message.id,
          role: "user",
          parts: userPartsOf(message),
          metadata: { ledgerComments: true },
        })),
      );
      return;
    }
    if (!isShown(message)) return;
    if (message.role === "user") {
      messages.push(
        userMessageOf(message, () => ({
          id: message.id,
          role: "user",
          parts: humanPartsOf(message),
        })),
      );
      return;
    }
    const { submissionId } = message;
    const status: ConversationMessageStatus =
      submissionId !== undefined &&
      lastAssistantIndexBySubmission.get(submissionId) === index
        ? endingOf(outcomes.get(submissionId))
        : { type: "complete" };
    if (message.parts.length === 0 && status.type === "complete") {
      return;
    }
    messages.push(assistantMessageOf(message, status));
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
