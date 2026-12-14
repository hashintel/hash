import { petrinautUserMessageText } from "@hashintel/brunch-agent";

import { captureHintMaxChars, captureHintMaxEarlierChars } from "./limits.ts";
import {
  leadingPart,
  textTail,
  textWithin,
  trailingPart,
} from "./text-parts.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

/** The exchange before the person's message, as text. */
export interface PrecedingTurn {
  /** The person's previous message; `null` on an opening message. */
  readonly previousUserMessage: string | null;
  /** Brunch's text since then; `null` when there is none. */
  readonly assistantMessage: string | null;
  /**
   * Set when the person's previous message is longer than
   * {@link captureHintMaxEarlierChars}, so not read: `previousUserMessage`
   * is then `null`.
   */
  readonly previousUnread?: true;
}

/**
 * The person's previous message and Brunch's text after it, text parts
 * only: the start of the person's message, where they say what they are
 * answering or bringing up, and the end of Brunch's reply, where its
 * question or proposal usually comes, each within
 * {@link captureHintMaxChars}. The history may or may not already hold the
 * message the hint is for: a message from the person with nothing from
 * Brunch after it is that message, and the one before it is the previous
 * one. Read from the end of the history, as far as that exchange and as
 * much of Brunch's reply as is shown.
 */
export const readPrecedingTurn = (
  history: FlueConversationSnapshot,
): PrecedingTurn => {
  const { messages } = history;
  let last = -1;
  let replyAfterLast = false;
  for (let index = messages.length - 1; index >= 0 && last < 0; index--) {
    const purpose = messages[index]?.purpose;
    if (purpose === "user") last = index;
    else if (purpose === "assistant") replyAfterLast = true;
  }
  let previousIndex = replyAfterLast ? last : -1;
  if (!replyAfterLast)
    for (let index = last - 1; index >= 0 && previousIndex < 0; index--)
      if (messages[index]?.purpose === "user") previousIndex = index;
  const previous = previousIndex < 0 ? undefined : messages[previousIndex];
  if (previous === undefined)
    return { previousUserMessage: null, assistantMessage: null };
  const replyEnd = replyAfterLast ? messages.length : last;
  // Brunch's texts after the previous message, the newest first, until
  // they join to more than the reply keeps; each counts its separator.
  const replies: string[] = [];
  let replyChars = 0;
  for (
    let index = replyEnd - 1;
    index > previousIndex && replyChars <= captureHintMaxChars + 2;
    index--
  ) {
    const message = messages[index];
    if (message?.purpose !== "assistant") continue;
    const text = trailingPart(
      textTail(message, captureHintMaxChars + 1),
      captureHintMaxChars,
    );
    if (text.trim() === "") continue;
    replies.push(text);
    replyChars += text.length + 2;
  }
  const reply = replies.reverse().join("\n\n");
  const raw = textWithin(previous, captureHintMaxEarlierChars);
  return {
    previousUserMessage:
      raw === undefined
        ? null
        : leadingPart(petrinautUserMessageText(raw), captureHintMaxChars),
    assistantMessage:
      reply === "" ? null : trailingPart(reply, captureHintMaxChars),
    ...(raw === undefined ? { previousUnread: true as const } : {}),
  };
};
