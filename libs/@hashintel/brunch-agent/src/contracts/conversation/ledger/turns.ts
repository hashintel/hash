import * as v from "valibot";

import { brunchSignals } from "../../constants";
import { petrinautUserMessageText } from "../../hosts/petrinaut/contextual-user-message";
import { readableReferenceText } from "../../hosts/petrinaut/references";
import { parseLedgerComments, type LedgerComment } from "./comments";

import type { LedgerHistoryMessage } from "./commits";
import type { Turn } from "./projection/records";

const textPartSchema = v.object({ type: v.literal("text"), text: v.string() });

const messageText = (message: LedgerHistoryMessage): string =>
  message.parts
    .flatMap((part) => {
      const parsed = v.safeParse(textPartSchema, part);
      return parsed.success ? [parsed.output.text] : [];
    })
    .join(" ");

const turnExcerptLength = 240;

/** The opening of the user's words, enough to recognise the turn by. */
const turnExcerpt = (words: string): string => {
  const text = words.replace(/\s+/g, " ").trim();
  const characters = Array.from(text);
  return characters.length > turnExcerptLength
    ? `${characters.slice(0, turnExcerptLength - 1).join("")}…`
    : text;
};

/** A message the user opens a turn with: their words, or comments on the Ledger. */
export interface TurnOpening {
  readonly turn: Turn;
  readonly comments: readonly LedgerComment[];
}

/** The IDs of the turns history holds, in conversation order. */
export const turnIdsOf = (history: {
  readonly messages: readonly LedgerHistoryMessage[];
}): string[] =>
  history.messages.flatMap((message) =>
    turnOpening(message) === undefined ? [] : [message.id],
  );

/** The turn a message opens, if it opens one: the one rule for where a turn starts. */
export const turnOpening = (
  message: LedgerHistoryMessage,
): TurnOpening | undefined => {
  if (message.role === "user" && (message.purpose ?? "user") === "user")
    return {
      turn: {
        id: message.id,
        // A turn sent with host context is stored as a contextual envelope.
        excerpt: turnExcerpt(
          readableReferenceText(petrinautUserMessageText(messageText(message))),
        ),
      },
      comments: [],
    };
  if (
    message.role !== "system" ||
    message.signal?.tagName !== brunchSignals.ledgerComments
  )
    return undefined;
  const comments = parseLedgerComments(messageText(message));
  if (comments === undefined) return undefined;
  return {
    turn: {
      id: message.id,
      excerpt: turnExcerpt(comments.map(({ text }) => text).join(" ")),
    },
    comments,
  };
};
