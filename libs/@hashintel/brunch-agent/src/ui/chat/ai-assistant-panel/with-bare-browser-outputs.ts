import { browserToolOutput } from "../../../client-tools/browser-tool-result";

const withBareOutput = <Part extends object>(part: Part): Part => {
  if (!("output" in part)) return part;
  const output = browserToolOutput(part.output);
  return output === part.output ? part : { ...part, output };
};

// Each source message's projection, so an unchanged message keeps one reference
// across renders and a transcript memoised by reference skips it.
const projectedMessages = new WeakMap<object, object>();

const withBareMessageOutputs = <
  Message extends { readonly parts: readonly object[] },
>(
  message: Message,
): Message => {
  const cached = projectedMessages.get(message);
  if (cached) return cached as Message;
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
export const withBareBrowserOutputs = <
  Message extends { readonly parts: readonly object[] },
>(
  messages: readonly Message[],
): Message[] => messages.map(withBareMessageOutputs);
