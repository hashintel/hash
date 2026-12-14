import { captureHintMaxShownChars } from "./limits.ts";

/**
 * The leading part of `text` within `maxChars`, cut before the last
 * whitespace that falls within it, or at `maxChars` when there is none.
 */
export const leadingPart = (text: string, maxChars: number): string => {
  if (text.length <= maxChars) return text;
  for (let at = maxChars; at > 0; at--)
    if (/\s/.test(text[at] ?? "")) return text.slice(0, at);
  const lastCode = text.charCodeAt(maxChars - 1);
  return text.slice(
    0,
    lastCode >= 0xd800 && lastCode <= 0xdbff ? maxChars - 1 : maxChars,
  );
};

/**
 * The trailing part of `text` within `maxChars`, cut after the first
 * whitespace that falls within it, or at `maxChars` from the end when there
 * is none.
 */
export const trailingPart = (text: string, maxChars: number): string => {
  if (text.length <= maxChars) return text;
  const from = text.length - maxChars;
  for (let at = from; at < text.length; at++)
    if (/\s/.test(text[at - 1] ?? "")) return text.slice(at);
  const firstCode = text.charCodeAt(from);
  return text.slice(
    firstCode >= 0xdc00 && firstCode <= 0xdfff ? from + 1 : from,
  );
};

/**
 * `text` as the hint shows it: whole within
 * {@link captureHintMaxShownChars}, else its leading part ending in `…`.
 */
export const shownPart = (text: string): string =>
  text.length <= captureHintMaxShownChars
    ? text
    : `${leadingPart(text, captureHintMaxShownChars)}…`;

/** A message's parts, as far as the hint reads them. */
interface MessageParts {
  readonly parts: readonly { readonly type: string; readonly text?: string }[];
}

const partText = (part: MessageParts["parts"][number]): string =>
  part.type === "text" && typeof part.text === "string" ? part.text : "";

/**
 * A message's text parts joined, or `undefined` when they are longer than
 * `maxChars`. Their lengths are summed first, stopping once past it.
 */
export const textWithin = (
  message: MessageParts,
  maxChars: number,
): string | undefined => {
  let length = 0;
  for (const part of message.parts) {
    length += partText(part).length;
    if (length > maxChars) return undefined;
  }
  return message.parts.map(partText).join("");
};

/**
 * The end of a message's text parts joined: all of it when it is at most
 * `minChars` long, else at least its last `minChars`. Parts are read from
 * the end, so the work is bounded by `minChars` and the longest part.
 */
export const textTail = (message: MessageParts, minChars: number): string => {
  const pieces: string[] = [];
  let length = 0;
  for (let at = message.parts.length - 1; at >= 0 && length < minChars; at--) {
    const part = message.parts[at];
    const text = part === undefined ? "" : partText(part);
    const piece =
      text.length > minChars ? text.slice(text.length - minChars) : text;
    pieces.push(piece);
    length += piece.length;
  }
  return pieces.reverse().join("");
};
