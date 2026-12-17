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
 * The prefix of every request ID the server makes for its own submissions
 * (`brunch.chat:…`, `brunch.hand-edit:…`, `brunch.prune:…`), and of the entry
 * kinds those are named after. Every key builder derives from it.
 */
export const serverIdPrefix = "brunch.";

/**
 * The prefix of every UI message and part ID the server derives from stored
 * entries (a reply's `durable:<input entry ID>`, `durable:user:…`,
 * `durable:note:…`), which the history returns beside the IDs clients sent.
 */
export const serverMessageIdPrefix = "durable:";

/** The prefixes a client's ID must not start with (`parseClientId`). */
const reservedPrefixes = [serverIdPrefix, serverMessageIdPrefix] as const;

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

/** The refusal of a client's ID `parseClientId` does not accept, naming the kind of ID (`"A chat message's ID"`). */
export const clientIdRefusal = (kind: string) =>
  `${storedIdRefusal(kind)} It must not start with ${reservedPrefixes.map((prefix) => `"${prefix}"`).join(" or ")}, which only IDs the server makes start with.`;

/**
 * `value` as an ID a client names a message or report by, stored beside IDs
 * the server makes: a stored ID (`parseStoredId`) that starts with neither
 * `serverIdPrefix` nor `serverMessageIdPrefix`. Both are reserved so that a
 * client's ID never equals one the server made, such as a hand-edit note's
 * `brunch.hand-edit:…` or a reply's `durable:<entry ID>`: the history names
 * every kind of message by ID, and a lookup by ID alone would find either.
 * `undefined` for anything else.
 */
export const parseClientId = (value: unknown): string | undefined => {
  const id = parseStoredId(value);
  return id === undefined ||
    reservedPrefixes.some((prefix) => id.startsWith(prefix))
    ? undefined
    : id;
};
