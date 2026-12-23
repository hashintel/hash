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
