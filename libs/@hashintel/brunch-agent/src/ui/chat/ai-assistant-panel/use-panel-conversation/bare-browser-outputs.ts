import { isToolUIPart } from "ai";

import { browserToolOutput } from "../../../../client-tools/browser-tool-result";

import type { PetrinautAiMessage } from "../types";

type MessagePart = PetrinautAiMessage["parts"][number];

const withBareOutput = (part: MessagePart): MessagePart => {
  if (!isToolUIPart(part) || part.state !== "output-available") return part;
  const output = browserToolOutput(part.output);
  // The bare output is one of the shapes the part's type records, but across
  // the union of tool parts the compiler cannot pair each part with its own
  // output.
  return output === part.output ? part : ({ ...part, output } as MessagePart);
};

// Each source message's projection, so an unchanged message keeps one reference
// across renders and a transcript memoised by reference skips it.
const projectedMessages = new WeakMap<PetrinautAiMessage, PetrinautAiMessage>();

const withBareMessageOutputs = (
  message: PetrinautAiMessage,
): PetrinautAiMessage => {
  const cached = projectedMessages.get(message);
  if (cached) return cached;
  const parts = message.parts.map(withBareOutput);
  const projected = parts.every((part, index) => part === message.parts[index])
    ? message
    : { ...message, parts };
  projectedMessages.set(message, projected);
  return projected;
};

/**
 * Messages whose browser tool results hold the browser's own output in place
 * of the server's envelope, for a display that reads outputs as the tool gave
 * them; a message with none is kept as it was, and an unchanged message maps
 * to the same projected message every time.
 */
export const withBareBrowserOutputs = (
  messages: readonly PetrinautAiMessage[],
): PetrinautAiMessage[] => messages.map(withBareMessageOutputs);
