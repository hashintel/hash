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
