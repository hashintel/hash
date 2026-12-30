import { userInputEntryKind } from "../../shared/send-identity.ts";
import {
  holdsVersionLoad,
  isCommentSend,
  recordedCommitMessageOf,
} from "../../shared/stored-transcript.ts";

import type { EntryRecord } from "@earendil-works/pi-durable";

/**
 * An entry's derived flag columns: what its parsed record holds in its proper place, so that reads can select entries
 * without parsing them. The record stays the authority. A part of the wrong shape sets no flag of its own and never
 * throws, but takes none from the rest: a send whose data is malformed is still a send.
 */
export const entryFlags = (entry: EntryRecord) => {
  const isSend = entry.kind === userInputEntryKind;
  return {
    /** A placed send, whatever its data holds. */
    isSend,
    /** A placed send whose data holds a list of comments. Every other send counts as spoken. */
    isComment: isSend && isCommentSend(entry),
    /** A placed send, spoken or comments, whose context holds a `versionLoad` object. */
    hasVersionLoad: isSend && holdsVersionLoad(entry),
    /**
     * A task's `ledger_commit` result not marked an error, whatever its details hold. It does not say the Ledger uses
     * the result: that also needs the assistant entry that issued the call, which the task holds.
     */
    isLedgerCommit: recordedCommitMessageOf(entry) !== undefined,
  };
};
