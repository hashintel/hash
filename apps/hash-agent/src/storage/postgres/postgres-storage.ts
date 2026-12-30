/**
 * Pi Durable 1.10.0's `Storage` over the app's PostgreSQL schema (`postgres-migrations.ts`): every storage shares the
 * schema's tables, its own rows scoped by the `storage_id` of its `storages` row, which every statement after the open
 * names. The ID and sequence bookkeeping and the document rules follow Pi Durable's own SQLite storage
 * (`dist/storage/sqlite/{storage,commit}.js`); where this one differs, the comment says why.
 *
 * - **No DDL.** The storage only reads and writes rows of a schema `migrate` created, so it needs no privilege beyond
 *   `SELECT`, `INSERT`, `UPDATE` and `DELETE` on those tables. The caller owns the `pg` pool: `close()` leaves it open.
 * - **One writer per storage.** `openPostgresStorage` stamps the storage row with a fresh `owner_token`, in a
 *   transaction that waits out a commit holding the row. Each commit locks that row and compares the token before it
 *   writes anything, so a storage whose key a later open took can no longer write: its next commit, or read that checks
 *   the token (`confirmOwnerToken`, `ownedSubmissionByRequest`), fails `PostgresStorageFenced`, and from then on it
 *   refuses to commit or mint. `mintId` asks the database nothing: until one of those finds the fence it returns a
 *   local candidate, which no commit of this storage can store. A commit raises the local ID watermark past every ID
 *   it stores before its `COMMIT` is sent, so no mint, from a receipt or after an unknown outcome, returns one of them.
 * - **Records stay JSON text** (`JSON.stringify` and `JSON.parse`), so values holding escaped NUL or lone surrogates
 *   round-trip, and every read returns a fresh object. No query decodes a record with PostgreSQL's `json` operators,
 *   which refuse those escapes: records are parsed in Node. The queries of `Storage`'s own methods select by columns
 *   alone, never by a record's text.
 * - **Text columns** are plain text, compared exactly. For a task's `kind`, a submission's `request_id` and a
 *   document's `kind` and key, Pi Durable admits only well-formed text without NUL. It does not check an entry's
 *   `kind`, and its SQLite storage has no such column: here a kind containing NUL fails the commit, and a lone
 *   surrogate in one is stored as U+FFFD in the column while the record keeps it. No kind this app writes holds either.
 *   The indexes over text of unbounded length hold a hash of it (`hashTextKey`), and every lookup through them compares
 *   the text as well.
 * - **Whose conversation it is.** `identifyRoot` names the HASH conversation, actor and web, and the batch that stores
 *   the root conversation writes them to the storage's row (`conversation_id`, `actor_key`, `web_id`) with it. As with
 *   an entry's `kind`, a NUL in one fails that commit and a lone surrogate is stored as U+FFFD; none is checked here.
 * - **Failures.** Pi Durable fails the Session on any error a method throws, except an invalid read request
 *   (`StorageRequestError`) and a read whose context was aborted. So the storage retries a transient failure, of the
 *   connection or of a transaction PostgreSQL rolled back whole, for a few seconds (`retrying`): any read, and a commit
 *   only while its `COMMIT` was not yet sent, since PostgreSQL rolls back a transaction it never got a `COMMIT` for. A
 *   commit that fails once `COMMIT` was sent rejects and is never retried, its outcome unknown unless PostgreSQL
 *   refused the `COMMIT` (`isRefusedCommit`).
 *
 * Derived from MIT-licensed Pi Durable; see `NOTICE.md` at the app root for its copyright and permission notice.
 */
/* oxlint-disable eslint/no-await-in-loop -- A transaction's statements run in order on one client, a fork walk needs each parent before the next, and a retry follows the attempt before it. */
import { randomUUID } from "node:crypto";

import { awaitWithContext, type Context } from "@earendil-works/chord/context";
import {
  type CommitResult,
  type ConversationId,
  type ConversationQuery,
  type ConversationRecord,
  type Cursor,
  type DocumentAddress,
  type DocumentContent,
  type DocumentCopySource,
  type DocumentCreate,
  type DocumentId,
  type DocumentPoint,
  type DocumentQuery,
  type DocumentRecord,
  type EntryId,
  type EntryQuery,
  type EntryRecord,
  type Id,
  type Page,
  ROOT_CONVERSATION_ID,
  type Seq,
  type Storage,
  StorageRequestError,
  type StorageWrite,
  type StoredDocument,
  type SubmissionId,
  type SubmissionQuery,
  type SubmissionRecord,
  type TaskId,
  type TaskQuery,
} from "@earendil-works/pi-durable";

import { entryFlags } from "./postgres-entry-flags.ts";
import {
  hashTextKey,
  postgresTables,
  type PostgresTables,
  submissionAnswerId,
  taskAssistantId,
} from "./postgres-migrations.ts";
import {
  addressParts,
  aliveSql,
  all,
  bind,
  doneSubmissionsAnsweringOn,
  type Executor,
  findDocumentRowOn,
  get,
  idFromNumber,
  isCurrentOnly,
  materializeDocument,
  page,
  parseJson,
  scanSql,
  scanStart,
  scopeColumns,
  submissionByRequestOn,
} from "./postgres-queries.ts";
import {
  inTransaction,
  isRefusedCommit,
  isTransientPostgresFailure,
  retrying,
} from "./postgres-transactions.ts";

import type { Pool } from "pg";

type StoredTask = NonNullable<Awaited<ReturnType<Storage["task"]>>>;
type StoredEntry = NonNullable<Awaited<ReturnType<Storage["entry"]>>>;
type HeadMarker = NonNullable<
  Awaited<ReturnType<Storage["findLatestHeadMarker"]>>
>;
type RecordType = "conversation" | "entry" | "task" | "submission" | "document";

/** A storage whose key a later `openPostgresStorage` took: it can no longer commit or mint IDs. */
export class PostgresStorageFenced extends Error {
  readonly storageKey: string;

  constructor(storageKey: string) {
    super(
      `Postgres storage ${JSON.stringify(storageKey)} was opened by another writer; this one can no longer write.`,
    );
    this.name = "PostgresStorageFenced";
    this.storageKey = storageKey;
  }
}

export type PostgresStorageOptions = {
  /** The caller's pool; the storage never ends it. */
  readonly pool: Pool;
  /** The migrated schema holding the shared tables. */
  readonly schema: string;
  /** The storage within the schema. */
  readonly key: string;
};

/** Whose conversation a storage holds, as its `storages` row records it. */
type RootIdentity = {
  /** The ID the client names the conversation by, not Pi Durable's numeric `ConversationId`. */
  readonly conversationId: string;
  readonly actorKey: string;
  readonly webId: string;
};

const seqFromNumber = (value: number) => value as Seq;
const encodeJson = (value: unknown) => JSON.stringify(value);

// --- Documents ----------------------------------------------------------------------------------------------------

