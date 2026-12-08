/**
 * The IDs a client names that the server stores as they are: a conversation's
 * ID, its storage key in the shared Postgres tables, and a chat message's or a
 * hand-edit report's, each the request ID its submission is admitted under.
 * Each is a `TEXT` value (an indexed one), so the server takes only IDs that
 * column stores as they are: no NUL, which `TEXT` refuses, and no lone
 * surrogate, which the driver would encode as U+FFFD, so two distinct IDs
 * would name one row. Control characters, C0 and C1 alike, are refused with
 * NUL, and the length is capped at the HASH entry's cap on its conversation
 * header.
 */

/** The longest stored ID, in UTF-16 code units, as `String.length` counts. */
export const maxStoredIdLength = 256;

// oxlint-disable-next-line no-control-regex -- It finds the control characters a stored ID must not hold.
const controlCharacter = /[\u0000-\u001F\u007F-\u009F]/u;

/** The refusal of an ID `parseStoredId` does not accept, naming the kind of ID (`"A conversation ID"`). */
export const storedIdRefusal = (kind: string) =>
  `${kind} must be 1 to ${maxStoredIdLength} characters of well-formed UTF-16, with no control characters.`;

/** The refusal of a conversation ID `parseStoredId` does not accept. */
export const invalidConversationId = storedIdRefusal("A conversation ID");

/**
 * `value` as a stored ID: a non-empty string of at most `maxStoredIdLength`
 * code units, well-formed UTF-16 (no lone surrogate), without a control
 * character (U+0000 to U+001F, or U+007F to U+009F). `undefined` for anything
 * else.
 */
export const parseStoredId = (value: unknown): string | undefined =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= maxStoredIdLength &&
  value.isWellFormed() &&
  !controlCharacter.test(value)
    ? value
    : undefined;
