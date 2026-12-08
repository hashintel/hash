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

/** The last assistant message with a written answer. */
export const latestAnswerIdOf = (messages: readonly ThreadMessage[]) =>
  messages.findLast(hasAnswer)?.id;

/**
 * While the thread runs and no reply has started: no assistant message after
 * the last user message is running or ended otherwise than complete. A
 * running or stopped reply hides it; a note or a spoken line, both complete,
 * doesn't, nor does the runtime's placeholder.
 */
export const showsWorkingRow = (
  messages: readonly ThreadMessage[],
  isRunning: boolean,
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
        message.status.type === "complete",
    );
};

/** Whether a user message comes before this one, so it has a prompt to retry. */
export const followsUserMessage = (
  messages: readonly ThreadMessage[],
  messageId: string,
) => {
  const firstUserIndex = messages.findIndex(
    (message) => message.role === "user",
  );
  const index = messages.findIndex((message) => message.id === messageId);
  return firstUserIndex >= 0 && index > firstUserIndex;
};

/** The text of the user message an answer replied to. */
export const retryPromptFor = (
  messages: readonly ThreadMessage[],
  messageId: string,
) => {
  const index = messages.findIndex((message) => message.id === messageId);
  const userMessage = messages
    .slice(0, index)
    .findLast((message) => message.role === "user");
  return userMessage === undefined ? "" : textOf(userMessage.content);
};