type DocumentAction = {
  create?: DocumentCreate;
  content?: DocumentContent;
  copy?: DocumentCopySource;
  retire: boolean;
};

const addressKey = (address: DocumentAddress) => {
  const parts = addressParts(address);
  return JSON.stringify([
    parts.kind,
    parts.scopeKind,
    parts.ownerId,
    parts.family,
    parts.keyValue,
  ]);
};

/** The record ID a write claims and its table, if it claims one. */
const claimOf = (
  write: StorageWrite,
): { id: number; table: RecordType } | undefined => {
  switch (write.type) {
    case "conversation":
    case "entry":
    case "task":
    case "submission":
      return { id: write.value.id, table: write.type };
    case "document.create":
    case "document.copy":
      return { id: write.record.id, table: "document" };
    case "document.change":
    case "document.retire":
      return undefined;
  }
};

/** One batch's writes per document; throws when a document gets two content commands or two retirements. */
const prepareDocumentActions = (writes: readonly StorageWrite[]) => {
  const actions = new Map<DocumentId, DocumentAction>();
  for (const write of writes) {
    if (
      write.type !== "document.create" &&
      write.type !== "document.copy" &&
      write.type !== "document.change" &&
      write.type !== "document.retire"
    ) {
      continue;
    }
    const id =
      write.type === "document.create" || write.type === "document.copy"
        ? write.record.id
        : write.id;
    let action = actions.get(id);
    if (action === undefined) {
      action = { retire: false };
      actions.set(id, action);
    }
    switch (write.type) {
      case "document.create":
      case "document.copy":
        if (
          action.create !== undefined ||
          action.content !== undefined ||
          action.copy !== undefined
        ) {
          throw new Error(`Document ${id} has more than one content command`);
        }
        action.create = write.record;
        if (write.type === "document.create") {
          action.content = write.content;
        } else {
          action.copy = write.source;
        }
        break;
      case "document.change":
        if (action.content !== undefined || action.copy !== undefined) {
          throw new Error(`Document ${id} has more than one content command`);
        }
        action.content = write.content;
        break;
      case "document.retire":
        if (action.retire) {
          throw new Error(`Document ${id} is retired more than once`);
        }
        action.retire = true;
        break;
    }
  }
  return actions;
};

/** What the checks of one batch read, for the IDs and addresses that batch touches. */
type BatchState = {
  readonly recordIds: ReadonlyMap<number, RecordType>;
  readonly documents: ReadonlyMap<number, DocumentRecord>;
  readonly versions: ReadonlyMap<number, number>;
  /** Each created address (`addressKey`) that already has a current incarnation. */
  readonly current: ReadonlyMap<string, number>;
};

/** Durable's ID rules for one batch: throws the refusal. */
const checkIds = (writes: readonly StorageWrite[], state: BatchState) => {
  const claimed = new Map<number, RecordType>();
  for (const write of writes) {
    const claim = claimOf(write);
    if (claim === undefined) {
      continue;
    }
    const { id, table } = claim;
    const existing = state.recordIds.get(id);
    const earlier = claimed.get(id);
    if (table === "conversation" || table === "entry" || table === "document") {
      if (existing !== undefined) {
        throw new Error(`ID ${id} already belongs to ${existing}`);
      }
      if (earlier !== undefined) {
        throw new Error(`ID ${id} is written more than once`);
      }
    } else {
      if (existing !== undefined && existing !== table) {
        throw new Error(`ID ${id} already belongs to ${existing}`);
      }
      if (earlier !== undefined && earlier !== table) {
        throw new Error(`ID ${id} is written as two record types`);
      }
    }
    claimed.set(id, table);
  }
};

/** Durable's document rules for one batch: throws the refusal. */
const checkDocuments = (
  actions: ReadonlyMap<DocumentId, DocumentAction>,
  state: BatchState,
) => {
  const liveCounts = new Map<string, number>();
  for (const [id, action] of actions) {
    if (action.copy !== undefined && actions.has(action.copy.id)) {
      throw new Error(
        `Document copy ${id} source is changed in the copy batch`,
      );
    }
    const existing = state.documents.get(id);
    if (action.create === undefined && existing === undefined) {
      throw new Error(`Unknown document: ${id}`);
    }
    if (action.create !== undefined && existing !== undefined) {
      throw new Error(`Document ${id} already exists`);
    }
    if (existing?.retiredAt !== undefined) {
      throw new Error(`Document ${id} is retired`);
    }
    if (action.content?.kind === "delta") {
      const previous = state.versions.get(id);
      if (previous === undefined) {
        throw new Error(`Document ${id} delta has no base`);
      }
      if (previous !== action.content.version) {
        throw new Error(`Document ${id} version transition requires a base`);
      }
    }
    // A plain change keeps its address's live count: only creations and retirements are counted.
    if (action.create === undefined && !action.retire) {
      continue;
    }
    const address = action.create ?? existing;
    if (address === undefined) {
      continue;
    }
    const key = addressKey(address);
    let live = liveCounts.get(key);
    // Only created addresses were read: an address no batch creates only loses incarnations, never exceeds one.
    live ??= state.current.has(key) ? 1 : 0;
    if (action.retire && existing !== undefined) {
      live--;
    }
    if (action.create !== undefined && !action.retire) {
      live++;
    }
    liveCounts.set(key, live);
  }
  for (const live of liveCounts.values()) {
    if (live > 1) {
      throw new Error("Document address already has a current incarnation");
    }
  }
};

/**
 * `executor`, noting when one of its queries fails: a batch check that throws after that failed in the database, an
 * unknown outcome, rather than refusing its batch by one of Durable's own rules.
 */
const watchQueries = (executor: Executor) => {
  const watch: { failed: boolean; error: unknown; executor: Executor } = {
    failed: false,
    error: undefined,
    executor,
  };
  watch.executor = {
    query: (async (...args: unknown[]) => {
      try {
        return await (
          executor.query as (...queryArgs: unknown[]) => Promise<unknown>
        )(...args);
      } catch (error) {
        if (!watch.failed) {
          watch.failed = true;
          watch.error = error;
        }
        throw error;
      }
    }) as Executor["query"],
  };
  return watch;
};

// --- Opening ------------------------------------------------------------------------------------------------------

type OpenedRow = { storage_id: string; next_id: string };

/**
 * Open the storage `key` to write it, creating its row if needed, and take it from whichever storage held it: the
 * fresh owner token commits before this resolves, after any commit holding the row, and that storage's next commit
 * fails `PostgresStorageFenced`. Writes only the `storages` row; `schema` must be migrated.
 */
