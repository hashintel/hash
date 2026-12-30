import { userInputEntryKind } from "../../shared/send-identity.ts";
import {
  holdsVersionLoad,
  isCommentSend,
  recordedCommitMessageOf,
} from "../../shared/stored-transcript.ts";

import type { EntryRecord } from "@earendil-works/pi-durable";

/**
 * What an entry is to HASH's reads, its derived flag columns, so that they can select entries without reading records.
 * Each is decided from the record alone by the predicates the reads share. The record stays the authority, and one of
 * any other shape is flagged `false`: none throws.
 */
export const entryFlags = (entry: EntryRecord) => {
  const isSend = entry.kind === userInputEntryKind;
  return {
    /** A placed send, spoken or comments. */
    isSend,
    /** A placed send of Ledger comments. Every other send is a spoken one. */
    isComment: isSend && isCommentSend(entry),
    /** A placed send, spoken or comments, made with a `versionLoad`. */
    hasVersionLoad: isSend && holdsVersionLoad(entry),
    /** A non-error `ledger_commit` result, whatever its details hold. */
    isLedgerCommit: recordedCommitMessageOf(entry) !== undefined,
  };
};
