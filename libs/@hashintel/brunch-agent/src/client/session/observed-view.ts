import { getToolName, isToolUIPart } from "ai";

import {
  brunchSignals,
  brunchTools,
  petrinautUserMessageText,
} from "@hashintel/brunch-agent";

import type {
  ViewMessage,
  ViewMessagePart,
  ViewMessageStatus,
  ViewUserPart,
  ThreadView,
} from "../thread/view";
import type {
  ObservationSnapshot,
  RecordedMessage,
  RecordedPart,
  RecordedSettlement,
} from "./server-record";

type Outcome = RecordedSettlement["outcome"];

/** Each submission's outcome, as its settlement records it. */
const outcomesOf = (
  settlements: readonly RecordedSettlement[],
): ReadonlyMap<string, Outcome> =>
  new Map(
    settlements.map(({ submissionId, outcome }) => [submissionId, outcome]),
  );

const endingOf = (outcome: Outcome | undefined): ViewMessageStatus => {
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
 * Whether a part says anything once its step ends. Step markers and text or
 * reasoning with nothing but whitespace do not; every other part, data
 * included, does.
 */
const isReplyContent = (part: RecordedPart) =>
  part.type !== "step-start" &&
  !(
    (part.type === "text" || part.type === "reasoning") &&
    part.text.trim().length === 0
  );

const hasReplyText = (parts: readonly RecordedPart[]) =>
  parts.some((part) => part.type === "text" && part.text.trim().length > 0);

/** A recorded `ledger_commit` with `endTurn`, the one call the server ends a turn on. */
const isClosingCommit = (part: RecordedPart) => {
  if (!isToolUIPart(part) || getToolName(part) !== brunchTools.ledgerCommit) {
    return false;
  }
  if (part.state !== "output-available") return false;
  const input = part.input as { readonly endTurn?: unknown } | undefined;
  const output = part.output as { readonly status?: unknown } | undefined;
  return input?.endTurn === true && output?.status === "recorded";
};

/** A call that can end a batch: the commit, and answers offered beside it. */
const mayEndBatch = (part: RecordedPart) =>
  isToolUIPart(part) &&
  (getToolName(part) === brunchTools.ledgerCommit ||
    getToolName(part) === brunchTools.offerAnswers);

/**
 * Whether a completed turn's last assistant message ended without a reply:
 * its last content is a call that ended, and the turn did not close on it.
 * The record keeps one assistant message per turn and no step markers. Flue
 * ends a batch only when every call in it terminates, and the server's calls
 * terminate only as a recorded `ledger_commit` with `endTurn`, and
 * `offer_answers` beside it, once the turn has replied by text anywhere in its
 * message (`closesWithCommit` in the agent's Ledger tools). So the turn
 * closed only when its message ends in such calls, one a closing commit, with
 * reply text; any part after them, even blank, is a step the model took after
 * the batch, and a final call of any other kind was followed by one that
 * wrote nothing. A nonterminating call just before the closing calls may have
 * shared their batch, followed by an empty step, or not: the record cannot
 * tell, and it reads as closed.
 */
const endedWithoutReply = (
  parts: readonly RecordedPart[],
  submissionHasReplyText: boolean,
) => {
  const lastIndex = parts.findLastIndex(isReplyContent);
  const last = parts[lastIndex];
  if (
    last === undefined ||
    !isToolUIPart(last) ||
    (last.state !== "output-available" && last.state !== "output-error")
  ) {
    return false;
  }
  if (parts.slice(lastIndex + 1).some((part) => part.type !== "step-start")) {
    return true;
  }
  const closingCalls = parts.slice(
    parts.findLastIndex((part) => !mayEndBatch(part)) + 1,
  );
  return !(submissionHasReplyText && closingCalls.some(isClosingCommit));
};

/**
 * The record's parts carry each tool's input and output as the server holds
 * them; Brunch's message type names them per tool without checking, as its
 * reopened history does.
 */
const partsOf = (message: RecordedMessage) =>
  message.parts as readonly ViewMessagePart[];

const isUserPart = (part: ViewMessagePart): part is ViewUserPart =>
  part.type === "text" || part.type === "file" || part.type.startsWith("data-");

/**
 * A user turn's parts: its text, files and data. The record's user turns
 * carry text and a comment signal may carry data; any other part has no place
 * in a user message and is left out.
 */
const userPartsOf = (message: RecordedMessage) =>
  partsOf(message).filter(isUserPart);

/** A recorded user turn shows the human's text, never its host framing. */
const humanPartsOf = (message: RecordedMessage) =>
  userPartsOf(message).map((part) =>
    part.type === "text"
      ? { ...part, text: petrinautUserMessageText(part.text) }
      : part,
  );

/** Each record message's view message, kept while the record keeps its object and its ending holds. */
const viewMessages = new WeakMap<RecordedMessage, ViewMessage>();

/** What distinguishes a status beyond its type: an ending's reason, or that a reply is missing. */
const statusDetailOf = (status: ViewMessageStatus) => {
  switch (status.type) {
    case "running":
      return undefined;
    case "complete":
      return status.noReply;
    case "incomplete":
      return status.reason;
  }
};

const sameStatus = (left: ViewMessageStatus, right: ViewMessageStatus) =>
  left.type === right.type && statusDetailOf(left) === statusDetailOf(right);

/** A user turn's view message, kept while the record keeps the message's object. */
const userMessageOf = (
  message: RecordedMessage,
  build: () => ViewMessage,
): ViewMessage => {
  const cached = viewMessages.get(message);
  if (cached !== undefined) return cached;
  const built = build();
  viewMessages.set(message, built);
  return built;
};

/** An assistant message's view message, kept while the record keeps its object and its ending holds. */
const assistantMessageOf = (
  message: RecordedMessage,
  status: ViewMessageStatus,
): ViewMessage => {
  const cached = viewMessages.get(message);
  if (cached?.role === "assistant" && sameStatus(cached.status, status)) {
    return cached;
  }
  const built: ViewMessage = {
    id: message.id,
    role: "assistant",
    parts: partsOf(message),
    status,
  };
  viewMessages.set(message, built);
  return built;
};

/** Each failed submission's ending, kept while its person's message keeps its object. */
const failedEndings = new WeakMap<RecordedMessage, ViewMessage>();

const failedStatus: ViewMessageStatus = { type: "incomplete", reason: "error" };

/**
 * The failed ending of a submission the record shows no assistant message
 * for, placed after its person's message: no model message, only its ending.
 */
const failedEndingOf = (
  personMessage: RecordedMessage,
  submissionId: string,
): ViewMessage => {
  const cached = failedEndings.get(personMessage);
  if (cached !== undefined) return cached;
  const built: ViewMessage = {
    id: `${submissionId}:ending`,
    role: "assistant",
    parts: [],
    status: failedStatus,
  };
  failedEndings.set(personMessage, built);
  return built;
};

const isCommentSignal = (message: RecordedMessage) =>
  message.role === "system" &&
  message.signal?.tagName === brunchSignals.ledgerComments;

const isShown = (message: RecordedMessage) =>
  message.display === "visible" &&
  (message.purpose === "user" || message.purpose === "assistant") &&
  (message.role === "user" || message.role === "assistant");

/**
 * The conversation view an observed record shows, read-only: each visible
 * user and assistant message, and a comment signal as the user's turn. The
 * last assistant message of each submission carries its ending, running while
 * the record shows no settlement for it; earlier ones are complete. A
 * completed turn that ended without a reply says so on that message while no
 * person's turn follows it, in the record or, with `followedByLocalTurn`, as
 * this page's send. A failed submission the record shows no assistant message
 * for ends in a failed ending after its person's message. An empty assistant
 * message is shown while it runs and once it was stopped or failed, so its
 * ending shows; a completed one is left out. A message keeps its view message
 * from one selection to the next while the record keeps the message's object
 * and its ending holds.
 */
export const viewFromObservation = (
  observed: ObservationSnapshot,
  {
    followedByLocalTurn = false,
  }: { readonly followedByLocalTurn?: boolean } = {},
): ThreadView => {
  const record = observed.record;
  const recordMessages = record?.messages ?? [];
  const outcomes = outcomesOf(record?.settlements ?? []);
  const lastAssistantIndexBySubmission = new Map<string, number>();
  const lastPersonIndexBySubmission = new Map<string, number>();
  const submissionsWithReplyText = new Set<string>();
  let lastPersonIndex = -1;
  recordMessages.forEach((message, index) => {
    const isPerson =
      isCommentSignal(message) || (isShown(message) && message.role === "user");
    if (isPerson) lastPersonIndex = index;
    if (message.submissionId === undefined) return;
    if (message.role === "assistant") {
      lastAssistantIndexBySubmission.set(message.submissionId, index);
      if (isShown(message) && hasReplyText(message.parts)) {
        submissionsWithReplyText.add(message.submissionId);
      }
    } else if (isPerson) {
      lastPersonIndexBySubmission.set(message.submissionId, index);
    }
  });

  const messages: ViewMessage[] = [];
  recordMessages.forEach((message, index) => {
    const { submissionId } = message;
    // After the person's message of a failed submission with no assistant
    // message of its own.
    const failedEnding =
      submissionId !== undefined &&
      lastPersonIndexBySubmission.get(submissionId) === index &&
      !lastAssistantIndexBySubmission.has(submissionId) &&
      outcomes.get(submissionId) === "failed"
        ? failedEndingOf(message, submissionId)
        : undefined;
    if (isCommentSignal(message)) {
      messages.push(
        userMessageOf(message, () => ({
          id: message.id,
          role: "user",
          parts: userPartsOf(message),
          metadata: { ledgerComments: true },
        })),
      );
      if (failedEnding !== undefined) messages.push(failedEnding);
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
      if (failedEnding !== undefined) messages.push(failedEnding);
      return;
    }
    const isEnding =
      submissionId !== undefined &&
      lastAssistantIndexBySubmission.get(submissionId) === index;
    const ending: ViewMessageStatus =
      submissionId !== undefined && isEnding
        ? endingOf(outcomes.get(submissionId))
        : { type: "complete" };
    const status: ViewMessageStatus =
      isEnding &&
      ending.type === "complete" &&
      index > lastPersonIndex &&
      !followedByLocalTurn &&
      endedWithoutReply(
        message.parts,
        submissionsWithReplyText.has(submissionId),
      )
        ? { type: "complete", noReply: true }
        : ending;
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
    outOfDate:
      observed.phase === "connecting"
        ? record === undefined
          ? "connecting"
          : "reconnecting"
        : // A failed observation keeps the record it had, which may be stale.
          observed.phase === "error" && record !== undefined
          ? "failed"
          : false,
    notice: undefined,
  };
};
