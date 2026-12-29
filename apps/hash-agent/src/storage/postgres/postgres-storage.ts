/**
 * Pi Durable 1.10.0's `Storage` over the app's PostgreSQL schema (`postgres-migrations.ts`): every storage shares the
 * schema's tables, its own rows scoped by the `storage_id` of its `storages` row, which every statement here names.
 * The ID and sequence bookkeeping and the document rules follow Pi Durable's own SQLite storage
 * (`dist/storage/sqlite/{storage,commit}.js`); where this one differs, the comment says why.
 *
 * - **No DDL.** The storage only reads and writes rows of a schema `migrate` created, so it needs no privilege beyond
 *   `SELECT`, `INSERT`, `UPDATE` and `DELETE` on those tables. The caller owns the `pg` pool: `close()` leaves it open.
 * - **One writer per storage.** `openPostgresStorage` stamps the storage row with a fresh `owner_token`, in a
 *   transaction that waits out a commit holding the row. Each commit locks that row and compares the token before it
 *   writes anything, so a storage whose key a later open took can no longer write: its first commit after the open
 *   fails `PostgresStorageFenced`, and from then on it refuses to commit or mint. `mintId` asks the database nothing:
 *   until a commit finds the fence it returns a local candidate, which no commit of this storage can store. A commit
 *   raises the local ID watermark past every ID its batches claim before its `COMMIT` is sent, so no mint, from a
 *   receipt or after an unknown outcome, returns an ID it stored. `readPostgresSnapshot` reads an existing storage
 *   without creating, claiming or writing anything.
 * - **Records stay JSON text** (`JSON.stringify` and `JSON.parse`), so values holding escaped NUL or lone surrogates
 *   round-trip, and every read returns a fresh object. The indexed strings (task `kind`, submission `request_id`,
 *   document `kind` and key) are plain text, compared exactly: the Session admits only well-formed text without NUL
 *   there. Pi Durable does not bound their length, so the indexes over them key a hash of the text (`hashTextKey`), and
 *   every lookup compares the text as well. No query decodes a record with PostgreSQL's `json` operators, which refuse
 *   those escapes: `entries` indexes `kind` and `by_task_id`, `tasks` indexes `assistant_id`, and `submissions` indexes
 *   `answer_id`, while record payloads are parsed in Node.
 * - **Failures.** Pi Durable fails the Session on any error a method throws, except an invalid read request
 *   (`StorageRequestError`) and a read whose context was aborted. So the storage retries a transient failure of the
 *   connection itself, for up to `transientRetryMs`: any read, and a commit only while its `COMMIT` was not yet sent,
 *   since PostgreSQL rolls back a transaction it never got a `COMMIT` for. A commit that fails once `COMMIT` was sent
 *   rejects, its outcome unknown, and is never retried.
 *
 * Derived from MIT-licensed Pi Durable; see `NOTICE.md` at the app root for its copyright and permission notice.
 */
/* oxlint-disable eslint/no-await-in-loop -- A transaction's statements run in order on one client, a fork walk needs each parent before the next, and a retry follows the attempt before it. */
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

import { awaitWithContext, type Context } from "@earendil-works/chord/context";
import { apply } from "@earendil-works/chord/delta";
import {
  AssistantEntry,
  type CommitResult,
  type ConversationDocToken,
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
  type JsonObject,
  type Page,
  type ScanOrder,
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
  ToolResultEntry,
} from "@earendil-works/pi-durable";

import {
  hashTextKey,
  postgresTables,
  type PostgresTables,
  submissionAnswerId,
  taskAssistantId,
} from "./postgres-migrations.ts";

import type { Pool, PoolClient, QueryResultRow } from "pg";

type StoredTask = NonNullable<Awaited<ReturnType<Storage["task"]>>>;
type StoredEntry = NonNullable<Awaited<ReturnType<Storage["entry"]>>>;
type HeadMarker = NonNullable<
  Awaited<ReturnType<Storage["findLatestHeadMarker"]>>
>;
type RecordType = "conversation" | "entry" | "task" | "submission" | "document";
type Executor = Pick<PoolClient, "query">;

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
  /** How long an operation keeps retrying after its first transient failure; `defaultTransientRetryMs` when absent. */
  readonly transientRetryMs?: number;
};

/**
 * How long an operation keeps starting attempts after its first transient failure. A retry holds the Session's line,
 * so the window is short: long enough to ride out a dropped connection or a failover, short enough that an outage
 * fails the Session, which the host reopens.
 */
