/**
 * What the agent and the server read of a stored conversation beside its Harness: one storage's records as one
 * consistent snapshot, and the reader the agent's tools and prompt sections find on their Chord context.
 */
import {
  type Context,
  createContextKey,
  withContextValue,
} from "@earendil-works/chord/context";

import type {
  ConversationDocToken,
  ConversationId,
  ConversationRecord,
  Cursor,
  DocumentAddress,
  EntryId,
  EntryRecord,
  JsonObject,
  Page,
  Storage,
  StoredDocument,
  SubmissionId,
  SubmissionRecord,
  TaskId,
} from "@earendil-works/pi-durable";

export type StoredTask = NonNullable<Awaited<ReturnType<Storage["task"]>>>;

/** Keyset cursor for `ConversationSnapshot.completedToolResults`: descending `(assistantId, taskId)`. */
export type CompletedToolCursor = {
  readonly assistantId: EntryId;
  readonly taskId: TaskId;
};

/**
 * One storage's records as one read-only repeatable-read transaction sees them: every read observes the same committed
 * state, the one `seq` and `ownerToken` name. Its methods are valid only while the read it was given to runs.
 */
export type ConversationSnapshot = {
  /** The sequence of the newest commit stored; 0 before the first. */
  readonly seq: number;
  /** The token of the storage's current writer, as its last writable open stamped it. */
  readonly ownerToken: string;
  conversation(id: ConversationId): Promise<ConversationRecord | undefined>;
  /** The entries of `ids` that exist, by ID. */
  entries(ids: readonly EntryId[]): Promise<ReadonlyMap<EntryId, EntryRecord>>;
  /** The submissions of `ids` that exist, by ID. */
  submissionsByIds(
    ids: readonly SubmissionId[],
  ): Promise<ReadonlyMap<SubmissionId, SubmissionRecord>>;
  submissionByRequest(
    conversationId: ConversationId,
    requestId: string,
  ): Promise<SubmissionRecord | undefined>;
  /** The tasks of `ids` that exist, by ID. */
  tasks(ids: readonly TaskId[]): Promise<ReadonlyMap<TaskId, StoredTask>>;
  /**
   * `conversationId`'s `pi.tool-result` entries joined to `tasks.assistant_id`, ordered by `(assistant_id, by_task_id)`
   * descending with keyset pagination: bounded by `e.id >= minEntryId` and `t.assistant_id >= minEntryId`, with
   * optional `maxAssistantId` and inline first-user stop (`stopAtNextUser`) for pinned older exchanges.
   */
  completedToolResults(
    query: {
      readonly conversationId: ConversationId;
      readonly minEntryId: EntryId;
      readonly maxAssistantId?: EntryId;
      readonly stopAtNextUser?: {
        readonly kind: string;
        readonly after: EntryId;
      };
    },
    limit: number,
    cursor: CompletedToolCursor | undefined,
  ): Promise<{
    readonly items: readonly {
      readonly entry: EntryRecord;
      readonly assistantId: EntryId;
    }[];
    readonly next?: CompletedToolCursor;
  }>;
  /**
   * For each assistant entry ID in `answerIds`, all `pi.assistant` entries in its exchange (strictly after the latest
   * placed send `< answerId`, up to and including `answerId`) in ascending entry order, in one bounded CTE query.
   */
  exchangeAssistants(
    conversationId: ConversationId,
    answerIds: readonly EntryId[],
  ): Promise<ReadonlyMap<EntryId, readonly EntryRecord[]>>;
  /**
   * The entries `conversationId`'s Ledger is folded from, oldest first, in one query: its placed sends, and its
   * non-error `ledger_commit` results, each with the ID of the assistant entry that issued the call.
   */
  ledgerEntries(conversationId: ConversationId): Promise<
    readonly {
      readonly entry: EntryRecord;
      readonly assistantId?: EntryId;
    }[]
  >;
  /** `conversationId`'s entries of one of `kinds` from `from` (the first when absent) through `through`, oldest first. */
  entriesByKinds(
    conversationId: ConversationId,
    kinds: readonly string[],
    from: EntryId | undefined,
    through: EntryId,
  ): Promise<readonly EntryRecord[]>;
  /**
   * `conversationId`'s newest entry of `kind`, strictly before `before` when given. `withKey` and `withoutKey` match a
   * JSON object key at any depth, as serialized text: a quote inside a JSON string is escaped, so text never matches.
   */
  latestEntry(
    conversationId: ConversationId,
    kind: string,
    query: {
      readonly before?: EntryId;
      readonly withKey?: string;
      readonly withoutKey?: string;
    },
  ): Promise<EntryRecord | undefined>;
  /** The newest head-marker entry of `conversationId` at or before `at` (any when absent). */
  latestHeadMarker(
    conversationId: ConversationId,
    at?: EntryId,
  ): Promise<EntryRecord | undefined>;
  /** `conversationId`'s submissions of type `input`, whatever their status, oldest first, in one query. */
  inputSubmissions(
    conversationId: ConversationId,
  ): Promise<readonly SubmissionRecord[]>;
  /** `conversationId`'s tasks not yet terminal, in ID order. */
  liveTasks(conversationId: ConversationId): Promise<readonly StoredTask[]>;
  /** `conversationId`'s submissions of any of `statuses` (and `types` when given), newest first, a page at a time. */
  scanSubmissionsDescending(
    query: {
      readonly conversationId: ConversationId;
      readonly statuses: readonly SubmissionRecord["status"][];
      readonly types?: readonly SubmissionRecord["type"][];
    },
    limit: number,
    cursor: Cursor | undefined,
  ): Promise<Page<SubmissionRecord, Cursor>>;
  /** `conversationId`'s `done` submissions whose answer is one of `answers`, in ID order. */
  doneSubmissionsAnswering(
    conversationId: ConversationId,
    answers: readonly EntryId[],
  ): Promise<readonly SubmissionRecord[]>;
  /** The current incarnation at `address`, materialized; `undefined` when none is alive. */
  document(address: DocumentAddress): Promise<StoredDocument | undefined>;
  /** The materialized value of `token` for `conversationId`, or its initial value when absent (creating nothing). */
  doc<T extends JsonObject>(
    token: ConversationDocToken<T>,
    conversationId: ConversationId,
  ): Promise<Readonly<T>>;
};

/** Reads the snapshots of one open storage's conversations; bound onto `context` at `Harness.open`. */
export type ConversationSnapshotReader = {
  /**
   * Run `read` on one snapshot. Aborting `context` rejects the caller promptly, while closing the storage still waits
   * for the read to end and release what it holds.
   */
  readSnapshot<T>(
    read: (snapshot: ConversationSnapshot) => Promise<T>,
    context: Context,
  ): Promise<T>;
};

const conversationSnapshotReaderKey =
  createContextKey<ConversationSnapshotReader>(
    "hash-agent.conversationSnapshotReader",
  );

/** Bind a storage's snapshot reader onto `context` for `Harness.open`. */
export const withConversationSnapshotReader = (
  reader: ConversationSnapshotReader,
  context: Context,
): Context => withContextValue(conversationSnapshotReaderKey, reader, context);

export const conversationSnapshotReaderOf = (
  context: Context,
): ConversationSnapshotReader => {
  const reader = context.value(conversationSnapshotReaderKey);
  if (reader === undefined) {
    throw new Error(
      "Conversation snapshot reader is not bound to this Harness.",
    );
  }
  return reader;
};
