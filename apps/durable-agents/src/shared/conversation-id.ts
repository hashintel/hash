/**
 * The conversation IDs the server accepts. A conversation's ID is its storage
 * key in the shared Postgres tables, a `TEXT` column, so the server takes only
 * IDs that column stores as they are: no NUL, which `TEXT` refuses, and no
 * lone surrogate, which the driver would encode as U+FFFD, so two distinct IDs
 * would name one storage. Control characters are refused with NUL, and the
 * length is capped at the HASH entry's cap on its conversation header.
 */

/** The longest conversation ID, in UTF-16 code units, as `String.length` counts. */
export const maxConversationIdLength = 256;

// oxlint-disable-next-line no-control-regex -- It finds the control characters a conversation ID must not hold.
const controlCharacter = /[\u0000-\u001F\u007F]/u;

/** The refusal of an ID `parseConversationId` does not accept. */
export const invalidConversationId = `A conversation ID must be 1 to ${maxConversationIdLength} characters of well-formed UTF-16, with no control characters.`;

/**
 * `value` as a conversation ID: a non-empty string of at most
 * `maxConversationIdLength` code units, well-formed UTF-16 (no lone
 * surrogate), without a control character (U+0000 to U+001F, or U+007F).
 * `undefined` for anything else.
 */
export const parseConversationId = (value: unknown): string | undefined =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= maxConversationIdLength &&
  value.isWellFormed() &&
  !controlCharacter.test(value)
    ? value
    : undefined;