export const defaultTransientRetryMs = 5_000;
const firstRetryDelayMs = 50;
const maxRetryDelayMs = 500;

const idFromNumber = <I extends Id<string>>(value: number) => value as I;
const seqFromNumber = (value: number) => value as Seq;
const parseJson = <T>(value: string) => JSON.parse(value) as T;
const encodeJson = (value: unknown) => JSON.stringify(value);

// --- Transient failures -------------------------------------------------------------------------------------------

const socketErrorCodes = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
]);
const brokenConnectionMessages = new Set([
  "Connection terminated unexpectedly",
  "Connection terminated",
  "Client has encountered a connection error and is not queryable",
  "timeout exceeded when trying to connect",
]);
/** Server shutdown, crash or start (`57P01`–`57P03`), too many connections, serialization failure and deadlock. */
const transientSqlStates = new Set([
  "57P01",
  "57P02",
  "57P03",
  "53300",
  "40001",
  "40P01",
]);

/**
 * Whether `error` is a failure of the connection or of a transaction PostgreSQL rolled back as a whole, rather than of
 * the work: a pool that gave no connection in time, a broken socket, an ended session (SQLSTATE class `08` and the
 * codes above). Retrying such a failure is safe wherever it came before `COMMIT` was sent. Nothing else is transient:
 * a statement PostgreSQL rejected, a privilege, the fence, an invalid request.
 */
const isTransientPostgresFailure = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  if (brokenConnectionMessages.has(error.message)) {
    return true;
  }
  const code = (error as { code?: unknown }).code;
  return (
    typeof code === "string" &&
    (socketErrorCodes.has(code) ||
      transientSqlStates.has(code) ||
      code.startsWith("08"))
  );
};

/**
 * Whether PostgreSQL itself answered `COMMIT` with an error, which rolls the transaction back. A session it ended is
 * `FATAL`, and class `08` and `40003` say the outcome is unknown.
 */
const isRefusedCommit = (error: unknown): boolean => {
  const { severity, code } = error as { severity?: string; code?: string };
  return (
    severity === "ERROR" && code !== "40003" && code?.startsWith("08") === false
  );
};

/** A checked-out client's connection error also rejects its pending query; unheard, it would crash the process. */
const ignoreClientError = () => {};

/**
 * A client of `pool` once one is free, unless `signal` aborts first. `pg` cannot withdraw a waiting checkout: after the
 * abort, the client it eventually hands over is released at once, unused, and the caller is not kept waiting for it.
 */
