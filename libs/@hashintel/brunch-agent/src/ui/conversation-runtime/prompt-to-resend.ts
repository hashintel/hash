import type { ThreadMessage } from "@assistant-ui/react";

/**
 * What Retry sends again for the answer that follows `parentId`, the message
 * before it (assistant-ui's parent of the answer, which can be a system note
 * or a spoken line): the text of the last user message up to `parentId`, its
 * text parts a paragraph apart. Undefined when there is no such user message,
 * or when it has no text a send can use, since a send refuses blank text.
 */
export const promptToResend = (
  messages: readonly ThreadMessage[],
  parentId: string | null,
): string | undefined => {
  const end = messages.findIndex((message) => message.id === parentId);
  const prompt = messages
    .slice(0, end + 1)
    .findLast((message) => message.role === "user");
  const text = prompt?.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n\n");
  return text === undefined || text.trim() === "" ? undefined : text;
};
