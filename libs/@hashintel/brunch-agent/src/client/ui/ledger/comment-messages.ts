import {
  parseLedgerComments,
  type LedgerComment,
} from "@hashintel/brunch-agent";

import { isLedgerCommentsMessage } from "../../../contracts/conversation/ledger-comments-turn";

import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";

const quoteLimit = 120;

/** The passage a comment was made on, shortened to fit beside it. */
export const shortQuote = (quote: string) => {
  const flat = quote.replace(/\s+/g, " ").trim();
  return flat.length > quoteLimit
    ? `${flat.slice(0, quoteLimit).trimEnd()}…`
    : flat;
};

const commentLine = ({ quote, text }: LedgerComment) =>
  quote === undefined || quote.trim() === ""
    ? text
    : `“${shortQuote(quote)}” — ${text}`;

const showComments = (message: PetrinautAiMessage): PetrinautAiMessage => {
  if (!isLedgerCommentsMessage(message)) return message;
  const comments = parseLedgerComments(
    message.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join(""),
  );
  if (comments === undefined) return message;
  return {
    ...message,
    parts: [
      {
        type: "text",
        text: ["Comments on the Ledger", ...comments.map(commentLine)].join(
          "\n",
        ),
      },
    ],
  };
};

// Each source message's projection, which depends on that message alone, so
// an unchanged turn of comments keeps one reference across renders and the
// transcript's per-message caches hold for it.
const shownMessages = new WeakMap<PetrinautAiMessage, PetrinautAiMessage>();

/**
 * Shows a turn of Ledger comments as the comments, not as the JSON Brunch
 * receives. An unchanged message maps to the same message every time.
 */
export const showLedgerComments = (
  messages: PetrinautAiMessage[],
): PetrinautAiMessage[] =>
  messages.map((message) => {
    const cached = shownMessages.get(message);
    if (cached !== undefined) return cached;
    const shown = showComments(message);
    shownMessages.set(message, shown);
    return shown;
  });
