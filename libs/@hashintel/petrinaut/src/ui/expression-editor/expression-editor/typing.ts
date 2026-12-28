/** What counts as the name being written in an expression field. */

/**
 * Whether what ends at `to` is the name being written, with the caret at
 * `typingAt` right after typing: it ends at the caret, or at the quote that
 * closes it right after the caret, which the field writes with the opening
 * one.
 */
export const endsWhereTyped = (
  text: string,
  to: number,
  typingAt: number | null,
): boolean =>
  typingAt !== null &&
  (to === typingAt || (to === typingAt + 1 && text[typingAt] === '"'));
