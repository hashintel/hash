import type { ThreadMessage } from "@assistant-ui/react";

/**
 * The conversation's latest reply: every message after the last user message,
 * which no later send has superseded.
 */
export const latestReplyOf = <Message extends { readonly role: string }>(
  messages: readonly Message[],
) =>
  messages.slice(
    messages.findLastIndex((message) => message.role === "user") + 1,
  );

/**
 * A message's text: its text parts in order, each a paragraph, as
 * assistant-ui joins a message's text. The composer sends one text part, so
 * the separator matters only for a message that carries several.
 */
export const messageTextOf = (
  parts: readonly { readonly type: string; readonly text?: string }[],
): string =>
  parts
    .flatMap((part) =>
      part.type === "text" && part.text !== undefined ? [part.text] : [],
    )
    .join("\n\n");

/** Each message's id to the prompt Retry sends for the answer after it. */
const promptsByMessages = new WeakMap<
  readonly ThreadMessage[],
  ReadonlyMap<string, string | undefined>
>();

const promptsOf = (messages: readonly ThreadMessage[]) => {
  const cached = promptsByMessages.get(messages);
  if (cached !== undefined) return cached;
  const prompts = new Map<string, string | undefined>();
  let prompt: string | undefined;
  for (const message of messages) {
    if (message.role === "user") {
      const text = messageTextOf(message.content);
      prompt = text.trim() === "" ? undefined : text;
    }
    prompts.set(message.id, prompt);
  }
  promptsByMessages.set(messages, prompts);
  return prompts;
};

/**
 * What Retry sends again for the answer that follows `parentId`, the message
 * before it (assistant-ui's parent of the answer, which can be a system note
 * or a spoken line): the text of the last user message up to `parentId`, its
 * text parts a paragraph apart. Undefined when there is no such user message,
 * or when it has no text a send can use, since a send refuses blank text.
 * Worked out once per message list, so every answer reads it for the cost of
 * one pass.
 */
export const promptToResend = (
  messages: readonly ThreadMessage[],
  parentId: string | null,
): string | undefined =>
  parentId === null ? undefined : promptsOf(messages).get(parentId);

const spokenLinePartTypes = new Set([
  "data-voiceAgentReply",
  "data-voiceAgentWrapUp",
]);

/**
 * A host may project Live's spoken reply or wrap-up as its own assistant
 * message. It is never Brunch's response, so it must not take over the
 * running reply, its ending or the waiting row.
 */
export const isSpokenLine = (message: {
  readonly role: string;
  readonly parts: readonly { readonly type: string }[];
}) =>
  message.role === "assistant" &&
  message.parts.length > 0 &&
  message.parts.every((part) => spokenLinePartTypes.has(part.type));

/**
 * The index of the turn's response: the last message that is neither a
 * system note nor a spoken line, since either can trail the reply they
 * annotate while it streams. -1 for none.
 */
export const responseIndexOf = <
  Message extends Parameters<typeof isSpokenLine>[0],
>(
  messages: readonly Message[],
) =>
  messages.findLastIndex(
    (message) => message.role !== "system" && !isSpokenLine(message),
  );