const checkout = async (
  pool: Pool,
  signal: AbortSignal | undefined,
): Promise<PoolClient> => {
  signal?.throwIfAborted();
  const connecting = pool.connect();
  if (signal === undefined) {
    return connecting;
  }
  return new Promise<PoolClient>((resolve, reject) => {
    const onAbort = () => {
      connecting.then(
        (client) => {
          client.release();
        },
        () => {
          // No client to release.
        },
      );
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    connecting.then(
      (client) => {
        signal.removeEventListener("abort", onAbort);
        resolve(client);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
};

/**
 * Run `run` in one transaction on a client of `pool`. `onCommit` runs as `COMMIT` is about to be sent: from then on a
 * rejection leaves the outcome unknown. A client whose `ROLLBACK` fails is destroyed rather than returned to the pool.
 * `signal` ends a checkout still waited for (`checkout`).
 */
const inTransaction = async <T>(
  pool: Pool,
  begin: string,
  run: (client: PoolClient) => Promise<T>,
  onCommit: () => void = () => {},
  signal?: AbortSignal,
): Promise<T> => {
  const client = await checkout(pool, signal);
  client.on("error", ignoreClientError);
  const release = (destroy: boolean) => {
    client.removeListener("error", ignoreClientError);
    client.release(destroy);
  };
  try {
    await client.query(begin);
    const result = await run(client);
    onCommit();
    await client.query("COMMIT");
    release(false);
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
      release(false);
    } catch {
      release(true);
    }
    throw error;
  }
};

// --- Rows and queries ---------------------------------------------------------------------------------------------

const all = async <Row extends QueryResultRow>(
  executor: Executor,
  sql: string,
  params: unknown[],
): Promise<Row[]> => (await executor.query<Row>(sql, params)).rows;

const get = async <Row extends QueryResultRow>(
  executor: Executor,
  sql: string,
  params: unknown[],
): Promise<Row | undefined> => (await all<Row>(executor, sql, params))[0];

/** Push one parameter and return its `$n` placeholder. */
const bind = (params: unknown[], value: unknown) => {
  params.push(value);
  return `$${params.length}`;
};

type ScanStart = { order: ScanOrder; after: number | undefined };

/**
 * A scan's order and position. A cursor continues in the order it was created with, whether the query repeats that
 * order or omits it; a different `order`, or a malformed cursor, is an invalid request.
 */
const scanStart = (
  requested: unknown,
  cursor: Cursor | undefined,
  fallback: ScanOrder,
): ScanStart => {
  if (
    requested !== undefined &&
    requested !== "ascending" &&
    requested !== "descending"
  ) {
    throw new StorageRequestError(
      `Invalid scan order: ${JSON.stringify(requested)}`,
    );
  }
  if (cursor === undefined) {
    return { order: requested ?? fallback, after: undefined };
  }
  const { after, order: stored } = cursor;
  if (typeof after !== "number" || !Number.isSafeInteger(after)) {
    throw new StorageRequestError("Invalid storage cursor");
  }
  if (
    stored !== undefined &&
    stored !== "ascending" &&
    stored !== "descending"
  ) {
    throw new StorageRequestError("Invalid storage cursor");
  }
  const order = stored ?? fallback;
  if (requested !== undefined && requested !== order) {
    throw new StorageRequestError(
      `The cursor continues a ${order} scan; the query asks for ${requested}`,
    );
  }
  return { order, after };
};

const page = <T extends { readonly id: number }>(
  values: readonly T[],
  limit: number,
  order: ScanOrder,
): Page<T, Cursor> => {
  const items = values.slice(0, limit);
  const last = items.at(-1);
  if (values.length <= limit || last === undefined) {
    return { items };
  }
  return { items, next: { after: last.id, order } };
};

/** The ID condition and `ORDER BY` direction of a table scan. */
const scanSql = (params: unknown[], start: ScanStart, column = "id") => {
  const direction = start.order === "ascending" ? "ASC" : "DESC";
  // Without a cursor no bound: a sentinel would be an ID itself, and `MAX_SAFE_INTEGER` may be stored.
  if (start.after === undefined) {
    return { clause: "true", direction };
  }
  const after = bind(params, start.after);
  return {
    clause:
      start.order === "ascending"
        ? `${column} > ${after}`
        : `${column} < ${after}`,
    direction,
  };
};

// --- Documents ----------------------------------------------------------------------------------------------------

type DocumentAction = {
  create?: DocumentCreate;
  content?: DocumentContent;
  copy?: DocumentCopySource;
  retire: boolean;
};

const scopeColumns = (scope: DocumentRecord["scope"]) => {
  switch (scope.kind) {
    case "session":
      return { scopeKind: "session", ownerId: 0 };
    case "conversation":
      return { scopeKind: "conversation", ownerId: scope.conversationId };
    case "task":
      return { scopeKind: "task", ownerId: scope.taskId };
  }
};

/** A document address's columns, as `documents` stores and indexes them. */
const addressParts = (address: DocumentAddress) => ({
  kind: address.kind,
  ...scopeColumns(address.scope),
  family: address.key !== undefined,
  keyValue: address.key ?? "",
});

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

/** `WHERE` conditions selecting one logical document address. */
const addressSql = (params: unknown[], address: DocumentAddress) => {
  const parts = addressParts(address);
  const kind = bind(params, parts.kind);
  const keyValue = bind(params, parts.keyValue);
  // The hashes select through `documents_by_address_hash`; the text itself decides.
  return [
    `${hashTextKey("kind")} = ${hashTextKey(`${kind}::text`)}`,
    `kind = ${kind}`,
    `scope_kind = ${bind(params, parts.scopeKind)}`,
    `owner_id = ${bind(params, parts.ownerId)}`,
    `family = ${bind(params, parts.family)}`,
    `${hashTextKey("key_value")} = ${hashTextKey(`${keyValue}::text`)}`,
    `key_value = ${keyValue}`,
  ].join(" AND ");
};

/** `WHERE` conditions selecting incarnations alive at one point. */
const aliveSql = (params: unknown[], at: DocumentPoint) => {
  if (at === "current") {
    return "retired_at IS NULL";
  }
  const point = bind(params, at);
  return `created_at <= ${point} AND (retired_at IS NULL OR retired_at > ${point})`;
};

const isAliveAt = (record: DocumentRecord, at: DocumentPoint) =>
  at === "current"
    ? record.retiredAt === undefined
    : record.createdAt <= at &&
      (record.retiredAt === undefined || at < record.retiredAt);

/** Whether a document keeps only its current state: its revisions go at each new base and at retirement. */
const isCurrentOnly = (record: DocumentRecord | DocumentCreate) =>
  record.scope.kind !== "conversation" || record.history === "latest";

/**
 * Document `id` of the storage `storageId` as it was at `at`, materialized from its base and the deltas after it, all
 * read through `executor`: one transaction's client, so every revision read observes one committed state.
 */
const submissionByRequestOn = async (
  executor: Executor,
  tables: PostgresTables,
  storageId: string,
  conversationId: ConversationId,
  requestId: string,
): Promise<SubmissionRecord | undefined> => {
  const row = await get<{ record: string }>(
    executor,
    `SELECT record FROM ${tables.submissions}
      WHERE storage_id = $1 AND conversation_id = $2
        AND ${hashTextKey("request_id")} = ${hashTextKey("$3::text")} AND request_id = $3`,
    [storageId, conversationId, requestId],
  );
  return row === undefined
    ? undefined
    : parseJson<SubmissionRecord>(row.record);
};

const doneSubmissionsAnsweringOn = async (
  executor: Executor,
  tables: PostgresTables,
  storageId: string,
  conversationId: ConversationId,
  answers: readonly EntryId[],
): Promise<SubmissionRecord[]> =>
  answers.length === 0
    ? []
    : (
        await all<{ record: string }>(
          executor,
          `SELECT record FROM ${tables.submissions}
            WHERE storage_id = $1 AND conversation_id = $2 AND status = 'done'
              AND answer_id = ANY($3::bigint[])
            ORDER BY id`,
          [storageId, conversationId, answers],
        )
      ).map(({ record }) => parseJson<SubmissionRecord>(record));

const findDocumentRowOn = <Row extends QueryResultRow>(
  executor: Executor,
  tables: PostgresTables,
  storageId: string,
  address: DocumentAddress,
  at: DocumentPoint,
  column: "id" | "record",
): Promise<Row | undefined> => {
  const params: unknown[] = [storageId];
  return get<Row>(
    executor,
    `SELECT ${column} FROM ${tables.documents}
      WHERE storage_id = $1 AND ${addressSql(params, address)} AND ${aliveSql(params, at)}
      ORDER BY created_at DESC LIMIT 1`,
    params,
  );
};

const documentValue = <T extends JsonObject>(
  { definition }: ConversationDocToken<T>,
  stored: StoredDocument,
): Readonly<T> => {
  const { record, version, value } = stored;
  if (record.kind !== definition.kind) {
    throw new Error(
      `Document ${record.id} is a ${record.kind}, not a ${definition.kind}.`,
    );
  }
  if (version === definition.version) {
    return value as T;
  }
  if (version > definition.version || definition.migrate === undefined) {
    throw new Error(
      `Document ${record.id} (${record.kind}) is at version ${version}, which version ${definition.version} cannot read.`,
    );
  }
  return definition.migrate(value, version);
};

const materializeDocument = async (
  executor: Executor,
  tables: PostgresTables,
  storageId: string,
  id: DocumentId,
  at: DocumentPoint,
): Promise<StoredDocument | undefined> => {
  const row = await get<{ record: string }>(
    executor,
    `SELECT record FROM ${tables.documents} WHERE storage_id = $1 AND id = $2`,
    [storageId, id],
  );
  if (row === undefined) {
    return undefined;
  }
  const record = parseJson<DocumentRecord>(row.record);
  if (at !== "current" && isCurrentOnly(record)) {
    throw new StorageRequestError(
      `Document ${id} does not retain historical content`,
    );
  }
  if (!isAliveAt(record, at)) {
    return undefined;
  }
  const upper = at === "current" ? Number.MAX_SAFE_INTEGER : at;
  type Revision = {
    seq: string;
    kind: "base" | "delta";
    /** A `BIGINT`, which `pg` returns as text. */
    version: string;
    content: string;
  };
  const base = await get<Revision>(
    executor,
    `SELECT seq, kind, version, content FROM ${tables.documentRevisions}
      WHERE storage_id = $1 AND document_id = $2 AND kind = 'base' AND seq <= $3 ORDER BY seq DESC LIMIT 1`,
    [storageId, id, upper],
  );
  if (base === undefined) {
    throw new Error(`Document ${id} is missing a required base`);
  }
  let value = parseJson<JsonObject>(base.content);
  const tail = await all<Revision>(
    executor,
    `SELECT seq, kind, version, content FROM ${tables.documentRevisions}
      WHERE storage_id = $1 AND document_id = $2 AND seq > $3 AND seq <= $4 ORDER BY seq`,
    [storageId, id, base.seq, upper],
  );
  for (const revision of tail) {
    if (revision.kind !== "delta" || revision.version !== base.version) {
      throw new Error(
        `Document ${id} crosses a stored version boundary without a base`,
      );
    }
    value = apply(value, parseJson(revision.content));
  }
  return {
    record,
    version: Number(base.version),
    value,
    deltasSinceBase: tail.length,
  };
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
  const retryMs = options.transientRetryMs ?? defaultTransientRetryMs;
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
    retryMs,
    undefined,
  );
  if (opened === undefined) {
    throw new Error("Claiming the Postgres storage returned no row");
  }
  return new PostgresStorage(options, tables, opened, ownerToken, retryMs);
};

/**
 * Run `attempt` until it succeeds, or until it fails with an error `retryable` refuses, `retryMs` after its first
 * failure, or once `context` is aborted.
 */
const retrying = async <T>(
  attempt: () => Promise<T>,
  retryable: (error: unknown) => boolean,
  retryMs: number,
  context: Context | undefined,
): Promise<T> => {
  let deadline: number | undefined;
  for (let delayMs = firstRetryDelayMs; ;) {
    try {
      return await attempt();
    } catch (error) {
      deadline ??= performance.now() + retryMs;
      if (
        !retryable(error) ||
        performance.now() + delayMs > deadline ||
        context?.abortSignal?.aborted === true
      ) {
        throw error;
      }
      await sleep(delayMs);
      delayMs = Math.min(delayMs * 2, maxRetryDelayMs);
    }
  }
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
  readonly #retryMs: number;
  #nextId: number;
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
    retryMs: number,
  ) {
    this.key = options.key;
    this.#pool = options.pool;
    this.#schema = options.schema;
    this.#tables = tables;
    this.#storageId = opened.storage_id;
    this.#ownerToken = ownerToken;
    this.#retryMs = retryMs;
    this.#nextId = Number(opened.next_id);
  }

  /**
   * Commit `batches` in one transaction, each with its own seq. Each batch is checked against the state the earlier
   * ones left before it writes anything; the first one Durable's rules refuse ends the call, and the transaction commits
   * the ones before it. A database failure before `COMMIT` was sent rejects the call and rolls all of it back; one
   * while `COMMIT` is sent or its reply awaited rejects with the outcome unknown, the batches stored or not, and is
   * never retried. `receive` runs only once `COMMIT` returned.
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
        this.#retryMs,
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
        case "entry":
          entries.push([
            write.value.id,
            write.value.conversationId,
            write.value.head ?? null,
            write.value.kind,
            write.value.byTaskId ?? null,
            encodeJson(write.value),
          ]);
          break;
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
    if (entries.length > 0) {
      await client.query(
        `INSERT INTO ${tables.entries} (storage_id, id, conversation_id, head, kind, by_task_id, record, commit_seq)
          SELECT $1, *, $8 FROM unnest($2::bigint[], $3::bigint[], $4::bigint[], $5::text[], $6::bigint[], $7::text[])`,
        [storageId, ...columns(entries, 6), seq],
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
   * A fresh ID from the local watermark, without a database round trip. Rejects `PostgresStorageFenced` once a commit
   * found the fence; before that, a storage whose key a later open took returns a candidate it can never store.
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
   * fewer than `retain` terminal submissions exist. Used to prune withdrawn `QueuedInputsDoc` entries past the cohort.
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
   * Run `read` on one read-only repeatable-read snapshot of this storage, tracked under `close()`'s drain. Aborting
   * `context` rejects the caller promptly while `close()` still awaits the physical query unwind, `ROLLBACK`, and PG
   * client release.
   */
  readSnapshot<T>(
    read: (snapshot: PostgresSnapshot) => Promise<T>,
    context?: Context,
  ): Promise<T> {
    const reading = this.#admit(async () => {
      const result = await readPostgresSnapshot(
        {
          pool: this.#pool,
          schema: this.#schema,
          key: this.key,
          transientRetryMs: this.#retryMs,
          signal: context?.abortSignal,
        },
        read,
      );
      if (result.kind === "absent") {
        throw new Error(`No storage for ${JSON.stringify(this.key)}.`);
      }
      return result.value;
    });
    if (context === undefined) {
      return reading;
    }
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
      retrying(read, isTransientPostgresFailure, this.#retryMs, context),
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

// --- Snapshots ----------------------------------------------------------------------------------------------------

/** Keyset cursor for `PostgresSnapshot.completedToolResults`: descending `(assistantId, taskId)`. */
export type CompletedToolCursor = {
  readonly assistantId: EntryId;
  readonly taskId: TaskId;
};

/**
 * One storage's records as one read-only repeatable-read transaction sees them: every read observes the same committed
 * state, the one `seq` and `ownerToken` name. Its methods are valid only while `readPostgresSnapshot`'s `read` runs.
 */
export type PostgresSnapshot = {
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
   * For each answer ID in `answerIds`, all `pi.assistant` entries in its exchange (strictly after the latest `userKind`
   * entry `< answerId`, up to and including `answerId`) in ascending entry order, in one bounded CTE query.
   */
  exchangeAssistants(
    conversationId: ConversationId,
    userKind: string,
    answerIds: readonly EntryId[],
  ): Promise<ReadonlyMap<EntryId, readonly EntryRecord[]>>;
  /**
   * `conversationId`'s entries of one of `kinds` (strictly before `before` when given), oldest first, each paired
   * with its issuing task's `assistant_id` when present: one query, no pagination or `jsonb` record casts.
   */
  ledgerEntries(
    conversationId: ConversationId,
    kinds: readonly string[],
    before?: EntryId,
  ): Promise<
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
  /** All submissions of `conversationId`, oldest first, in one query. */
  submissions(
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

/**
 * Run `read` on one read-only repeatable-read snapshot of the storage `key`, on one client of the pool for the whole
 * transaction: `absent` when the storage has no row, which creates, claims or writes nothing. A transient failure
 * retries the whole transaction, `read` included, so `read` must only read.
 */
export const readPostgresSnapshot = async <T>(
  options: PostgresStorageOptions & {
    /**
     * Ends the read: a checkout still waited for is left (`checkout`), no statement starts after it, and a statement in
     * flight is let finish, then the transaction is rolled back and its client released before the read rejects.
     */
    readonly signal?: AbortSignal;
  },
  read: (snapshot: PostgresSnapshot) => Promise<T>,
): Promise<
  { readonly kind: "absent" } | { readonly kind: "present"; readonly value: T }
> => {
  const tables = postgresTables(options.schema);
  const { signal } = options;
  return retrying(
    () =>
      inTransaction(
        options.pool,
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
        async (rawClient) => {
          // Every statement of the read is checked against the abort before it starts and once it ends.
          const client: Executor = {
            query: (async (...args: [string, unknown[]]) => {
              signal?.throwIfAborted();
              const result = await rawClient.query(...args);
              signal?.throwIfAborted();
              return result;
            }) as Executor["query"],
          };
          // The transaction's snapshot is taken by this, its first statement.
          const storage = await get<{
            storage_id: string;
            owner_token: string;
            next_seq: string;
          }>(
            client,
            `SELECT storage_id, owner_token, next_seq FROM ${tables.storages} WHERE storage_key = $1`,
            [options.key],
          );
          if (storage === undefined) {
            return { kind: "absent" } as const;
          }
          const storageId = storage.storage_id;
          const queryRecords = async <R>(sql: string, params: unknown[]) =>
            (await all<{ record: string }>(client, sql, params)).map((row) =>
              parseJson<R>(row.record),
            );
          const recordMap = async <
            Id extends number,
            R extends { readonly id: Id },
          >(
            table: string,
            ids: readonly Id[],
          ): Promise<ReadonlyMap<Id, R>> =>
            ids.length === 0
              ? new Map()
              : new Map(
                  (
                    await queryRecords<R>(
                      `SELECT record FROM ${table} WHERE storage_id = $1 AND id = ANY($2::bigint[])`,
                      [storageId, ids],
                    )
                  ).map((row) => [row.id, row]),
                );
          const readDocument = async (address: DocumentAddress) => {
            const row = await findDocumentRowOn<{ id: string }>(
              client,
              tables,
              storageId,
              address,
              "current",
              "id",
            );
            return row === undefined
              ? undefined
              : materializeDocument(
                  client,
                  tables,
                  storageId,
                  idFromNumber<DocumentId>(Number(row.id)),
                  "current",
                );
          };
          const snapshot: PostgresSnapshot = {
            seq: Number(storage.next_seq) - 1,
            ownerToken: storage.owner_token,
            submissionsByIds: (ids) =>
              recordMap<SubmissionId, SubmissionRecord>(
                tables.submissions,
                ids,
              ),
            tasks: (ids) => recordMap<TaskId, StoredTask>(tables.tasks, ids),
            entriesByKinds: (conversationId, kinds, from, through) =>
              queryRecords<EntryRecord>(
                `SELECT record FROM ${tables.entries}
                  WHERE storage_id = $1 AND conversation_id = $2
                    AND kind = ANY($3::text[]) AND id >= $4 AND id <= $5
                  ORDER BY id ASC`,
                [storageId, conversationId, kinds, from ?? 0, through],
              ),
            latestEntry: async (
              conversationId,
              kind,
              { before, withKey, withoutKey },
            ) => {
              const params: unknown[] = [storageId, conversationId, kind];
              const below =
                before === undefined ? "" : `AND id < ${bind(params, before)}`;
              const having =
                withKey === undefined
                  ? ""
                  : `AND strpos(record, ${bind(params, `${JSON.stringify(withKey)}:`)}) > 0`;
              const lacking =
                withoutKey === undefined
                  ? ""
                  : `AND strpos(record, ${bind(params, `${JSON.stringify(withoutKey)}:`)}) = 0`;
              const [latest] = await queryRecords<EntryRecord>(
                `SELECT record FROM ${tables.entries}
                  WHERE storage_id = $1 AND conversation_id = $2 AND kind = $3
                    ${below} ${having} ${lacking}
                  ORDER BY id DESC LIMIT 1`,
                params,
              );
              return latest;
            },
            latestHeadMarker: async (conversationId, at) => {
              const params: unknown[] = [storageId, conversationId];
              const bound =
                at === undefined ? "" : `AND id <= ${bind(params, at)}`;
              const rows = await all<{ record: string }>(
                client,
                `SELECT record FROM ${tables.entries}
                  WHERE storage_id = $1 AND conversation_id = $2
                    AND head IS NOT NULL ${bound}
                  ORDER BY id DESC LIMIT 1`,
                params,
              );
              return rows[0] === undefined
                ? undefined
                : parseJson<EntryRecord>(rows[0].record);
            },
            conversation: async (id) =>
              (
                await recordMap<ConversationId, ConversationRecord>(
                  tables.conversations,
                  [id],
                )
              ).get(id),
            entries: (ids) =>
              recordMap<EntryId, EntryRecord>(tables.entries, ids),
            submissionByRequest: (conversationId, requestId) =>
              submissionByRequestOn(
                client,
                tables,
                storageId,
                conversationId,
                requestId,
              ),
            completedToolResults: async (query, limit, cursor) => {
              const params: unknown[] = [
                storageId,
                query.conversationId,
                ToolResultEntry.kind,
                query.minEntryId,
              ];
              const maxAssistant =
                query.maxAssistantId === undefined
                  ? ""
                  : `AND t.assistant_id <= ${bind(params, query.maxAssistantId)}`;
              const stopAtNextUser =
                query.stopAtNextUser === undefined
                  ? ""
                  : `AND e.id < COALESCE((SELECT MIN(u.id) FROM ${tables.entries} u
                      WHERE u.storage_id = $1 AND u.conversation_id = $2
                        AND u.kind = ${bind(params, query.stopAtNextUser.kind)}
                        AND u.id > ${bind(params, query.stopAtNextUser.after)}), 9223372036854775807::bigint)`;
              const keyset =
                cursor === undefined
                  ? ""
                  : `AND (t.assistant_id, e.by_task_id) < (${bind(params, cursor.assistantId)}, ${bind(params, cursor.taskId)})`;
              const rows = await all<{
                record: string;
                assistant_id: string;
              }>(
                client,
                `SELECT e.record, t.assistant_id
                  FROM ${tables.entries} e
                  JOIN ${tables.tasks} t
                    ON t.storage_id = e.storage_id AND t.id = e.by_task_id
                  WHERE e.storage_id = $1 AND e.conversation_id = $2
                    AND e.kind = $3 AND e.id >= $4 AND t.assistant_id >= $4
                    ${maxAssistant} ${stopAtNextUser} ${keyset}
                  ORDER BY t.assistant_id DESC, e.by_task_id DESC
                  LIMIT ${bind(params, limit + 1)}`,
                params,
              );
              const items = rows
                .slice(0, limit)
                .map(({ record, assistant_id }) => ({
                  entry: parseJson<EntryRecord>(record),
                  assistantId: idFromNumber<EntryId>(Number(assistant_id)),
                }));
              const last = items.at(-1);
              return rows.length <= limit ||
                last === undefined ||
                last.entry.byTaskId === undefined
                ? { items }
                : {
                    items,
                    next: {
                      assistantId: last.assistantId,
                      taskId: last.entry.byTaskId,
                    },
                  };
            },
            exchangeAssistants: async (conversationId, userKind, answerIds) => {
              const grouped = new Map<EntryId, EntryRecord[]>();
              if (answerIds.length === 0) {
                return grouped;
              }
              const rows = await all<{ answer_id: string; record: string }>(
                client,
                `WITH targets(answer_id) AS (SELECT unnest($3::bigint[])),
                  bounds AS (
                    SELECT t.answer_id,
                      COALESCE(
                        (SELECT MAX(u.id) FROM ${tables.entries} u
                          WHERE u.storage_id = $1 AND u.conversation_id = $2
                            AND u.kind = $4 AND u.id < t.answer_id),
                        0
                      ) AS opened_id
                    FROM targets t
                  )
                  SELECT b.answer_id, e.record
                  FROM bounds b
                  JOIN ${tables.entries} e
                    ON e.storage_id = $1 AND e.conversation_id = $2
                      AND e.kind = $5 AND e.id > b.opened_id AND e.id <= b.answer_id
                  ORDER BY b.answer_id ASC, e.id ASC`,
                [
                  storageId,
                  conversationId,
                  answerIds,
                  userKind,
                  AssistantEntry.kind,
                ],
              );
              for (const { answer_id, record } of rows) {
                const key = idFromNumber<EntryId>(Number(answer_id));
                const list = grouped.get(key);
                const entry = parseJson<EntryRecord>(record);
                if (list === undefined) {
                  grouped.set(key, [entry]);
                } else {
                  list.push(entry);
                }
              }
              return grouped;
            },
            ledgerEntries: async (conversationId, kinds, before) => {
              const params: unknown[] = [storageId, conversationId, kinds];
              const below =
                before === undefined
                  ? ""
                  : `AND e.id < ${bind(params, before)}`;
              const rows = await all<{
                record: string;
                assistant_id: string | null;
              }>(
                client,
                `SELECT e.record, t.assistant_id
                  FROM ${tables.entries} e
                  LEFT JOIN ${tables.tasks} t
                    ON t.storage_id = e.storage_id AND t.id = e.by_task_id
                  WHERE e.storage_id = $1 AND e.conversation_id = $2
                    AND e.kind = ANY($3::text[]) ${below}
                  ORDER BY e.id ASC`,
                params,
              );
              return rows.map(({ record, assistant_id }) => {
                const entry = parseJson<EntryRecord>(record);
                return assistant_id === null
                  ? { entry }
                  : {
                      entry,
                      assistantId: idFromNumber<EntryId>(Number(assistant_id)),
                    };
              });
            },
            submissions: (conversationId) =>
              queryRecords<SubmissionRecord>(
                `SELECT record FROM ${tables.submissions}
                  WHERE storage_id = $1 AND conversation_id = $2
                  ORDER BY id ASC`,
                [storageId, conversationId],
              ),
            liveTasks: (conversationId) =>
              queryRecords<StoredTask>(
                `SELECT record FROM ${tables.tasks}
                  WHERE storage_id = $1 AND conversation_id = $2 AND status <> 'terminal'
                  ORDER BY id`,
                [storageId, conversationId],
              ),
            scanSubmissionsDescending: async (query, limit, cursor) => {
              const start = scanStart("descending", cursor, "descending");
              const params: unknown[] = [storageId];
              const scan = scanSql(params, start);
              const typeFilter =
                query.types === undefined
                  ? ""
                  : `AND type = ANY(${bind(params, query.types)}::text[])`;
              return page(
                await queryRecords<SubmissionRecord>(
                  `SELECT record FROM ${tables.submissions}
                    WHERE storage_id = $1 AND conversation_id = ${bind(params, query.conversationId)}
                      AND status = ANY(${bind(params, query.statuses)}::text[]) ${typeFilter} AND ${scan.clause}
                    ORDER BY id DESC LIMIT ${bind(params, limit + 1)}`,
                  params,
                ),
                limit,
                "descending",
              );
            },
            doneSubmissionsAnswering: (conversationId, answers) =>
              doneSubmissionsAnsweringOn(
                client,
                tables,
                storageId,
                conversationId,
                answers,
              ),
            document: readDocument,
            doc: async (token, conversationId) => {
              const stored = await readDocument({
                kind: token.definition.kind,
                scope: { kind: "conversation", conversationId },
              });
              return stored === undefined
                ? token.definition.initial()
                : documentValue(token, stored);
            },
          };
          const value = await read(snapshot);
          signal?.throwIfAborted();
          return { kind: "present", value } as const;
        },
        undefined,
        signal,
      ),
    (error) => signal?.aborted !== true && isTransientPostgresFailure(error),
    options.transientRetryMs ?? defaultTransientRetryMs,
    undefined,
  );
};