export const openPostgresStorage = async (
  options: PostgresStorageOptions,
): Promise<PostgresStorage> => {
  const tables = postgresTables(options.schema);
  const ownerToken = randomUUID();
  const sql = `INSERT INTO ${tables.storages} (storage_key, owner_token, next_id, next_seq) VALUES ($1, $2, 2, 1)
    ON CONFLICT (storage_key) DO UPDATE SET owner_token = excluded.owner_token
    RETURNING storage_id, next_id`;
  const params = [options.key, ownerToken];
  let commitSent = false;
  const opened = await retrying(
    () => {
      commitSent = false;
      return inTransaction(
        options.pool,
        "BEGIN",
        (client) => get<OpenedRow>(client, sql, params),
        () => {
          commitSent = true;
        },
      );
    },
    // Retried only while `COMMIT` was not yet sent. A claim whose `COMMIT` outcome is unknown is not retried: it rejects,
    // and the caller may open again, which stamps another fresh token.
    (error) => !commitSent && isTransientPostgresFailure(error),
    undefined,
  );
  if (opened === undefined) {
    throw new Error("Claiming the Postgres storage returned no row");
  }
  return new PostgresStorage(options, tables, opened, ownerToken);
};

// --- Storage ------------------------------------------------------------------------------------------------------

export class PostgresStorage implements Storage {
  readonly key: string;
  readonly #pool: Pool;
  readonly #schema: string;
  readonly #tables: PostgresTables;
  /** This storage's partition of the shared tables, as `pg` returns a `BIGINT`. */
  readonly #storageId: string;
  readonly #ownerToken: string;
  #nextId: number;
  /** What the commit that stores the root conversation records on the storage's row; see `identifyRoot`. */
  #rootIdentity: RootIdentity | undefined;
  /** The newest submission a commit stored, or may have stored when its `COMMIT` outcome is unknown. */
  #newestStorableSubmission = 0;
  #fenced: PostgresStorageFenced | undefined;
  #closed = false;
  #closing: Promise<void> | undefined;
  #admitted = 0;
  #drained: (() => void) | undefined;

  /** Use `openPostgresStorage`. */
  constructor(
    options: PostgresStorageOptions,
    tables: PostgresTables,
    opened: OpenedRow,
    ownerToken: string,
  ) {
    this.key = options.key;
    this.#pool = options.pool;
    this.#schema = options.schema;
    this.#tables = tables;
    this.#storageId = opened.storage_id;
    this.#ownerToken = ownerToken;
    this.#nextId = Number(opened.next_id);
  }

