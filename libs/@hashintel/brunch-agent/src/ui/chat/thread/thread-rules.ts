import type { MessageStatus, ThreadMessage } from "@assistant-ui/react";

type Content = ThreadMessage["content"];

/** Still being written: running, or waiting on a decision. */
export const isActive = (status: MessageStatus | undefined) =>
  status?.type === "running" || status?.type === "requires-action";

export const isStopped = (status: MessageStatus | undefined) =>
  status?.type === "incomplete" && status.reason === "cancelled";

export const isFailed = (status: MessageStatus | undefined) =>
  status?.type === "incomplete" && status.reason === "error";

/**
 * The runtime's own stand-in for a reply that hasn't started, added while it
 * runs and the last message isn't an assistant's. The thread draws the
 * working row for it instead.
 */
export const isPlaceholder = (message: ThreadMessage) =>
  message.metadata.isOptimistic === true;

/** Whether the thread holds no message of the conversation's own. */
export const isEmptyThread = (messages: readonly ThreadMessage[]) =>
  messages.every(isPlaceholder);

/** The message's text parts, each a paragraph apart. */
export const textOf = (content: Content) =>
  content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n\n");

const hasAnswer = (message: ThreadMessage) =>
  message.role === "assistant" &&
  message.content.some(
    (part) => part.type === "text" && part.text.trim().length > 0,
  );

/**
 * The message has written text and none of it is still being written. A text
 * part is finished once a later part, or the next step, follows it.
 */
export const answerFinished = (content: Content) =>
  content.some((part) => part.type === "text" && part.text.trim().length > 0) &&
  !content.some(
    (part) => part.type === "text" && part.status?.type === "running",
  );

/**
 * What still runs after a finished answer, while the turn goes on: the last
 * tool call after the answer's last text that has no result yet, or general
 * work between steps. Nothing while the text streams, while a call waits on a
 * decision (its approval asks), or once the turn has ended.
 */
export const tailStatusOf = (
  content: Content,
  status: MessageStatus | undefined,
): { toolName: string } | "working" | undefined => {
  if (status?.type !== "running" || !answerFinished(content)) return undefined;
  const lastTextIndex = content.findLastIndex((part) => part.type === "text");
  const runningTool = content
    .slice(lastTextIndex + 1)
    .findLast((part) => part.type === "tool-call" && part.result === undefined);
  return runningTool?.type === "tool-call"
    ? { toolName: runningTool.toolName }
    : "working";
};

/** What the thread's answer actions read from a message list. */
export type ThreadAnswers = {
  /** The last assistant message with a written answer. */
  readonly latestAnswerId: string | undefined;
  /**
   * The text of the user message each assistant message replied to, for those
   * whose user message has text a send can use.
   */
  readonly retryPrompts: ReadonlyMap<string, string>;
};

const answersByMessages = new WeakMap<
  readonly ThreadMessage[],
  ThreadAnswers
>();

/**
 * Worked out once per message list, so every answer's actions read it for
 * the cost of one pass.
 */
export const answersOf = (messages: readonly ThreadMessage[]) => {
  const cached = answersByMessages.get(messages);
  if (cached !== undefined) return cached;
  let latestAnswerId: string | undefined;
  let prompt: string | undefined;
  const retryPrompts = new Map<string, string>();
  for (const message of messages) {
    if (message.role === "user") {
      const text = textOf(message.content);
      // A send refuses blank text, so Retry would do nothing with it.
      prompt = text.trim() === "" ? undefined : text;
    } else if (message.role === "assistant") {
      if (prompt !== undefined) retryPrompts.set(message.id, prompt);
      if (hasAnswer(message)) latestAnswerId = message.id;
    }
  }
  const answers: ThreadAnswers = { latestAnswerId, retryPrompts };
  answersByMessages.set(messages, answers);
  return answers;
};

/**
 * While the thread runs and no reply has started: no assistant message after
 * the last user message is running or waiting on a decision. A reply that
 * ended stopped or failed hides it only while a Stop is pending, as it is
 * then the reply that Stop ended; otherwise it is a previous turn's, and the
 * new turn's message isn't shown yet. A note, a spoken line and the
 * runtime's placeholder don't hide it.
 */
export const showsWorkingRow = (
  messages: readonly ThreadMessage[],
  isRunning: boolean,
  stopPending: boolean,
) => {
  if (!isRunning) return false;
  const lastUserIndex = messages.findLastIndex(
    (message) => message.role === "user",
  );
  return messages
    .slice(lastUserIndex + 1)
    .every(
      (message) =>
        message.role !== "assistant" ||
        isPlaceholder(message) ||
        message.status.type === "complete" ||
        (message.status.type === "incomplete" && !stopPending),
    );
};
