import { petrinautUserMessageText } from "@hashintel/brunch-agent";

import { captureHintMaxChars } from "./limits.ts";
import { leadingPart, trailingPart } from "./text-parts.ts";

import type {
  FlueConversationMessage,
  FlueConversationSnapshot,
} from "@flue/sdk";

/** The exchange before the person's message, as text. */
export interface PrecedingTurn {
  /** The person's previous message; `null` on an opening message. */
  readonly previousUserMessage: string | null;
  /** Brunch's text since then; `null` when there is none. */
  readonly assistantMessage: string | null;
}

const textOf = (message: FlueConversationMessage): string =>
  message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");

/**
 * The person's previous message and Brunch's text after it, text parts
 * only: the start of the person's message, where they say what they are
 * answering or bringing up, and the end of Brunch's reply, where its
 * question or proposal usually comes, each within
 * {@link captureHintMaxChars}. The history may or may not already hold the message the hint is
 * for: a message from the person with nothing from Brunch after it is that
 * message, and the one before it is the previous one.
 */
export const readPrecedingTurn = (
  history: FlueConversationSnapshot,
): PrecedingTurn => {
  const messages = history.messages.filter(
    (message) => message.purpose === "user" || message.purpose === "assistant",
  );
  const userIndexes = messages.flatMap((message, index) =>
    message.purpose === "user" ? [index] : [],
  );
  const last = userIndexes.at(-1);
  const lastIsCurrent =
    last !== undefined &&
    !messages.slice(last + 1).some(({ purpose }) => purpose === "assistant");
  const previousIndex = lastIsCurrent ? userIndexes.at(-2) : last;
  const previous =
    previousIndex === undefined ? undefined : messages[previousIndex];
  if (previousIndex === undefined || previous === undefined)
    return { previousUserMessage: null, assistantMessage: null };
  const reply = messages
    .slice(previousIndex + 1, lastIsCurrent ? last : undefined)
    .filter(({ purpose }) => purpose === "assistant")
    .map((message) => trailingPart(textOf(message), captureHintMaxChars))
    .filter((text) => text.trim() !== "")
    .join("\n\n");
  return {
    previousUserMessage: leadingPart(
      petrinautUserMessageText(textOf(previous)),
      captureHintMaxChars,
    ),
    assistantMessage:
      reply === "" ? null : trailingPart(reply, captureHintMaxChars),
  };
};