  /**
   * Commit `batches` in one transaction, each with its own seq. Each batch is checked against the state the earlier
   * ones left before it writes anything; the first one Durable's rules refuse ends the call, and the transaction commits
   * the ones before it. A database failure before `COMMIT` was sent rolls all of it back: a transient one is retried for
   * a few seconds before the call rejects, any other rejects at once, as PostgreSQL's refusal of the `COMMIT` does.
   * Any other failure while `COMMIT` is sent or its reply awaited rejects with the outcome unknown, the batches stored or
   * not. Nothing is retried once `COMMIT` was sent. `receive` runs only once `COMMIT` returned.
   */
  async commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    _context: Context,
  ): Promise<CommitResult> {
    this.#assertOwned();
    return this.#admit(async () => {
      let commitSent = false;
      const { seqs, refused } = await retrying(
        () => {
          commitSent = false;
          return this.#commitOnce(batches, (nextId) => {
            // Before `COMMIT` is sent, so a mint never returns an ID it stored: not from a receipt, nor after an
            // unknown outcome, which may have stored them. The watermark only rises; an attempt that fails leaves
            // a gap, which IDs may have.
            this.#nextId = Math.max(this.#nextId, nextId);
            commitSent = true;
          });
        },
        (error) => !commitSent && isTransientPostgresFailure(error),
        undefined,
      ).catch((error: unknown) => {
        if (commitSent && !isRefusedCommit(error)) {
          this.#noteStorable(batches);
        }
        throw error;
      });
      // `COMMIT` returned: the stored batches are durable.
      this.#noteStorable(batches.slice(0, seqs.length));
      for (const [index, seq] of seqs.entries()) {
        receive(index, seq);
      }
      return refused === undefined
        ? { kind: "stored", stored: seqs.length }
        : { kind: "refused", stored: seqs.length, refused: refused.error };
    });
  }

  /**
   * Say whose conversation the root being created is, from inside the transaction that creates it. The commit that
   * stores the root conversation writes it to the storage's row, so both are stored or neither is; a root is stored
   * once, so it never changes afterwards. An identity whose transaction was discarded is replaced by the next one's.
   * Not a Pi Durable `Storage` method: the host calls it directly.
   */
  identifyRoot(identity: RootIdentity): void {
    this.#rootIdentity = identity;
  }

  #noteStorable(batches: readonly (readonly StorageWrite[])[]) {
    this.#newestStorableSubmission = Math.max(
      this.#newestStorableSubmission,
      ...batches
        .flat()
        .flatMap((write) =>
          write.type === "submission" ? [write.value.id] : [],
        ),
    );
  }

  /**
   * Whether submission `id`, minted by this storage, may be stored: `false` once the commit admitting it has settled
   * only if it certainly rolled back or was never sent. Asks the database nothing. A Session's failure does not tell:
   * it can hide the storage's error, or follow a durable commit. IDs rise in commit order, so the newest one decides.
   */
  mayHaveStoredSubmission(id: SubmissionId): boolean {
    return id <= this.#newestStorableSubmission;
  }

  /** One attempt at `commit()`'s transaction. */
  async #commitOnce(
    batches: readonly (readonly StorageWrite[])[],
    /** Called as `COMMIT` is about to be sent, with the ID watermark the batches leave. */
    onCommit: (nextId: number) => void,
  ) {
    let nextId = this.#nextId;
    const seqs: Seq[] = [];
    let refused: { error: unknown } | undefined;
    await inTransaction(
      this.#pool,
      "BEGIN",
      async (client) => {
        // The row lock serializes this storage's commits, and an open taking it, across processes.
        const storage = await get<{
          owner_token: string;
          next_id: string;
          next_seq: string;
        }>(
          client,
          `SELECT owner_token, next_id, next_seq FROM ${this.#tables.storages} WHERE storage_id = $1 FOR UPDATE`,
          [this.#storageId],
        );
        if (storage === undefined) {
          throw new Error(
            `Postgres storage ${JSON.stringify(this.key)} has no storage row`,
          );
        }
        if (storage.owner_token !== this.#ownerToken) {
          this.#fenced = new PostgresStorageFenced(this.key);
          throw this.#fenced;
        }
        let next = Number(storage.next_seq);
        for (const writes of batches) {
          const checked = await this.#checkBatch(client, writes);
          if (checked.kind === "refused") {
            refused = { error: checked.refused };
            break;
          }
          const seq = seqFromNumber(next++);
          await this.#writeBatch(client, writes, checked, seq);
          seqs.push(seq);
          for (const write of writes) {
            const id = claimOf(write)?.id;
            if (id !== undefined) {
              nextId = Math.max(nextId, id + 1);
            }
          }
        }
        if (seqs.length > 0) {
          await client.query(
            `UPDATE ${this.#tables.storages} SET next_id = $2, next_seq = $3 WHERE storage_id = $1`,
            [this.#storageId, Math.max(Number(storage.next_id), nextId), next],
          );
        }
      },
      () => onCommit(nextId),
    );
    return { seqs, refused };
  }

  /**
   * Durable's own checks of one batch, against the database as the batches before it in this transaction left it: its
   * document actions, or its refusal. Only these checks refuse; a query that fails rejects the call.
   */
  async #checkBatch(
    client: Executor,
    writes: readonly StorageWrite[],
  ): Promise<
    | {
        kind: "checked";
        actions: Map<DocumentId, DocumentAction>;
        state: BatchState;
      }
    | { kind: "refused"; refused: unknown }
  > {
    const watch = watchQueries(client);
    try {
      const actions = prepareDocumentActions(writes);
      const state = await this.#readBatchState(watch.executor, writes, actions);
      checkIds(writes, state);
      checkDocuments(actions, state);
      await this.#resolveCopies(watch.executor, actions);
      return { kind: "checked", actions, state };
    } catch (error) {
      if (watch.failed) {
        // The database's own failure, as it failed, however a check wrapped it: the retry policy reads its code.
        throw watch.error;
      }
      return { kind: "refused", refused: error };
    }
  }

  async #readBatchState(
    executor: Executor,
    writes: readonly StorageWrite[],
    actions: ReadonlyMap<DocumentId, DocumentAction>,
  ): Promise<BatchState> {
    const ids = new Set<number>();
    for (const write of writes) {
      const claim = claimOf(write);
      if (claim !== undefined) {
        ids.add(claim.id);
      }
    }
    const deltaIds: number[] = [];
    const addresses = new Map<string, ReturnType<typeof addressParts>>();
    for (const [id, action] of actions) {
      if (action.content?.kind === "delta") {
        deltaIds.push(id);
      }
      if (action.create !== undefined) {
        addresses.set(addressKey(action.create), addressParts(action.create));
      }
    }
    const storageId = this.#storageId;
    const tables = this.#tables;
    // One client runs one query at a time: these run in turn.
    const recordIds =
      ids.size === 0
        ? []
        : await all<{ id: string; record_type: RecordType }>(
            executor,
            `SELECT id, record_type FROM ${tables.recordIds} WHERE storage_id = $1 AND id = ANY($2::bigint[])`,
            [storageId, [...ids]],
          );
    const documents =
      actions.size === 0
        ? []
        : await all<{ record: string }>(
            executor,
            `SELECT record FROM ${tables.documents} WHERE storage_id = $1 AND id = ANY($2::bigint[])`,
            [storageId, [...actions.keys()]],
          );
    const versions =
      deltaIds.length === 0
        ? []
        : await all<{ document_id: string; version: string }>(
            executor,
            `SELECT DISTINCT ON (document_id) document_id, version FROM ${tables.documentRevisions}
              WHERE storage_id = $1 AND document_id = ANY($2::bigint[]) ORDER BY document_id, seq DESC`,
            [storageId, deltaIds],
          );
    const current =
      addresses.size === 0
        ? []
        : await all<{
            kind: string;
            scope_kind: string;
            owner_id: string;
            family: boolean;
            key_value: string;
          }>(
            executor,
            `SELECT document.kind, document.scope_kind, document.owner_id, document.family, document.key_value
              FROM unnest($2::text[], $3::text[], $4::bigint[], $5::boolean[], $6::text[])
                AS address (kind, scope_kind, owner_id, family, key_value)
              JOIN ${tables.documents} AS document ON document.storage_id = $1
                AND ${hashTextKey("document.kind")} = ${hashTextKey("address.kind")}
                AND ${hashTextKey("document.key_value")} = ${hashTextKey("address.key_value")}
                AND document.kind = address.kind
                AND document.scope_kind = address.scope_kind AND document.owner_id = address.owner_id
                AND document.family = address.family AND document.key_value = address.key_value
              WHERE document.retired_at IS NULL`,
            [
              storageId,
              ...(
                ["kind", "scopeKind", "ownerId", "family", "keyValue"] as const
              ).map((column) =>
                [...addresses.values()].map((parts) => parts[column]),
              ),
            ],
          );
    return {
      recordIds: new Map(
        recordIds.map((row) => [Number(row.id), row.record_type]),
      ),
      documents: new Map(
        documents.map((row) => {
          const record = parseJson<DocumentRecord>(row.record);
          return [record.id, record];
        }),
      ),
      versions: new Map(
        versions.map((row) => [Number(row.document_id), Number(row.version)]),
      ),
      current: new Map(
        current.map((row) => [
          JSON.stringify([
            row.kind,
            row.scope_kind,
            Number(row.owner_id),
            row.family,
            row.key_value,
          ]),
          1,
        ]),
      ),
    };
  }

  /** Resolve each copy to a base of its source's state before this batch, which may not change the source. */
  async #resolveCopies(
    executor: Executor,
    actions: ReadonlyMap<DocumentId, DocumentAction>,
  ) {
    for (const [id, action] of actions) {
      const { copy, create } = action;
      if (copy === undefined || create === undefined) {
        continue;
      }
      try {
        const stored = await materializeDocument(
          executor,
          this.#tables,
          this.#storageId,
          copy.id,
          copy.at,
        );
        if (stored === undefined) {
          throw new Error(`Fork source document ${copy.id} cannot be read`);
        }
        if (
          stored.record.scope.kind !== "conversation" ||
          create.scope.kind !== "conversation" ||
          stored.record.kind !== create.kind ||
          stored.record.key !== create.key ||
          stored.record.history !== create.history ||
          stored.record.fork !== create.fork
        ) {
          throw new Error(
            `Fork source document ${copy.id} does not match the copied record`,
          );
        }
        action.content = {
          kind: "base",
          version: stored.version,
          value: stored.value,
        };
      } catch (error) {
        throw new Error(`Document copy ${id} was rejected`, { cause: error });
      }
    }
  }

  /**
   * Write one checked batch stored at `seq`: one multi-row insert or upsert per table it writes to, plus a deletion of
   * the revisions a current-only document drops.
   */
  async #writeBatch(
    client: Executor,
    writes: readonly StorageWrite[],
    {
      actions,
      state,
    }: {
      actions: ReadonlyMap<DocumentId, DocumentAction>;
      state: BatchState;
    },
    seq: Seq,
  ) {
    const tables = this.#tables;
    const storageId = this.#storageId;
    const claims = new Map<number, RecordType>();
    const conversations: [number, number | null, number | null, string][] = [];
    const entries: [
      number,
      number,
      number | null,
      string,
      number | null,
      boolean,
      boolean,
      boolean,
      boolean,
      string,
    ][] = [];
    // A task or submission written twice in a batch is written once, as last written.
    const tasks = new Map<
      number,
      [number, number, string, string, boolean, boolean, number | null, string]
    >();
    const submissions = new Map<
      number,
      [number, number, string | null, string, string, number | null, string]
    >();
    for (const write of writes) {
      const claim = claimOf(write);
      if (claim !== undefined) {
        claims.set(claim.id, claim.table);
      }
      switch (write.type) {
        case "conversation":
          conversations.push([
            write.value.id,
            write.value.owner?.conversationId ?? null,
            write.value.owner?.taskId ?? null,
            encodeJson(write.value),
          ]);
          break;
        case "entry": {
          const flags = entryFlags(write.value);
          entries.push([
            write.value.id,
            write.value.conversationId,
            write.value.head ?? null,
            write.value.kind,
            write.value.byTaskId ?? null,
            flags.isSend,
            flags.isComment,
            flags.hasVersionLoad,
            flags.isLedgerCommit,
            encodeJson(write.value),
          ]);
          break;
        }
        case "task":
          tasks.set(write.value.id, [
            write.value.id,
            write.value.conversationId,
            write.value.kind,
            write.value.state.status,
            write.value.abortRequested,
            write.value.background,
            taskAssistantId(write.value),
            encodeJson(write.value),
          ]);
          break;
        case "submission":
          submissions.set(write.value.id, [
            write.value.id,
            write.value.conversationId,
            write.value.requestId ?? null,
            write.value.type,
            write.value.status,
            submissionAnswerId(write.value),
            encodeJson(write.value),
          ]);
          break;
        default:
          break;
      }
    }

    const documents: DocumentRecord[] = [];
    const cleared = new Set<number>();
    const revisions = new Map<number, [number, string, number, string]>();
    for (const [id, action] of actions) {
      // As stored before this batch, which the checks found for every action that does not create its document.
      const existing = state.documents.get(id);
      const record: DocumentRecord | undefined =
        action.create !== undefined
          ? ({
              ...action.create,
              createdAt: seq,
              ...(action.retire ? { retiredAt: seq } : {}),
            } as DocumentRecord)
          : action.retire && existing !== undefined
            ? { ...existing, retiredAt: seq }
            : existing;
      if (record === undefined) {
        throw new Error(`Document ${id} has no stored record to write`);
      }
      if (action.create !== undefined || action.retire) {
        documents.push(record);
      }
      const content = action.content;
      if (content !== undefined) {
        if (content.kind === "base" && isCurrentOnly(record)) {
          cleared.add(id);
        }
        revisions.set(id, [
          id,
          content.kind,
          content.version,
          content.kind === "base"
            ? encodeJson(content.value)
            : encodeJson(content.ops),
        ]);
      }
      if (action.retire && isCurrentOnly(record)) {
        cleared.add(id);
        revisions.delete(id);
      }
    }

    const columns = <Row extends readonly unknown[]>(
      rows: readonly Row[],
      width: number,
    ) =>
      Array.from({ length: width }, (_, column) =>
        rows.map((row) => row[column]),
      );

    if (claims.size > 0) {
      await client.query(
        `INSERT INTO ${tables.recordIds} (storage_id, id, record_type)
          SELECT $1, * FROM unnest($2::bigint[], $3::text[]) ON CONFLICT (storage_id, id) DO NOTHING`,
        [storageId, ...columns([...claims], 2)],
      );
    }
    if (conversations.length > 0) {
      await client.query(
        `INSERT INTO ${tables.conversations} (storage_id, id, owner_conversation_id, owner_task_id, record)
          SELECT $1, * FROM unnest($2::bigint[], $3::bigint[], $4::bigint[], $5::text[])`,
        [storageId, ...columns(conversations, 4)],
      );
    }
    const identity = this.#rootIdentity;
    if (
      identity !== undefined &&
      conversations.some(([id]) => id === ROOT_CONVERSATION_ID)
    ) {
      await client.query(
        `UPDATE ${tables.storages} SET conversation_id = $2, actor_key = $3, web_id = $4 WHERE storage_id = $1`,
        [storageId, identity.conversationId, identity.actorKey, identity.webId],
      );
    }
    if (entries.length > 0) {
      await client.query(
        `INSERT INTO ${tables.entries} (storage_id, id, conversation_id, head, kind, by_task_id, is_send, is_comment,
            has_version_load, is_ledger_commit, record, commit_seq)
          SELECT $1, *, $12 FROM unnest($2::bigint[], $3::bigint[], $4::bigint[], $5::text[], $6::bigint[],
            $7::boolean[], $8::boolean[], $9::boolean[], $10::boolean[], $11::text[])`,
        [storageId, ...columns(entries, 10), seq],
      );
    }
    if (tasks.size > 0) {
      await client.query(
        `INSERT INTO ${tables.tasks} (storage_id, id, conversation_id, kind, status, abort_requested, background,
            assistant_id, record)
          SELECT $1, * FROM unnest($2::bigint[], $3::bigint[], $4::text[], $5::text[], $6::boolean[], $7::boolean[],
            $8::bigint[], $9::text[])
          ON CONFLICT (storage_id, id) DO UPDATE SET conversation_id = excluded.conversation_id, kind = excluded.kind,
            status = excluded.status, abort_requested = excluded.abort_requested, background = excluded.background,
            assistant_id = excluded.assistant_id, record = excluded.record`,
        [storageId, ...columns([...tasks.values()], 8)],
      );
    }
    if (submissions.size > 0) {
      await client.query(
        `INSERT INTO ${tables.submissions} (storage_id, id, conversation_id, request_id, type, status, answer_id, record)
          SELECT $1, * FROM unnest($2::bigint[], $3::bigint[], $4::text[], $5::text[], $6::text[], $7::bigint[], $8::text[])
          ON CONFLICT (storage_id, id) DO UPDATE SET conversation_id = excluded.conversation_id,
            request_id = excluded.request_id, type = excluded.type, status = excluded.status,
            answer_id = excluded.answer_id, record = excluded.record`,
        [storageId, ...columns([...submissions.values()], 7)],
      );
    }
    if (documents.length > 0) {
      const rows = documents.map((record) => {
        const parts = addressParts(record);
        return [
          record.id,
          parts.kind,
          parts.family,
          parts.keyValue,
          parts.scopeKind,
          parts.ownerId,
          record.createdAt,
          record.retiredAt ?? null,
          encodeJson(record),
        ] as const;
      });
      // A created document is inserted, a stored one retired: one upsert writes both.
      await client.query(
        `INSERT INTO ${tables.documents}
            (storage_id, id, kind, family, key_value, scope_kind, owner_id, created_at, retired_at, record)
          SELECT $1, * FROM unnest($2::bigint[], $3::text[], $4::boolean[], $5::text[], $6::text[], $7::bigint[],
            $8::bigint[], $9::bigint[], $10::text[])
          ON CONFLICT (storage_id, id) DO UPDATE SET retired_at = excluded.retired_at, record = excluded.record`,
        [storageId, ...columns(rows, 9)],
      );
    }
    if (cleared.size > 0) {
      await client.query(
        `DELETE FROM ${tables.documentRevisions} WHERE storage_id = $1 AND document_id = ANY($2::bigint[])`,
        [storageId, [...cleared]],
      );
    }
    if (revisions.size > 0) {
      await client.query(
        `INSERT INTO ${tables.documentRevisions} (storage_id, document_id, kind, version, content, seq)
          SELECT $1, *, $6 FROM unnest($2::bigint[], $3::text[], $4::bigint[], $5::text[])`,
        [storageId, ...columns([...revisions.values()], 4), seq],
      );
    }
  }

  /**
   * A fresh ID from the local watermark, without a database round trip. Rejects `PostgresStorageFenced` once a commit or
   * a read of the token found the fence; before that, a storage whose key a later open took returns a candidate it can
   * never store.
   */
  async mintId<I extends Id<string>>(): Promise<I> {
    this.#assertOwned();
    if (!Number.isSafeInteger(this.#nextId)) {
      throw new Error("ID space is exhausted");
    }
    return idFromNumber<I>(this.#nextId++);
  }

  conversation(
    id: ConversationId,
    context: Context,
  ): Promise<ConversationRecord | undefined> {
    return this.#read(context, () =>
      this.#readRecord<ConversationRecord>(this.#tables.conversations, id),
    );
  }

  scanConversations(
    query: ConversationQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<ConversationRecord, Cursor>> {
    return this.#read(context, async () => {
      const start = scanStart(query.order, cursor, "ascending");
      const params: unknown[] = [this.#storageId];
      const scan = scanSql(params, start);
      const clauses = ["storage_id = $1", scan.clause];
      if (query.ownerConversationId !== undefined) {
        clauses.push(
          `owner_conversation_id = ${bind(params, query.ownerConversationId)}`,
        );
      }
      if (query.ownerTaskId !== undefined) {
        clauses.push(`owner_task_id = ${bind(params, query.ownerTaskId)}`);
      }
      const rows = await all<{ record: string }>(
        this.#pool,
        `SELECT record FROM ${this.#tables.conversations} WHERE ${clauses.join(" AND ")}
          ORDER BY id ${scan.direction} LIMIT ${bind(params, limit + 1)}`,
        params,
      );
      return page(
        rows.map((row) => parseJson<ConversationRecord>(row.record)),
        limit,
        start.order,
      );
    });
  }

  entry(id: EntryId, context: Context): Promise<StoredEntry | undefined>;
  entry(
    conversationId: ConversationId,
    id: EntryId,
    context: Context,
  ): Promise<StoredEntry | undefined>;
  entry(
    idOrConversationId: EntryId | ConversationId,
    idOrContext: EntryId | Context,
    context?: Context,
  ): Promise<StoredEntry | undefined> {
    const readContext =
      context ?? (typeof idOrContext === "number" ? undefined : idOrContext);
    return this.#read(readContext, () =>
      this.#readEntry(idOrConversationId, idOrContext, context),
    );
  }

  async #readEntry(
    idOrConversationId: number,
    idOrContext: number | Context,
    context: Context | undefined,
  ): Promise<StoredEntry | undefined> {
    const id =
      context === undefined
        ? idOrConversationId
        : typeof idOrContext === "number"
          ? idOrContext
          : undefined;
    if (id === undefined) {
      throw new StorageRequestError("Storage.entry() requires an entry ID");
    }
    let conversation: ConversationRecord | undefined;
    if (context !== undefined) {
      conversation = await this.#requireConversation(
        idFromNumber(idOrConversationId),
      );
    }
    const row = await get<{ record: string; commit_seq: string }>(
      this.#pool,
      `SELECT record, commit_seq FROM ${this.#tables.entries} WHERE storage_id = $1 AND id = $2`,
      [this.#storageId, id],
    );
    if (row === undefined) {
      return undefined;
    }
    const entry = parseJson<EntryRecord>(row.record);
    if (conversation !== undefined) {
      let upperEntryId = Number.POSITIVE_INFINITY;
      while (conversation.id !== entry.conversationId) {
        if (conversation.parent === undefined) {
          return undefined;
        }
        upperEntryId = Math.min(upperEntryId, conversation.parent.at);
        conversation = await this.#knownConversation(
          conversation.parent.conversationId,
        );
      }
      if (entry.id > upperEntryId) {
        return undefined;
      }
    }
    return { entry, commitSeq: seqFromNumber(Number(row.commit_seq)) };
  }

  findLatestHeadMarker(
    conversationId: ConversationId,
    atOrBeforeEntryId: EntryId | undefined,
    context: Context,
  ): Promise<HeadMarker | undefined> {
    return this.#read(context, async () => {
      let conversation = await this.#requireConversation(conversationId);
      let upper: number | undefined = atOrBeforeEntryId;
      for (;;) {
        const params: unknown[] = [this.#storageId, conversation.id];
        const below =
          upper === undefined ? "" : `AND id <= ${bind(params, upper)}`;
        const row = await get<{ record: string }>(
          this.#pool,
          `SELECT record FROM ${this.#tables.entries}
            WHERE storage_id = $1 AND conversation_id = $2 AND head IS NOT NULL ${below}
            ORDER BY id DESC LIMIT 1`,
          params,
        );
        if (row !== undefined) {
          return parseJson<HeadMarker>(row.record);
        }
        if (conversation.parent === undefined) {
          return undefined;
        }
        upper =
          upper === undefined
            ? conversation.parent.at
            : Math.min(upper, conversation.parent.at);
        conversation = await this.#knownConversation(
          conversation.parent.conversationId,
        );
      }
    });
  }

  scanEntries(
    query: EntryQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<EntryRecord, Cursor>> {
    return this.#read(context, async () => {
      const { order, after } = scanStart(query.order, cursor, "descending");
      return order === "ascending"
        ? this.#readEntriesAscending(query, limit, after)
        : this.#readEntriesDescending(query, limit, after);
    });
  }

  /** One conversation's entries within inclusive bounds, in `direction`, at most `limit`. */
  #entriesOf(
    conversationId: number,
    lower: number | undefined,
    upper: number | undefined,
    direction: "ASC" | "DESC",
    limit: number,
  ) {
    const params: unknown[] = [this.#storageId, conversationId];
    const clauses = ["storage_id = $1", "conversation_id = $2"];
    if (lower !== undefined) {
      clauses.push(`id >= ${bind(params, lower)}`);
    }
    if (upper !== undefined) {
      clauses.push(`id <= ${bind(params, upper)}`);
    }
    return all<{ record: string }>(
      this.#pool,
      `SELECT record FROM ${this.#tables.entries} WHERE ${clauses.join(" AND ")}
        ORDER BY id ${direction} LIMIT ${bind(params, limit)}`,
      params,
    );
  }

  /** Newest first: the conversation's own entries, then each ancestor's up to its fork point. */
  async #readEntriesDescending(
    query: EntryQuery,
    limit: number,
    after: number | undefined,
  ) {
    let conversation = await this.#requireConversation(query.conversationId);
    let upper: number | undefined = query.maxEntryId;
    if (after !== undefined) {
      upper = Math.min(upper ?? Number.MAX_SAFE_INTEGER, after - 1);
    }
    const values: EntryRecord[] = [];
    for (;;) {
      const rows = await this.#entriesOf(
        conversation.id,
        query.minEntryId,
        upper,
        "DESC",
        limit + 1 - values.length,
      );
      for (const row of rows) {
        values.push(parseJson<EntryRecord>(row.record));
      }
      if (values.length > limit || conversation.parent === undefined) {
        break;
      }
      upper =
        upper === undefined
          ? conversation.parent.at
          : Math.min(upper, conversation.parent.at);
      if (query.minEntryId !== undefined && upper < query.minEntryId) {
        break;
      }
      conversation = await this.#knownConversation(
        conversation.parent.conversationId,
      );
    }
    return page(values, limit, "descending");
  }

  /** Oldest first: the fork chain's segments from the root conversation forward, each up to its fork point. */
  async #readEntriesAscending(
    query: EntryQuery,
    limit: number,
    after: number | undefined,
  ) {
    const segments: { conversationId: number; upper: number | undefined }[] =
      [];
    let conversation = await this.#requireConversation(query.conversationId);
    let upper: number | undefined = query.maxEntryId;
    for (;;) {
      segments.push({ conversationId: conversation.id, upper });
      if (conversation.parent === undefined) {
        break;
      }
      upper =
        upper === undefined
          ? conversation.parent.at
          : Math.min(upper, conversation.parent.at);
      if (query.minEntryId !== undefined && upper < query.minEntryId) {
        break;
      }
      conversation = await this.#knownConversation(
        conversation.parent.conversationId,
      );
    }
    let lower: number | undefined = query.minEntryId;
    if (after !== undefined) {
      lower = Math.max(lower ?? after + 1, after + 1);
    }
    const values: EntryRecord[] = [];
    for (const segment of segments.reverse()) {
      const rows = await this.#entriesOf(
        segment.conversationId,
        lower,
        segment.upper,
        "ASC",
        limit + 1 - values.length,
      );
      for (const row of rows) {
        values.push(parseJson<EntryRecord>(row.record));
      }
      if (values.length > limit) {
        break;
      }
    }
    return page(values, limit, "ascending");
  }

  task(id: TaskId, context: Context): Promise<StoredTask | undefined> {
    return this.#read(context, () =>
      this.#readRecord<StoredTask>(this.#tables.tasks, id),
    );
  }

  scanTasks(
    query: TaskQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<StoredTask, Cursor>> {
    return this.#read(context, () =>
      this.#scanTable<StoredTask>(
        this.#tables.tasks,
        [
          ["conversation_id", query.conversationId],
          ["kind", query.kind],
          ["status", query.status],
          ["abort_requested", query.abortRequested],
          ["background", query.background],
        ],
        query.order,
        limit,
        cursor,
      ),
    );
  }

  submission(
    id: SubmissionId,
    context: Context,
  ): Promise<SubmissionRecord | undefined> {
    return this.#read(context, () =>
      this.#readRecord<SubmissionRecord>(this.#tables.submissions, id),
    );
  }

  scanSubmissions(
    query: SubmissionQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<SubmissionRecord, Cursor>> {
    return this.#read(context, () =>
      this.#scanTable<SubmissionRecord>(
        this.#tables.submissions,
        [
          ["conversation_id", query.conversationId],
          ["status", query.status],
        ],
        query.order,
        limit,
        cursor,
      ),
    );
  }

  submissionByRequest(
    conversationId: ConversationId,
    requestId: string,
    context: Context,
  ): Promise<SubmissionRecord | undefined> {
    return this.#read(context, () =>
      submissionByRequestOn(
        this.#pool,
        this.#tables,
        this.#storageId,
        conversationId,
        requestId,
      ),
    );
  }

  /**
   * Whether `ownerToken`, read from the storage's row, is the one this storage's writable open stamped: when it is not,
   * another open took the storage and this one can no longer commit.
   */
  holdsOwnerToken(ownerToken: string): boolean {
    return ownerToken === this.#ownerToken;
  }

  /**
   * The `retain`-th newest terminal (`done` or `unanswered`) submission ID of `conversationId`, or `undefined` when
   * fewer than `retain` terminal submissions exist. Not a Pi Durable `Storage` method: the host calls it directly.
   */
  terminalSubmissionCutoff(
    conversationId: ConversationId,
    retain: number,
    context: Context,
  ): Promise<SubmissionId | undefined> {
    return this.#read(context, async () => {
      const row = await get<{ id: string }>(
        this.#pool,
        `SELECT id FROM ${this.#tables.submissions}
          WHERE storage_id = $1 AND conversation_id = $2
            AND type = 'input' AND status IN ('done', 'unanswered')
          ORDER BY id DESC OFFSET $3 LIMIT 1`,
        [this.#storageId, conversationId, Math.max(0, retain - 1)],
      );
      return row === undefined
        ? undefined
        : idFromNumber<SubmissionId>(Number(row.id));
    });
  }

  /**
   * Confirm, from the storage's row, that this storage still holds the owner token its writable open stamped: what a
   * decision its writer made from memory, storing nothing, rests on. When another open took the storage it rejects
   * `PostgresStorageFenced`, and the storage refuses to write from then on, as after a fenced commit. Not a Pi Durable
   * `Storage` method: the host calls it directly.
   */
  confirmOwnerToken(context: Context): Promise<void> {
    this.#assertOwned();
    return this.#read(context, () => this.#checkOwnerToken(this.#pool));
  }

  /** Reads the storage's owner token through `executor`; rejects `PostgresStorageFenced` unless it is this storage's. */
  async #checkOwnerToken(executor: Executor): Promise<void> {
    const storage = await get<{ owner_token: string }>(
      executor,
      `SELECT owner_token FROM ${this.#tables.storages} WHERE storage_id = $1`,
      [this.#storageId],
    );
    if (storage?.owner_token !== this.#ownerToken) {
      this.#fenced ??= new PostgresStorageFenced(this.key);
      throw this.#fenced;
    }
  }

  /**
   * As this storage's writer, in one read-only snapshot: the submission of `conversationId` with `requestId`, and, when
   * it is `done`, every `done` submission of the conversation its answer entry settled, itself included, in ID order.
   * The same snapshot confirms this storage still holds its owner token, so the answer is never one a writer that lost
   * the storage reads from its own memory; when another open took it, it rejects `PostgresStorageFenced` and the
   * storage refuses to write from then on, as after a fenced commit. Not a Pi Durable `Storage` method: the host calls
   * it directly.
   */
  ownedSubmissionByRequest(
    conversationId: ConversationId,
    requestId: string,
    context: Context,
  ): Promise<
    | {
        readonly submission: SubmissionRecord;
        readonly sharingAnswer: readonly SubmissionRecord[];
      }
    | undefined
  > {
    this.#assertOwned();
    return this.#read(context, () =>
      inTransaction(
        this.#pool,
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
        async (client) => {
          await this.#checkOwnerToken(client);
          const submission = await submissionByRequestOn(
            client,
            this.#tables,
            this.#storageId,
            conversationId,
            requestId,
          );
          if (submission === undefined) {
            return undefined;
          }
          if (submission.status !== "done" || submission.answer === undefined) {
            return { submission, sharingAnswer: [] };
          }
          return {
            submission,
            sharingAnswer: await doneSubmissionsAnsweringOn(
              client,
              this.#tables,
              this.#storageId,
              conversationId,
              [submission.answer],
            ),
          };
        },
      ),
    );
  }

  findDocument(
    address: DocumentAddress,
    at: DocumentPoint,
    context: Context,
  ): Promise<DocumentRecord | undefined> {
    return this.#read(context, async () => {
      const row = await findDocumentRowOn<{ record: string }>(
        this.#pool,
        this.#tables,
        this.#storageId,
        address,
        at,
        "record",
      );
      return row === undefined
        ? undefined
        : parseJson<DocumentRecord>(row.record);
    });
  }

  document(
    id: DocumentId,
    at: DocumentPoint,
    context: Context,
  ): Promise<StoredDocument | undefined> {
    // The record and revision queries must observe one committed state; a commit between them can replace the base.
    return this.#read(context, () =>
      inTransaction(
        this.#pool,
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
        (client) =>
          materializeDocument(client, this.#tables, this.#storageId, id, at),
      ),
    );
  }

  scanDocuments(
    query: DocumentQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<DocumentRecord, Cursor>> {
    return this.#read(context, async () => {
      const after = cursor?.after;
      if (
        cursor !== undefined &&
        (typeof after !== "number" || !Number.isSafeInteger(after))
      ) {
        throw new StorageRequestError("Invalid storage cursor");
      }
      const scope = scopeColumns(query.scope);
      const params: unknown[] = [this.#storageId];
      const clauses = [
        "storage_id = $1",
        `scope_kind = ${bind(params, scope.scopeKind)}`,
        `owner_id = ${bind(params, scope.ownerId)}`,
        `id > ${bind(params, after ?? -1)}`,
        aliveSql(params, query.at),
      ];
      if (query.kind !== undefined) {
        clauses.push(`kind = ${bind(params, query.kind)}`);
      }
      const rows = await all<{ record: string }>(
        this.#pool,
        `SELECT record FROM ${this.#tables.documents} WHERE ${clauses.join(" AND ")}
          ORDER BY id LIMIT ${bind(params, limit + 1)}`,
        params,
      );
      return page(
        rows.map((row) => parseJson<DocumentRecord>(row.record)),
        limit,
        "ascending",
      );
    });
  }

  /**
   * Run `read`, a snapshot read of this storage on a client of its own, tracked under `close()`'s drain. Aborting
   * `context` rejects the caller promptly while `close()` still awaits the physical query unwind, `ROLLBACK`, and PG
   * client release.
   */
  trackSnapshot<T>(
    read: (
      source: PostgresStorageOptions & {
        readonly signal: AbortSignal | undefined;
      },
    ) => Promise<T>,
    context: Context,
  ): Promise<T> {
    const reading = this.#admit(() =>
      read({
        pool: this.#pool,
        schema: this.#schema,
        key: this.key,
        signal: context.abortSignal,
      }),
    );
    reading.catch(() => {
      // After an abort, `awaitWithContext` rejects the caller; ignore any later rollback rejection here.
    });
    return awaitWithContext(reading, context);
  }

  /** Refuse new calls, then wait for the calls underway. The pool stays open: it is the caller's. */
  close(_context: Context): Promise<void> {
    if (this.#closing === undefined) {
      this.#closed = true;
      this.#closing =
        this.#admitted === 0
          ? Promise.resolve()
          : new Promise((resolve) => {
              this.#drained = resolve;
            });
    }
    return this.#closing;
  }

  #assertOpen() {
    if (this.#closed) {
      throw new Error(`Postgres storage ${JSON.stringify(this.key)} is closed`);
    }
  }

  #assertOwned() {
    this.#assertOpen();
    if (this.#fenced !== undefined) {
      throw this.#fenced;
    }
  }

  /** Count a call underway, so `close()` waits for it. */
  async #admit<T>(operation: () => Promise<T>): Promise<T> {
    this.#assertOpen();
    this.#admitted++;
    try {
      return await operation();
    } finally {
      if (--this.#admitted === 0) {
        this.#drained?.();
      }
    }
  }

  /**
   * A read: admitted, retried on transient failures, and given up once `context` is aborted, which rejects only this
   * read while its query finishes in the background.
   */
  #read<T>(context: Context | undefined, read: () => Promise<T>): Promise<T> {
    const reading = this.#admit(() =>
      retrying(read, isTransientPostgresFailure, context),
    );
    return context === undefined ? reading : awaitWithContext(reading, context);
  }

  async #readRecord<T>(table: string, id: number): Promise<T | undefined> {
    const row = await get<{ record: string }>(
      this.#pool,
      `SELECT record FROM ${table} WHERE storage_id = $1 AND id = $2`,
      [this.#storageId, id],
    );
    return row === undefined ? undefined : parseJson<T>(row.record);
  }

  async #scanTable<T extends { readonly id: number }>(
    table: string,
    filters: readonly (readonly [string, unknown])[],
    order: unknown,
    limit: number,
    cursor: Cursor | undefined,
  ): Promise<Page<T, Cursor>> {
    const start = scanStart(order, cursor, "ascending");
    const params: unknown[] = [this.#storageId];
    const scan = scanSql(params, start);
    const clauses = ["storage_id = $1", scan.clause];
    for (const [column, value] of filters) {
      if (value !== undefined) {
        clauses.push(`${column} = ${bind(params, value)}`);
      }
    }
    const rows = await all<{ record: string }>(
      this.#pool,
      `SELECT record FROM ${table} WHERE ${clauses.join(" AND ")}
        ORDER BY id ${scan.direction} LIMIT ${bind(params, limit + 1)}`,
      params,
    );
    return page(
      rows.map((row) => parseJson<T>(row.record)),
      limit,
      start.order,
    );
  }

  async #requireConversation(id: ConversationId): Promise<ConversationRecord> {
    const conversation = await this.#readRecord<ConversationRecord>(
      this.#tables.conversations,
      id,
    );
    if (conversation === undefined) {
      throw new StorageRequestError(`Unknown conversation: ${id}`);
    }
    return conversation;
  }

  /** An ancestor a stored conversation names: its absence is a broken storage, not an invalid request. */
  async #knownConversation(id: ConversationId): Promise<ConversationRecord> {
    const conversation = await this.#readRecord<ConversationRecord>(
      this.#tables.conversations,
      id,
    );
    if (conversation === undefined) {
      throw new Error(`Conversation ${id} is missing from its fork chain`);
    }
    return conversation;
  }
}
