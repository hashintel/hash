/**
 * Which stored entries are inputs: the entry each input submission is placed
 * as, which starts that submission's response. Pi places an input as a
 * `pi.user` entry unless the submission names its own kind; `POST /chat`
 * names `brunch.user` or `brunch.ledger-comments`. Pi marks no entry as an
 * input otherwise: a hand-edit note is a user message to the model too.
 */
import { type EntryRecord, UserEntry } from "@earendil-works/pi-durable";

import { brunchSignals } from "@hashintel/brunch-agent";

import { brunchUserKind } from "../../../shared/brunch-user-entry";
import { serverIdPrefix } from "../../../shared/stored-id";

/** Entry kinds an input is placed as. */
const inputKinds: ReadonlySet<string> = new Set([
  UserEntry.kind,
  brunchUserKind,
  brunchSignals.ledgerComments,
]);

/** Whether `entry` is an input, the start of its submission's response. */
export const isInputEntry = (entry: Pick<EntryRecord, "kind">): boolean =>
  inputKinds.has(entry.kind);

/**
 * What `POST /chat` adds to an input entry's data: the message ID the client
 * sent, which the history names the message by. The submission is admitted
 * under `chatRequestId` of it.
 */
export type InputRequest = {
  readonly requestId?: string;
};

/**
 * The request ID a chat message's input is admitted and looked up under: its
 * message ID in the chat messages' own namespace, apart from the request IDs
 * of other submissions (a hand-edit note's `brunch.hand-edit:…`, a pruning
 * write's `brunch.prune:…`), since Pi refuses a request ID of another
 * submission type.
 */
export const chatRequestId = (messageId: string) =>
  `${serverIdPrefix}chat:${messageId}`;

/** The client's message ID an input entry keeps (`InputRequest`); none for one admitted otherwise than by `POST /chat`, such as a `pi.user`. */
export const inputClientMessageId = (
  entry: Pick<EntryRecord, "data">,
): string | undefined => {
  const { data } = entry;
  return typeof data === "object" &&
    data !== null &&
    !Array.isArray(data) &&
    typeof data.requestId === "string"
    ? data.requestId
    : undefined;
};
