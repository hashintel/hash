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
