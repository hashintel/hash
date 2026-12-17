/**
 * Pi Durable `Storage` over Postgres: a port of 1.6.1's `SqliteStorage` (`dist/storage/sqlite/storage.js`) onto `pg`.
 * Every storage in a Postgres schema shares one set of Pi Durable's tables, partitioned by `storage_id`, and one
 * storage's rows are exactly what one Pi Durable SQLite database holds (`postgres-migrations.ts`). Every
 * statement on those tables names this storage's `storage_id`. The ID and sequence bookkeeping and the document rules
 * follow SQLite's; where the two differ the comment says why.
 *
 * Both halves of that claim are tested. `test/integration/postgres-schema-drift.test.ts` fails when these tables drift
 * from the installed Pi Durable's SQLite schema beyond the differences it lists, and
 * `test/integration/postgres-sqlite-round-trip.test.ts` copies one storage's rows into a Pi Durable SQLite database and
 * reads them back through Pi Durable's own `SqliteStorage` as this storage reads them.
 *
 * Every built-in function the SQL here and in `postgres-wakes.ts` calls is named in `pg_catalog`, with its arguments
 * cast to the exact types of the built-in's signature, so a function of the same name in a schema on the search path
 * that a role can write to is never chosen instead: an advisory lock in particular must be the one every process takes.
 * Arithmetic on parameters is done in TypeScript, never with an operator in SQL, which an exact overload on the search
 * path would outrank.
 *
 * Ported from MIT-licensed Pi Durable; see `NOTICE.md` at the app root for its copyright and permission notice.
 */
/* oxlint-disable eslint/no-await-in-loop -- A transaction's statements run in order on one client, a fork walk needs each parent before the next, and a retry follows the attempt before it. */
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

import { type Context } from "@earendil-works/chord/context";
import { apply, type Op } from "@earendil-works/chord/delta";
import {
  type ConversationId,
  type ConversationQuery,
  type ConversationRecord,
  type Cursor,
  type CommitResult,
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
  type Wake,
} from "@earendil-works/pi-durable";
import {
  Pool,
  type PoolClient,
  type PoolConfig,
  type QueryResultRow,
} from "pg";

import { isPoolConnectTimeout } from "./postgres-config";
import {
  createPostgresTables,
  durableMigrations,
  hostMigrations,
  type PostgresTables,
} from "./postgres-migrations";

type StoredTask = NonNullable<Awaited<ReturnType<Storage["task"]>>>;
type StoredEntry = NonNullable<Awaited<ReturnType<Storage["entry"]>>>;
type HeadMarker = NonNullable<
  Awaited<ReturnType<Storage["findLatestHeadMarker"]>>
>;
type RecordType = "conversation" | "entry" | "task" | "submission" | "document";

type Executor = Pick<PoolClient, "query">;

/**
 * Whether a batch writes a task. Any task write can make work due: a task created or started, a signal delivered to a
 * sleeping task (its record's memos), an abort requested, a child ending under a waiting parent. The storage cannot tell
 * which from the record alone, so every one marks the storage active (`commitOnce`).
 */
const writesTask = (writes: readonly StorageWrite[]) =>
  writes.some((write) => write.type === "task");

/** What `PostgresStorage.recordWake()` did. */
export type WakeRecord =
  /** The wake as given. */
  | "recorded"
  /**
   * The wake, but the storage stays active: a commit after the wake's `seenSeq` marked it, so the wake may predate it.
   * Record again once that commit is seen.
   */
  | "superseded"
  /** Nothing: another storage owns the key now. */
  | "not_owner";

/**
 * `executor` watched for failed queries: a batch check that fails after one of them failed in the database, an
 * unknown outcome, rather than refusing its batch by one of Durable's own rules.
 */
const watchQueries = (executor: Executor) => {
  let failed = false;
  const watched: Executor = {
    query: (async (...args: Parameters<Executor["query"]>) => {
      try {
        return await (
          executor.query as (...queryArgs: unknown[]) => Promise<unknown>
        )(...args);
      } catch (error) {
        failed = true;
        throw error;
      }
    }) as Executor["query"],
  };
  return {
    executor: watched,
    reset: () => {
      failed = false;
    },
    failed: () => failed,
  };
};

type DocumentAction = {
  create?: DocumentCreate;
  content?: DocumentContent;
  copy?: DocumentCopySource;
  retire: boolean;
};

const idFromNumber = <I extends Id<string>>(value: number) => value as I;
const seqFromNumber = (value: number) => value as Seq;

const parseJson = <T>(value: string) => JSON.parse(value) as T;
const encodeJson = (value: unknown) => JSON.stringify(value);
// As in SQLite: JSON-encoding indexed strings keeps lone surrogates lossless.
const encodeIndexedString = (value: string) => JSON.stringify(value);

const get = async <Row extends QueryResultRow>(
  executor: Executor,
  sql: string,
  params: unknown[] = [],
): Promise<Row | undefined> => (await executor.query<Row>(sql, params)).rows[0];

const all = async <Row extends QueryResultRow>(
  executor: Executor,
  sql: string,
  params: unknown[] = [],
): Promise<Row[]> => (await executor.query<Row>(sql, params)).rows;

/** Push one parameter and return its `$n` placeholder. */
const bind = (params: unknown[], value: unknown) => {
  params.push(value);
  return `$${params.length}`;
};

/** Queries arrive from callers outside the type system too, so the order is checked at runtime. */
const scanOrder = (value: unknown): ScanOrder | undefined => {
  if (value === undefined || value === "ascending" || value === "descending") {
    return value;
  }
  throw new StorageRequestError(`Invalid scan order: ${JSON.stringify(value)}`);
};

const scanStart = (
  query: { readonly order?: unknown },
  cursor: Cursor | undefined,
  fallback: ScanOrder,
): { order: ScanOrder; after: number | undefined } => {
  const requested = scanOrder(query.order);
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
  order: ScanOrder = "ascending",
): Page<T, Cursor> => {
  const items = values.slice(0, limit);
  const last = items.at(-1);
  if (values.length <= limit || last === undefined) {
    return { items };
  }
  return { items, next: { after: last.id, order } };
};

/** The ID condition and `ORDER BY` direction of a table scan. */
const scanSql = (
  params: unknown[],
  start: { order: ScanOrder; after: number | undefined },
) =>
  start.order === "ascending"
    ? { clause: `id > ${bind(params, start.after ?? -1)}`, direction: "ASC" }
    : {
        clause: `id < ${bind(params, start.after ?? Number.MAX_SAFE_INTEGER)}`,
        direction: "DESC",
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

const addressParts = (address: DocumentAddress) => ({
  kind: encodeIndexedString(address.kind),
  ...scopeColumns(address.scope),
  family: address.key !== undefined,
  keyValue: encodeIndexedString(address.key ?? ""),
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
  return [
    `kind = ${bind(params, parts.kind)}`,
    `scope_kind = ${bind(params, parts.scopeKind)}`,
    `owner_id = ${bind(params, parts.ownerId)}`,
    `family = ${bind(params, parts.family)}`,
    `key_value = ${bind(params, parts.keyValue)}`,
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

const isAliveAt = (record: DocumentRecord, at: DocumentPoint) => {
  if (at === "current") {
    return record.retiredAt === undefined;
  }
  return (
    record.createdAt <= at &&
    (record.retiredAt === undefined || at < record.retiredAt)
  );
};

const isCurrentOnly = (record: DocumentRecord | DocumentCreate) =>
  record.scope.kind !== "conversation" || record.history === "latest";

const writeId = (write: StorageWrite) => {
  switch (write.type) {
    case "conversation":
    case "entry":
    case "task":
    case "submission":
      return write.value.id;
    case "document.create":
    case "document.copy":
      return write.record.id;
    case "document.change":
    case "document.retire":
      return undefined;
  }
};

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

/**
 * How long a migration waits for any one lock, its advisory lock or a table's, before it fails: long enough for another
 * process's migration to finish, so processes starting together migrate in turn, and short enough that a lock held
 * for another reason fails a start visibly instead of holding it before it listens.
 */
export const migrationLockTimeoutMs = 30_000;

/** Postgres's SQLSTATE for a lock wait that ran past `lock_timeout`. */
const lockNotAvailable = "55P03";

/**
 * Create the Pi Durable and host tables in the Postgres schema `tables.schema` if needed, and apply both tracks' pending
 * migrations, under an advisory lock so concurrent processes migrate one at a time. DDL is transactional in Postgres.
 * Each lock wait in the transaction is bounded by `lockTimeoutMs`. Each track is versioned in its own table, as Pi
 * Durable's `applySqliteMigrations` versions SQLite. The SQL text is built only from the fixed migrations and the
 * table names `createPostgresTables` qualifies with a validated schema name; values go in as parameters.
 */
const migrate = async (
  pool: Pool,
  tables: PostgresTables,
  lockTimeoutMs: number,
) => {
  await inTransaction(pool, "BEGIN", async (client) => {
    await client.query(
      `SELECT pg_catalog.set_config('lock_timeout'::text, $1::text, true)`,
      [String(lockTimeoutMs)],
    );
    try {
      await client.query(
        "SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext($1::text)::bigint)",
        [`pi-durable-migrations:${tables.schema}`],
      );
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === lockNotAvailable
      ) {
        throw new Error(
          `Another session held the migration lock of schema "${tables.schema}" for more than ${lockTimeoutMs} ms`,
          { cause: error },
        );
      }
      throw error;
    }
    await client.query(`CREATE SCHEMA IF NOT EXISTS "${tables.schema}"`);
    for (const track of [
      {
        versionTable: tables.durableSchema,
        migrations: durableMigrations(tables),
      },
      {
        versionTable: tables.durableHostSchema,
        migrations: hostMigrations(tables),
      },
    ]) {
      // A track's version table and its one row are created together, so a table without its row is an error.
      const exists = await get<{ exists: boolean }>(
        client,
        "SELECT pg_catalog.to_regclass($1::text) IS NOT NULL AS exists",
        [track.versionTable],
      );
      if (exists?.exists !== true) {
        await client.query(
          `CREATE TABLE ${track.versionTable} (
            singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
            version INTEGER NOT NULL CHECK (version >= 0)
          )`,
        );
        await client.query(
          `INSERT INTO ${track.versionTable} (singleton, version) VALUES (1, 0)`,
        );
      }
      const row = await get<{ version: number }>(
        client,
        `SELECT version FROM ${track.versionTable} WHERE singleton = 1`,
      );
      if (row === undefined) {
        throw new Error(`${track.versionTable} has no version row`);
      }
      const current = row.version;
      const latest = track.migrations.at(-1)?.version ?? 0;
      if (current > latest) {
        throw new Error(
          `Schema version ${current} in ${track.versionTable} is newer than supported version ${latest}`,
        );
      }
      for (const migration of track.migrations) {
        if (migration.version <= current) {
          continue;
        }
        for (const statement of migration.statements) {
          await client.query(statement);
        }
        await client.query(
          `UPDATE ${track.versionTable} SET version = $1 WHERE singleton = 1`,
          [migration.version],
        );
      }
    }
  });
};

/** Schemas each pool has migrated, so a process migrates a schema once rather than on every open. */
const migratedSchemas = new WeakMap<Pool, Map<string, Promise<void>>>();

/**
 * Make sure `schema` holds the current Pi Durable and host tables, migrating it once per pool. A failed migration is
 * forgotten, so the next call tries again.
 */
export const migratePostgresSchema = (options: {
  readonly pool: Pool;
  readonly schema: string;
  /** `migrationLockTimeoutMs` when absent. */
  readonly lockTimeoutMs?: number;
}): Promise<void> => {
  const tables = createPostgresTables(options.schema);
  let schemas = migratedSchemas.get(options.pool);
  if (schemas === undefined) {
    schemas = new Map();
    migratedSchemas.set(options.pool, schemas);
  }
  const known = schemas.get(options.schema);
  if (known !== undefined) {
    return known;
  }
  const migrating = migrate(
    options.pool,
    tables,
    options.lockTimeoutMs ?? migrationLockTimeoutMs,
  );
  schemas.set(options.schema, migrating);
  migrating.catch(() => {
    schemas.delete(options.schema);
  });
  return migrating;
};

export type OpenPostgresStorageOptions = {
  readonly pool: PoolConfig | Pool;
  /** The Postgres schema holding the shared tables. */
  readonly schema: string;
  /** The storage within the schema; each key's rows are one Pi Durable SQLite database's. */
  readonly key: string;
  readonly readOnly?: boolean;
  /**
   * The process taking ownership, recorded beside the owner token so a process looking for storages to resume can
   * tell, by that process's heartbeat (`postgres-wakes.ts`), whether their owner is still alive. Not recorded when
   * absent or read-only.
   */
  readonly ownerProcess?: string;
  /** `defaultTransientRetryMs` when absent. */
  readonly transientRetryMs?: number;
};

/**
 * Open (creating if needed) the storage `key` in the Postgres schema `schema`, which holds every storage's rows in one
 * set of tables. Given a `PoolConfig`, the storage owns a `pg` pool built from it and ends it on `close()`; given a
 * `Pool`, it shares that pool and leaves ending it to the caller. Dropping the schema, or a storage's rows, is the
 * caller's business.
 *
 * One storage owns a key at a time. Opening takes ownership from whichever storage held it: that storage's next commit
 * fails, which fails its Session, so a process that lost the key stops writing instead of corrupting it. `readOnly`
 * opens an existing storage without taking ownership or writing anything, for a read-only Harness: it issues no DDL,
 * so `schema` must already be migrated (`migratePostgresSchema`), and needs only `SELECT` on the tables. Its commits
 * are refused before they open a transaction or take a lock, and a storage that does not exist is refused rather than
 * created. A storage opened to own migrates `schema` first, once per pool. `claimPostgresStorage` takes
 * ownership only from an owner that is gone. An owning open's lock waits fail after the pool's connection timeout
 * (`boundedWriteTimeout`), which throws and writes nothing.
 *
 * Pi Durable fails the Session on any error a Storage method throws, so the storage retries its own transient failures
 * for up to `transientRetryMs` after the first one: every read, and a commit that failed before `COMMIT` was sent.
 * Opening is not retried.
 */
export const openPostgresStorage = async (
  options: OpenPostgresStorageOptions,
): Promise<PostgresStorage> => {
  const storage = await openStorage(options, undefined);
  if (storage === undefined) {
    throw new Error(
      `Durable Postgres storage ${JSON.stringify(options.key)} is missing`,
    );
  }
  return storage;
};

/**
 * Open the existing storage `key` as `openPostgresStorage` does, but take ownership only while no live process holds
 * it: when it has no owning process, this one owns it, or its owner's heartbeat in `durable_processes` is missing or
 * older than `staleMs`. Decided under the storage row's lock, in the transaction that takes ownership, so an opener that
 * took the storage after a caller found it unowned keeps it. `undefined` when a live process owns it, or it does not
 * exist; then nothing is written. Each lock wait fails after the pool's connection timeout (`boundedWriteTimeout`),
 * which throws and writes nothing.
 */
export const claimPostgresStorage = (
  options: Omit<OpenPostgresStorageOptions, "readOnly" | "ownerProcess"> & {
    readonly ownerProcess: string;
    readonly staleMs: number;
  },
): Promise<PostgresStorage | undefined> =>
  openStorage(options, { staleMs: options.staleMs });

/**
 * The key of a process's advisory lock in a schema, which its heartbeat, its release and a claim of a storage it owns
 * take for their transaction, so a claim decides on the heartbeat that is there and none changes until it commits.
 */
export const processLockKey = (tables: PostgresTables, processId: string) =>
  `${tables.durableProcesses} ${processId}`;

/**
 * The bound on a write a closing process waits for, a wake record or a heartbeat, and on an owning open or a claim,
 * while it waits on a lock: the pool's `connectionTimeoutMillis`, which bounds the wait for a connection, as a `statement_timeout` for its
 * transaction. None when the pool sets none.
 */
export const boundedWriteTimeout = (pool: Pool) =>
  String(pool.options.connectionTimeoutMillis ?? 0);

/** `openPostgresStorage`, or with `claim` `claimPostgresStorage`. */
const openStorage = async (
  options: OpenPostgresStorageOptions,
  claim: { readonly staleMs: number } | undefined,
): Promise<PostgresStorage | undefined> => {
  const tables = createPostgresTables(options.schema);
  const ownsPool = !(options.pool instanceof Pool);
  const pool =
    options.pool instanceof Pool ? options.pool : new Pool(options.pool);
  const ownerToken = options.readOnly === true ? undefined : randomUUID();
  const ownerProcess = options.ownerProcess ?? null;
  if (ownsPool) {
    // An idle client's connection error removes that client from the pool; the next query surfaces a lasting failure.
    pool.on("error", () => {});
  }
  try {
    // A reader issues no DDL: it reads a schema a writer or the server's start has migrated.
    if (ownerToken !== undefined) {
      await migratePostgresSchema({ pool, schema: options.schema });
    }
    const opened = await inTransaction(pool, "BEGIN", async (client) => {
      if (ownerToken !== undefined) {
        // Its lock waits fail after the pool's bound, as a heartbeat's do, so a lock held elsewhere fails one open
        // rather than holding up a sweep queued behind it.
        await client.query(
          `SELECT pg_catalog.set_config('statement_timeout'::text, $1::text, true)`,
          [boundedWriteTimeout(pool)],
        );
      }
      let storage: { storage_id: string } | undefined;
      if (ownerToken === undefined) {
        // A reader writes nothing: no storage row, metadata, owner or wake.
        storage = await get<{ storage_id: string }>(
          client,
          `SELECT storage_id FROM ${tables.durableStorages} WHERE storage_key = $1`,
          [options.key],
        );
      } else if (claim !== undefined) {
        // A lock held elsewhere costs a sweep one conversation, which its next pass tries again, rather than the pass.
        // The row lock waits out an opener taking it now; each later statement reads what that opener committed.
        const locked = await get<{
          storage_id: string;
          owner_process: string | null;
        }>(
          client,
          `SELECT storage_id, owner_process FROM ${tables.durableStorages} WHERE storage_key = $1 FOR UPDATE`,
          [options.key],
        );
        if (locked === undefined) return undefined;
        if (
          locked.owner_process !== null &&
          locked.owner_process !== ownerProcess
        ) {
          // The owner's lock, which its heartbeat and release take too, so none lands between this check and the
          // transfer, row or no row; the check reads what the last of them committed, by the clock once it is held.
          await client.query(
            `SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1::text, 0::bigint))`,
            [processLockKey(tables, locked.owner_process)],
          );
          const live = await get<{ live: number }>(
            client,
            `SELECT 1 AS live FROM ${tables.durableProcesses}
              WHERE process_id = $1
                AND heartbeat_at > pg_catalog.clock_timestamp() - pg_catalog.make_interval(secs => $2::double precision)`,
            [locked.owner_process, claim.staleMs / 1000],
          );
          if (live !== undefined) return undefined;
        }
        await client.query(
          `UPDATE ${tables.durableStorages} SET owner_token = $2, owner_process = $3 WHERE storage_id = $1`,
          [locked.storage_id, ownerToken, ownerProcess],
        );
        storage = locked;
      } else {
        // Waits for the storage row's lock, so a commit of the previous owner lands before or fails after this.
        storage = await get<{ storage_id: string }>(
          client,
          `INSERT INTO ${tables.durableStorages} (storage_key, owner_token, owner_process) VALUES ($1, $2, $3)
            ON CONFLICT (storage_key) DO UPDATE SET owner_token = excluded.owner_token,
              owner_process = excluded.owner_process
            RETURNING storage_id`,
          [options.key, ownerToken, ownerProcess],
        );
      }
      if (storage === undefined) {
        throw new Error(
          `Durable Postgres storage ${JSON.stringify(options.key)} is missing`,
        );
      }
      if (ownerToken !== undefined) {
        await client.query(
          `INSERT INTO ${tables.durableMetadata} (storage_id, next_id, next_seq) VALUES ($1, 2, 1)
            ON CONFLICT (storage_id) DO NOTHING`,
          [storage.storage_id],
        );
      }
      const metadata = await get<{ next_id: string; next_seq: string }>(
        client,
        `SELECT next_id, next_seq FROM ${tables.durableMetadata} WHERE storage_id = $1`,
        [storage.storage_id],
      );
      if (metadata === undefined) {
        throw new Error("Durable Postgres metadata is missing");
      }
      return {
        storageId: storage.storage_id,
        nextId: Number(metadata.next_id),
        committedSeq: Number(metadata.next_seq) - 1,
      };
    });
    if (opened === undefined) {
      if (ownsPool) await pool.end();
      return undefined;
    }
    return new PostgresStorage(
      pool,
      tables,
      opened.storageId,
      options.key,
      opened.nextId,
      ownerToken,
      ownsPool,
      options.transientRetryMs ?? defaultTransientRetryMs,
      opened.committedSeq,
    );
  } catch (error) {
    if (ownsPool) {
      await pool.end().catch(() => {
        // Preserve the initialization failure.
      });
    }
    throw error;
  }
};

/**
 * How long an operation keeps starting attempts after its first transient failure. A retry holds the Session's line:
 * at worst one pool wait for the first failure, plus this window, plus one more pool wait for the last attempt.
 */
export const defaultTransientRetryMs = 5_000;
const firstRetryDelayMs = 50;
const maxRetryDelayMs = 500;

const socketErrorCodes = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
]);
const brokenConnectionMessages = new Set([
  "Connection terminated unexpectedly",
  "Client has encountered a connection error and is not queryable",
]);
const endedSessionCodes = new Set(["57P01", "57P02", "57P03", "53300"]);

/**
 * Whether `error` is a transient failure of the connection rather than of the work: retrying is safe wherever the
 * failure came before `COMMIT` was sent, since Postgres rolls back a transaction it never got a `COMMIT` for.
 *
 * - The pool gave no connection within its wait (`isPoolConnectTimeout`): saturated, or the server did not answer.
 * - The socket failed: `ECONNREFUSED`, `ECONNRESET`, `EPIPE`, `ETIMEDOUT`, or `pg`'s "Connection terminated
 *   unexpectedly" and "not queryable" after it.
 * - The server ended or refused the session: SQLSTATE class `08` (connection exception), `57P01`–`57P03` (shutdown,
 *   crash, still starting), `53300` (too many connections).
 *
 * Nothing else is: a statement Postgres rejected, the ownership fence, missing metadata, or an invalid request.
 */
const isTransientFailure = (error: unknown): boolean => {
  if (isPoolConnectTimeout(error)) return true;
  if (!(error instanceof Error)) return false;
  if (brokenConnectionMessages.has(error.message)) return true;
  const code = (error as { code?: unknown }).code;
  return (
    typeof code === "string" &&
    (socketErrorCodes.has(code) ||
      endedSessionCodes.has(code) ||
      code.startsWith("08"))
  );
};

/** Ignores a checked-out client's connection error, which also rejects its pending query; unheard, it would crash. */
const ignoreClientError = () => {};

/**
 * Run `run` in one transaction on a pool client. `onCommit` runs as `COMMIT` is about to be sent: from then on the
 * transaction's outcome is unknown when the call rejects.
 */
export const inTransaction = async <T>(
  pool: Pool,
  begin: string,
  run: (client: PoolClient) => Promise<T>,
  onCommit: () => void = () => {},
): Promise<T> => {
  const client = await pool.connect();
  client.on("error", ignoreClientError);
  const release = (destroy?: boolean) => {
    client.removeListener("error", ignoreClientError);
    client.release(destroy);
  };
  try {
    await client.query(begin);
    const result = await run(client);
    onCommit();
    await client.query("COMMIT");
    release();
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
      release();
    } catch {
      release(true);
    }
    throw error;
  }
};

export class PostgresStorage implements Storage {
  private closed = false;
  private closing: Promise<void> | undefined;
  private admitted = 0;
  private drained: (() => void) | undefined;

  constructor(
    private readonly pool: Pool,
    private readonly tables: PostgresTables,
    /** This storage's partition of the shared tables, as `pg` returns a `BIGINT`. */
    private readonly storageId: string,
    private readonly storageKey: string,
    private nextId: number,
    /** Absent when opened read-only. */
    private readonly ownerToken: string | undefined,
    /** False when the caller passed a pool it shares and ends itself. */
    private readonly ownsPool: boolean,
    private readonly transientRetryMs: number,
    /** The newest seq this storage knows committed: at open, the storage's; then each of its own commits. */
    private storedSeq: number,
  ) {}

  /**
   * Commit `batches` in one transaction, each with its own seq. Each batch is checked before it writes anything, against
   * the state the earlier ones left; the first one Durable's rules refuse ends the call and the transaction commits the
   * ones before it. A database failure rejects the call and rolls all of it back. As in SQLite, no savepoints: the
   * checks run before the writes. A transient failure before `COMMIT` was sent runs the transaction again, ownership
   * check included; one after rejects, its outcome unknown.
   */
  async commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    context: Context,
  ): Promise<CommitResult> {
    if (this.ownerToken === undefined) {
      // Before any transaction, so a reader's commit takes no lock and needs no privilege beyond `SELECT`.
      throw new Error(
        `Postgres storage ${this.name()} was opened read-only and cannot commit`,
      );
    }
    return this.admit(async () => {
      let commitSent = false;
      const { seqs, refused, candidateNextId } = await this.retrying(
        () => {
          commitSent = false;
          return this.commitOnce(batches, () => {
            commitSent = true;
          });
        },
        (error) => !commitSent && isTransientFailure(error),
        context,
      );
      this.nextId = Math.max(this.nextId, candidateNextId);
      const last = seqs.at(-1);
      if (last !== undefined) {
        this.storedSeq = Math.max(this.storedSeq, Number(last));
      }
      // `COMMIT` returned: the stored batches are durable.
      for (const [index, seq] of seqs.entries()) {
        receive(index, seq);
      }
      return refused === undefined
        ? { kind: "stored", stored: seqs.length }
        : { kind: "refused", stored: seqs.length, refused: refused.error };
    });
  }

  /** One attempt at `commit()`'s transaction. */
  private async commitOnce(
    batches: readonly (readonly StorageWrite[])[],
    onCommit: () => void,
  ) {
    const seqs: Seq[] = [];
    let refused: { error: unknown } | undefined;
    let candidateNextId = this.nextId;
    await inTransaction(
      this.pool,
      "BEGIN",
      async (client) => {
        // The row locks serialize this storage's commits, and opens taking ownership of it, across processes.
        const metadata = await get<{
          next_id: string;
          next_seq: string;
          owner_token: string | null;
        }>(
          client,
          `SELECT metadata.next_id, metadata.next_seq, storages.owner_token
            FROM ${this.tables.durableStorages} AS storages
            JOIN ${this.tables.durableMetadata} AS metadata ON metadata.storage_id = storages.storage_id
            WHERE storages.storage_id = $1 FOR UPDATE`,
          [this.storageId],
        );
        if (metadata === undefined) {
          throw new Error("Durable Postgres metadata is missing");
        }
        if (metadata.owner_token !== this.ownerToken) {
          throw new Error(
            `Postgres storage ${this.name()} is owned by a storage opened later; this one can no longer commit`,
          );
        }
        let next = Number(metadata.next_seq);
        const watch = watchQueries(client);
        const checked = watch.executor;
        for (const writes of batches) {
          watch.reset();
          let documentActions: Map<DocumentId, DocumentAction>;
          let freshIds: [number, RecordType][];
          try {
            documentActions = prepareDocumentActions(writes);
            freshIds = await this.checkGlobalIds(checked, writes);
            await this.checkDocumentActions(checked, documentActions);
            await this.resolveCopies(checked, documentActions);
          } catch (error) {
            if (watch.failed()) {
              throw error;
            }
            refused = { error };
            break;
          }
          const seq = seqFromNumber(next++);
          await this.insertRecordIds(client, freshIds);
          for (const write of writes) {
            await this.applyTableWrite(client, write, seq);
          }
          await this.applyDocumentActions(client, documentActions, seq);
          seqs.push(seq);
          candidateNextId = Math.max(
            candidateNextId,
            this.candidateNextId(writes),
          );
        }
        // Marked in the commit itself, with its seq, so a crash before the Harness's `onWake` reaches `recordWake()`
        // cannot leave the storage looking idle while it holds work to resume, and no wake read before this commit can
        // clear the mark.
        if (batches.slice(0, seqs.length).some(writesTask)) {
          await client.query(
            `UPDATE ${this.tables.durableStorages} SET wake_active = true, wake_seq = $2 WHERE storage_id = $1`,
            [this.storageId, next - 1],
          );
        }
        if (seqs.length > 0) {
          await client.query(
            `UPDATE ${this.tables.durableMetadata} SET next_id = $2, next_seq = $3 WHERE storage_id = $1`,
            [
              this.storageId,
              String(Math.max(Number(metadata.next_id), candidateNextId)),
              next,
            ],
          );
        }
      },
      onCommit,
    );
    return { seqs, refused, candidateNextId };
  }

  async mintId<I extends Id<string>>(): Promise<I> {
    this.assertOpen();
    if (!Number.isSafeInteger(this.nextId)) {
      throw new Error("ID space is exhausted");
    }
    return idFromNumber<I>(this.nextId++);
  }

  async conversation(
    id: ConversationId,
    context: Context,
  ): Promise<ConversationRecord | undefined> {
    return this.read(context, () => this.readConversation(id));
  }

  async scanConversations(
    query: ConversationQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<ConversationRecord, Cursor>> {
    return this.read(context, async () => {
      const start = scanStart(query, cursor, "ascending");
      const params: unknown[] = [];
      const scan = scanSql(params, start);
      const clauses = [
        `storage_id = ${bind(params, this.storageId)}`,
        scan.clause,
      ];
      if (query.ownerConversationId !== undefined) {
        clauses.push(
          `owner_conversation_id = ${bind(params, query.ownerConversationId)}`,
        );
      }
      if (query.ownerTaskId !== undefined) {
        clauses.push(`owner_task_id = ${bind(params, query.ownerTaskId)}`);
      }
      const rows = await all<{ record: string }>(
        this.pool,
        `SELECT record FROM ${this.tables.conversations} WHERE ${clauses.join(" AND ")}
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
  async entry(
    idOrConversationId: number,
    idOrContext: unknown,
    context?: Context,
  ): Promise<StoredEntry | undefined> {
    return this.read(context ?? (idOrContext as Context), async () => {
      const id =
        context === undefined
          ? idFromNumber<EntryId>(idOrConversationId)
          : typeof idOrContext === "number"
            ? idFromNumber<EntryId>(idOrContext)
            : undefined;
      if (id === undefined) {
        throw new StorageRequestError("Storage.entry() requires an entry ID");
      }
      let conversation =
        context === undefined
          ? undefined
          : await this.knownConversation(
              idFromNumber<ConversationId>(idOrConversationId),
            );
      const row = await get<{ record: string; commit_seq: string }>(
        this.pool,
        `SELECT record, commit_seq FROM ${this.tables.entries} WHERE storage_id = $1 AND id = $2`,
        [this.storageId, id],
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
          conversation = await this.requireConversation(
            conversation.parent.conversationId,
          );
        }
        if (entry.id > upperEntryId) {
          return undefined;
        }
      }
      return { entry, commitSeq: seqFromNumber(Number(row.commit_seq)) };
    });
  }

  async findLatestHeadMarker(
    conversationId: ConversationId,
    atOrBeforeEntryId: EntryId | undefined,
    context: Context,
  ): Promise<HeadMarker | undefined> {
    return this.read(context, async () => {
      let conversation: ConversationRecord | undefined =
        await this.knownConversation(conversationId);
      let upper: number | undefined = atOrBeforeEntryId;
      while (conversation !== undefined) {
        const params: unknown[] = [this.storageId, conversation.id];
        const row = await get<{ record: string }>(
          this.pool,
          `SELECT record FROM ${this.tables.entries}
            WHERE storage_id = $1 AND conversation_id = $2 AND head IS NOT NULL
            ${upper === undefined ? "" : `AND id <= ${bind(params, upper)}`}
            ORDER BY id DESC LIMIT 1`,
          params,
        );
        if (row !== undefined) {
          return parseJson<HeadMarker>(row.record);
        }
        const parent = conversation.parent;
        conversation = undefined;
        if (parent !== undefined) {
          upper = upper === undefined ? parent.at : Math.min(upper, parent.at);
          conversation = await this.requireConversation(parent.conversationId);
        }
      }
      return undefined;
    });
  }

  async scanEntries(
    query: EntryQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<EntryRecord, Cursor>> {
    return this.read(context, async () => {
      const { order, after } = scanStart(query, cursor, "descending");
      // Each segment is one conversation of the fork chain, capped by the fork point of the conversation below it.
      const segments: { conversationId: ConversationId; upper?: number }[] = [];
      let conversation: ConversationRecord | undefined =
        await this.knownConversation(query.conversationId);
      let upper: number | undefined = query.maxEntryId;
      while (conversation !== undefined) {
        segments.push({ conversationId: conversation.id, upper });
        const parent = conversation.parent;
        conversation = undefined;
        if (parent !== undefined) {
          upper = upper === undefined ? parent.at : Math.min(upper, parent.at);
          if (query.minEntryId === undefined || upper >= query.minEntryId) {
            conversation = await this.requireConversation(
              parent.conversationId,
            );
          }
        }
      }
      let lower: number | undefined = query.minEntryId;
      let cap: number | undefined;
      if (after !== undefined) {
        if (order === "ascending") {
          lower = Math.max(lower ?? after + 1, after + 1);
        } else {
          cap = after - 1;
        }
      }
      if (order === "ascending") {
        segments.reverse();
      }
      const values: EntryRecord[] = [];
      for (const segment of segments) {
        const params: unknown[] = [this.storageId, segment.conversationId];
        const clauses = ["storage_id = $1", "conversation_id = $2"];
        if (lower !== undefined) {
          clauses.push(`id >= ${bind(params, lower)}`);
        }
        const segmentUpper =
          cap === undefined
            ? segment.upper
            : Math.min(segment.upper ?? cap, cap);
        if (segmentUpper !== undefined) {
          clauses.push(`id <= ${bind(params, segmentUpper)}`);
        }
        const rows = await all<{ record: string }>(
          this.pool,
          `SELECT record FROM ${this.tables.entries} WHERE ${clauses.join(" AND ")}
            ORDER BY id ${order === "ascending" ? "ASC" : "DESC"}
            LIMIT ${bind(params, limit + 1 - values.length)}`,
          params,
        );
        values.push(...rows.map((row) => parseJson<EntryRecord>(row.record)));
        if (values.length > limit) {
          break;
        }
      }
      return page(values, limit, order);
    });
  }

  async task(id: TaskId, context: Context): Promise<StoredTask | undefined> {
    return this.read(context, async () => {
      const row = await get<{ record: string }>(
        this.pool,
        `SELECT record FROM ${this.tables.tasks} WHERE storage_id = $1 AND id = $2`,
        [this.storageId, id],
      );
      return row === undefined ? undefined : parseJson<StoredTask>(row.record);
    });
  }

  async scanTasks(
    query: TaskQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<StoredTask, Cursor>> {
    return this.read(context, async () => {
      const start = scanStart(query, cursor, "ascending");
      const params: unknown[] = [];
      const scan = scanSql(params, start);
      const clauses = [
        `storage_id = ${bind(params, this.storageId)}`,
        scan.clause,
      ];
      if (query.conversationId !== undefined) {
        clauses.push(`conversation_id = ${bind(params, query.conversationId)}`);
      }
      if (query.kind !== undefined) {
        clauses.push(`kind = ${bind(params, encodeIndexedString(query.kind))}`);
      }
      if (query.status !== undefined) {
        clauses.push(`status = ${bind(params, query.status)}`);
      }
      if (query.abortRequested !== undefined) {
        clauses.push(`abort_requested = ${bind(params, query.abortRequested)}`);
      }
      if (query.background !== undefined) {
        clauses.push(`background = ${bind(params, query.background)}`);
      }
      const rows = await all<{ record: string }>(
        this.pool,
        `SELECT record FROM ${this.tables.tasks} WHERE ${clauses.join(" AND ")}
          ORDER BY id ${scan.direction} LIMIT ${bind(params, limit + 1)}`,
        params,
      );
      return page(
        rows.map((row) => parseJson<StoredTask>(row.record)),
        limit,
        start.order,
      );
    });
  }

  async submission(
    id: SubmissionId,
    context: Context,
  ): Promise<SubmissionRecord | undefined> {
    return this.read(context, async () => {
      const row = await get<{ record: string }>(
        this.pool,
        `SELECT record FROM ${this.tables.submissions} WHERE storage_id = $1 AND id = $2`,
        [this.storageId, id],
      );
      return row === undefined
        ? undefined
        : parseJson<SubmissionRecord>(row.record);
    });
  }

  async scanSubmissions(
    query: SubmissionQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<SubmissionRecord, Cursor>> {
    return this.read(context, async () => {
      const start = scanStart(query, cursor, "ascending");
      const params: unknown[] = [];
      const scan = scanSql(params, start);
      const clauses = [
        `storage_id = ${bind(params, this.storageId)}`,
        scan.clause,
      ];
      if (query.conversationId !== undefined) {
        clauses.push(`conversation_id = ${bind(params, query.conversationId)}`);
      }
      if (query.status !== undefined) {
        clauses.push(`status = ${bind(params, query.status)}`);
      }
      const rows = await all<{ record: string }>(
        this.pool,
        `SELECT record FROM ${this.tables.submissions} WHERE ${clauses.join(" AND ")}
          ORDER BY id ${scan.direction} LIMIT ${bind(params, limit + 1)}`,
        params,
      );
      return page(
        rows.map((row) => parseJson<SubmissionRecord>(row.record)),
        limit,
        start.order,
      );
    });
  }

  async submissionByRequest(
    conversationId: ConversationId,
    requestId: string,
    context: Context,
  ): Promise<SubmissionRecord | undefined> {
    return this.read(context, async () => {
      const row = await get<{ record: string }>(
        this.pool,
        `SELECT record FROM ${this.tables.submissions}
          WHERE storage_id = $1 AND conversation_id = $2 AND request_id = $3`,
        [this.storageId, conversationId, encodeIndexedString(requestId)],
      );
      return row === undefined
        ? undefined
        : parseJson<SubmissionRecord>(row.record);
    });
  }

  async findDocument(
    address: DocumentAddress,
    at: DocumentPoint,
    context: Context,
  ): Promise<DocumentRecord | undefined> {
    return this.read(context, async () => {
      const params: unknown[] = [this.storageId];
      const row = await get<{ record: string }>(
        this.pool,
        `SELECT record FROM ${this.tables.documents}
          WHERE storage_id = $1 AND ${addressSql(params, address)} AND ${aliveSql(params, at)}
          ORDER BY created_at DESC LIMIT 1`,
        params,
      );
      return row === undefined
        ? undefined
        : parseJson<DocumentRecord>(row.record);
    });
  }

  async document(
    id: DocumentId,
    at: DocumentPoint,
    context: Context,
  ): Promise<StoredDocument | undefined> {
    // The record and revision queries must observe one committed state; a commit between them can replace the base.
    return this.read(context, () =>
      inTransaction(
        this.pool,
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
        (client) => this.materializeDocument(client, id, at),
      ),
    );
  }

  async scanDocuments(
    query: DocumentQuery,
    limit: number,
    cursor: Cursor | undefined,
    context: Context,
  ): Promise<Page<DocumentRecord, Cursor>> {
    return this.read(context, async () => {
      const after = cursor?.after;
      if (
        after !== undefined &&
        (typeof after !== "number" || !Number.isSafeInteger(after))
      ) {
        throw new StorageRequestError("Invalid storage cursor");
      }
      const scope = scopeColumns(query.scope);
      const params: unknown[] = [];
      const clauses = [
        `storage_id = ${bind(params, this.storageId)}`,
        `scope_kind = ${bind(params, scope.scopeKind)}`,
        `owner_id = ${bind(params, scope.ownerId)}`,
        `id > ${bind(params, after ?? -1)}`,
        aliveSql(params, query.at),
      ];
      if (query.kind !== undefined) {
        clauses.push(`kind = ${bind(params, encodeIndexedString(query.kind))}`);
      }
      const rows = await all<{ record: string }>(
        this.pool,
        `SELECT record FROM ${this.tables.documents} WHERE ${clauses.join(" AND ")}
          ORDER BY id LIMIT ${bind(params, limit + 1)}`,
        params,
      );
      return page(
        rows.map((row) => parseJson<DocumentRecord>(row.record)),
        limit,
      );
    });
  }

  close(_context: unknown): Promise<void> {
    if (this.closing === undefined) {
      this.closed = true;
      this.closing = (async () => {
        if (this.admitted > 0) {
          await new Promise<void>((resolve) => {
            this.drained = resolve;
          });
        }
        if (this.ownsPool) {
          await this.pool.end();
        }
      })();
    }
    return this.closing;
  }

  /**
   * Whether this storage still owns its key: one read of the owner token, without a lock. A host checks it before
   * serving from a Harness's memory, which a later opener's commits never reach. A read-only storage never owns.
   * Not retried: no Session fails with it, and a host answers its transient failure as unavailable.
   */
  async isOwner(): Promise<boolean> {
    const ownerToken = this.ownerToken;
    if (ownerToken === undefined) return false;
    return this.admit(async () => {
      const storage = await get<{ owner_token: string | null }>(
        this.pool,
        `SELECT owner_token FROM ${this.tables.durableStorages} WHERE storage_id = $1`,
        [this.storageId],
      );
      if (storage === undefined) {
        throw new Error(`Durable Postgres storage ${this.name()} is missing`);
      }
      return storage.owner_token === ownerToken;
    });
  }

  /**
   * The seq of the newest commit this storage knows is stored: the storage's at open, then each of its own. A Session
   * publishes a commit after storing it, so a Harness's `wake()` can lag it (`recordWake`).
   */
  committedSeq(): number {
    return this.storedSeq;
  }

  /**
   * Record when this storage next needs a running process (`Harness.wake()`), for a process that does not have it open
   * to find (`postgres-wakes.ts`). Fenced like a commit: a storage that lost ownership writes nothing, and the new
   * owner's Harness records its own.
   *
   * `wake` reflects every commit of this storage through `seenSeq`: for a Harness, the last commit it had published
   * (`CommitPublication.seq`) when `wake` was read, which can be behind the last one stored. A commit that writes a task
   * marks the storage active with its seq (`commitOnce`); the wake clears that mark only when `seenSeq` reaches that
   * commit, so a wake that has not seen it, landing after it, leaves the storage active (`superseded`). The `UPDATE`
   * waits for a commit's lock on the storage row and then reads the row that commit left.
   *
   * Not retried. A closed storage records nothing. A record waiting on a lock fails after the pool's connection
   * timeout (`boundedWriteTimeout`), so `close()`, which waits for it, does too.
   */
  async recordWake(wake: Wake, seenSeq: number): Promise<WakeRecord> {
    const ownerToken = this.ownerToken;
    if (ownerToken === undefined || this.closed) return "not_owner";
    return this.admit(() =>
      inTransaction(this.pool, "BEGIN", async (client) => {
        await client.query(
          `SELECT pg_catalog.set_config('statement_timeout'::text, $1::text, true)`,
          [boundedWriteTimeout(this.pool)],
        );
        const row = await get<{ superseded: boolean }>(
          client,
          `UPDATE ${this.tables.durableStorages}
            SET wake_active = $3 OR wake_seq > $2, wake_at = $4
            WHERE storage_id = $1 AND owner_token = $5
            RETURNING wake_seq > $2 AS superseded`,
          [this.storageId, seenSeq, wake.active, wake.at ?? null, ownerToken],
        );
        if (row === undefined) return "not_owner";
        return row.superseded ? "superseded" : "recorded";
      }),
    );
  }

  /** Run one operation; `close()` waits for admitted operations so none reaches an ended pool. */
  private async admit<T>(operation: () => Promise<T>): Promise<T> {
    this.assertOpen();
    this.admitted++;
    try {
      return await operation();
    } finally {
      if (--this.admitted === 0) {
        this.drained?.();
      }
    }
  }

  /** Run one read, retried on a transient failure; a read has no durable effect, so any attempt may be repeated. */
  private read<T>(
    context: Context | undefined,
    operation: () => Promise<T>,
  ): Promise<T> {
    return this.admit(() =>
      this.retrying(operation, isTransientFailure, context),
    );
  }

  /**
   * Run `attempt` until it succeeds, or until it fails with an error `retryable` refuses, `transientRetryMs` after its
   * first failure, once the caller is cancelled or once the storage is closing; then reject with the last error. The
   * window starts at the first failure rather than the first attempt, since a pool wait can outlast it.
   */
  private async retrying<T>(
    attempt: () => Promise<T>,
    retryable: (error: unknown) => boolean,
    context: Context | undefined,
  ): Promise<T> {
    const signal = context?.abortSignal;
    let deadline: number | undefined;
    for (let delayMs = firstRetryDelayMs; ;) {
      try {
        return await attempt();
      } catch (error) {
        deadline ??= performance.now() + this.transientRetryMs;
        if (
          !retryable(error) ||
          this.closed ||
          signal?.aborted === true ||
          performance.now() + delayMs >= deadline
        ) {
          throw error;
        }
        try {
          await sleep(delayMs, undefined, { signal });
        } catch {
          throw error;
        }
        delayMs = Math.min(delayMs * 2, maxRetryDelayMs);
      }
    }
  }

  /** The storage's key and schema, for error messages. */
  private name() {
    return `${JSON.stringify(this.storageKey)} in ${this.tables.schema}`;
  }

  private assertOpen() {
    if (this.closed) {
      throw new Error("PostgresStorage is closed");
    }
  }

  private async readConversation(
    id: ConversationId,
  ): Promise<ConversationRecord | undefined> {
    const row = await get<{ record: string }>(
      this.pool,
      `SELECT record FROM ${this.tables.conversations} WHERE storage_id = $1 AND id = $2`,
      [this.storageId, id],
    );
    return row === undefined
      ? undefined
      : parseJson<ConversationRecord>(row.record);
  }

  /** A conversation named by a read request; an unknown one is the caller's error. */
  private async knownConversation(
    id: ConversationId,
  ): Promise<ConversationRecord> {
    const conversation = await this.readConversation(id);
    if (conversation === undefined) {
      throw new StorageRequestError(`Unknown conversation: ${id}`);
    }
    return conversation;
  }

  /** A fork parent the Session committed earlier; conversations are immutable, so it is always present. */
  private async requireConversation(
    id: ConversationId,
  ): Promise<ConversationRecord> {
    const conversation = await this.readConversation(id);
    if (conversation === undefined) {
      throw new Error(`Fork parent conversation ${id} is missing`);
    }
    return conversation;
  }

  private async materializeDocument(
    executor: Executor,
    id: DocumentId,
    at: DocumentPoint,
  ): Promise<StoredDocument | undefined> {
    const row = await get<{ record: string }>(
      executor,
      `SELECT record FROM ${this.tables.documents} WHERE storage_id = $1 AND id = $2`,
      [this.storageId, id],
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
    const base = await get<{ seq: string; version: number; content: string }>(
      executor,
      `SELECT seq, version, content FROM ${this.tables.documentRevisions}
        WHERE storage_id = $1 AND document_id = $2 AND kind = 'base' AND seq <= $3 ORDER BY seq DESC LIMIT 1`,
      [this.storageId, id, upper],
    );
    if (base === undefined) {
      throw new Error(`Document ${id} is missing a required base`);
    }
    let value = parseJson<JsonObject>(base.content);
    const tail = await all<{ kind: string; version: number; content: string }>(
      executor,
      `SELECT kind, version, content FROM ${this.tables.documentRevisions}
        WHERE storage_id = $1 AND document_id = $2 AND seq > $3 AND seq <= $4 ORDER BY seq`,
      [this.storageId, id, base.seq, upper],
    );
    for (const revision of tail) {
      if (revision.kind !== "delta" || revision.version !== base.version) {
        throw new Error(
          `Document ${id} crosses a stored version boundary without a base`,
        );
      }
      value = apply(value, parseJson<Op[]>(revision.content));
    }
    return {
      record,
      version: base.version,
      value,
      deltasSinceBase: tail.length,
    };
  }

  private candidateNextId(writes: readonly StorageWrite[]) {
    let nextId = this.nextId;
    for (const write of writes) {
      const id = writeId(write);
      if (id !== undefined) {
        nextId = Math.max(nextId, id + 1);
      }
    }
    return nextId;
  }

  /**
   * Check every written ID against the global namespace, then claim the new ones. SQLite checks and claims one row at a
   * time; here it is one `SELECT` and one `INSERT` per commit, since each statement is a network round trip.
   */
  /** Durable's ID rules for one batch; returns the IDs it claims that no earlier commit stored. */
  private async checkGlobalIds(
    executor: Executor,
    writes: readonly StorageWrite[],
  ): Promise<[number, RecordType][]> {
    const claimed = new Map<number, RecordType>();
    const ordered: { id: number; type: RecordType }[] = [];
    for (const write of writes) {
      if (
        write.type === "document.change" ||
        write.type === "document.retire"
      ) {
        continue;
      }
      const document =
        write.type === "document.create" || write.type === "document.copy";
      ordered.push({
        id: document ? write.record.id : write.value.id,
        type: document ? "document" : write.type,
      });
    }
    if (ordered.length === 0) {
      return [];
    }
    const existing = new Map(
      (
        await all<{ id: string; record_type: RecordType }>(
          executor,
          `SELECT id, record_type FROM ${this.tables.recordIds} WHERE storage_id = $1 AND id = ANY($2::bigint[])`,
          [this.storageId, ordered.map(({ id }) => id)],
        )
      ).map((row) => [Number(row.id), row.record_type]),
    );
    for (const { id, type } of ordered) {
      const stored = existing.get(id);
      const earlier = claimed.get(id);
      if (type === "conversation" || type === "entry" || type === "document") {
        if (stored !== undefined) {
          throw new Error(`ID ${id} already belongs to ${stored}`);
        }
        if (earlier !== undefined) {
          throw new Error(`ID ${id} is written more than once`);
        }
      } else {
        if (stored !== undefined && stored !== type) {
          throw new Error(`ID ${id} already belongs to ${stored}`);
        }
        if (earlier !== undefined && earlier !== type) {
          throw new Error(`ID ${id} is written as two record types`);
        }
      }
      claimed.set(id, type);
    }
    return [...claimed].filter(([id]) => !existing.has(id));
  }

  private async insertRecordIds(
    executor: Executor,
    fresh: readonly [number, RecordType][],
  ) {
    if (fresh.length > 0) {
      await executor.query(
        `INSERT INTO ${this.tables.recordIds} (storage_id, id, record_type)
          SELECT $1, * FROM ROWS FROM (pg_catalog.unnest($2::bigint[]), pg_catalog.unnest($3::text[]))`,
        [
          this.storageId,
          fresh.map(([id]) => id),
          fresh.map(([, type]) => type),
        ],
      );
    }
  }

  private async checkDocumentActions(
    executor: Executor,
    actions: ReadonlyMap<DocumentId, DocumentAction>,
  ) {
    const liveCounts = new Map<string, number>();
    for (const [id, action] of actions) {
      if (action.copy !== undefined && actions.has(action.copy.id)) {
        throw new Error(
          `Document copy ${id} source is changed in the copy batch`,
        );
      }
      const row = await get<{ record: string }>(
        executor,
        `SELECT record FROM ${this.tables.documents} WHERE storage_id = $1 AND id = $2`,
        [this.storageId, id],
      );
      const existing =
        row === undefined ? undefined : parseJson<DocumentRecord>(row.record);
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
        const previous = await get<{ version: number }>(
          executor,
          `SELECT version FROM ${this.tables.documentRevisions}
            WHERE storage_id = $1 AND document_id = $2 ORDER BY seq DESC LIMIT 1`,
          [this.storageId, id],
        );
        if (previous === undefined) {
          throw new Error(`Document ${id} delta has no base`);
        }
        if (previous.version !== action.content.version) {
          throw new Error(`Document ${id} version transition requires a base`);
        }
      }
      const record = action.create ?? existing;
      if (record === undefined) {
        continue;
      }
      const key = addressKey(record);
      let live = liveCounts.get(key);
      if (live === undefined) {
        const params: unknown[] = [this.storageId];
        const current = await get<{ id: string }>(
          executor,
          `SELECT id FROM ${this.tables.documents}
            WHERE storage_id = $1 AND ${addressSql(params, record)} AND retired_at IS NULL LIMIT 1`,
          params,
        );
        live = current === undefined ? 0 : 1;
      }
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
  }

  private async applyTableWrite(
    executor: Executor,
    write: StorageWrite,
    seq: Seq,
  ) {
    switch (write.type) {
      case "conversation":
        await executor.query(
          `INSERT INTO ${this.tables.conversations} (storage_id, id, owner_conversation_id, owner_task_id, record)
            VALUES ($1, $2, $3, $4, $5)`,
          [
            this.storageId,
            write.value.id,
            write.value.owner?.conversationId ?? null,
            write.value.owner?.taskId ?? null,
            encodeJson(write.value),
          ],
        );
        break;
      case "entry":
        await executor.query(
          `INSERT INTO ${this.tables.entries} (storage_id, id, conversation_id, head, commit_seq, record)
            VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            this.storageId,
            write.value.id,
            write.value.conversationId,
            write.value.head ?? null,
            seq,
            encodeJson(write.value),
          ],
        );
        break;
      case "task":
        await executor.query(
          `INSERT INTO ${this.tables.tasks}
            (storage_id, id, conversation_id, kind, status, abort_requested, background, record)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (storage_id, id) DO UPDATE SET conversation_id = excluded.conversation_id, kind = excluded.kind,
            status = excluded.status, abort_requested = excluded.abort_requested,
            background = excluded.background, record = excluded.record`,
          [
            this.storageId,
            write.value.id,
            write.value.conversationId,
            encodeIndexedString(write.value.kind),
            write.value.state.status,
            write.value.abortRequested,
            write.value.background,
            encodeJson(write.value),
          ],
        );
        break;
      case "submission":
        await executor.query(
          `INSERT INTO ${this.tables.submissions} (storage_id, id, conversation_id, request_id, status, record)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (storage_id, id) DO UPDATE SET conversation_id = excluded.conversation_id,
            request_id = excluded.request_id, status = excluded.status, record = excluded.record`,
          [
            this.storageId,
            write.value.id,
            write.value.conversationId,
            write.value.requestId === undefined
              ? null
              : encodeIndexedString(write.value.requestId),
            write.value.status,
            encodeJson(write.value),
          ],
        );
        break;
      case "document.create":
      case "document.copy":
      case "document.change":
      case "document.retire":
        break;
    }
  }

  private async applyDocumentActions(
    executor: Executor,
    actions: ReadonlyMap<DocumentId, DocumentAction>,
    seq: Seq,
  ) {
    for (const [id, action] of actions) {
      // Copies are resolved to their content by `resolveCopies()`.
      const content = action.content;
      let record: DocumentRecord;
      if (action.create !== undefined) {
        record = {
          ...action.create,
          createdAt: seq,
          ...(action.retire ? { retiredAt: seq } : {}),
        } as DocumentRecord;
        const parts = addressParts(record);
        await executor.query(
          `INSERT INTO ${this.tables.documents}
            (storage_id, id, kind, family, key_value, scope_kind, owner_id, created_at, retired_at, record)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            this.storageId,
            id,
            parts.kind,
            parts.family,
            parts.keyValue,
            parts.scopeKind,
            parts.ownerId,
            seq,
            action.retire ? seq : null,
            encodeJson(record),
          ],
        );
      } else {
        const row = await get<{ record: string }>(
          executor,
          `SELECT record FROM ${this.tables.documents} WHERE storage_id = $1 AND id = $2`,
          [this.storageId, id],
        );
        if (row === undefined) {
          throw new Error(`Unknown document: ${id}`);
        }
        record = parseJson<DocumentRecord>(row.record);
      }
      if (content !== undefined) {
        if (content.kind === "base" && isCurrentOnly(record)) {
          await executor.query(
            `DELETE FROM ${this.tables.documentRevisions} WHERE storage_id = $1 AND document_id = $2`,
            [this.storageId, id],
          );
        }
        await executor.query(
          `INSERT INTO ${this.tables.documentRevisions} (storage_id, document_id, seq, kind, version, content)
            VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            this.storageId,
            id,
            seq,
            content.kind,
            content.version,
            encodeJson(content.kind === "base" ? content.value : content.ops),
          ],
        );
      }
      if (action.retire) {
        if (action.create === undefined) {
          record = { ...record, retiredAt: seq };
          await executor.query(
            `UPDATE ${this.tables.documents} SET retired_at = $2, record = $3 WHERE storage_id = $1 AND id = $4`,
            [this.storageId, seq, encodeJson(record), id],
          );
        }
        if (isCurrentOnly(record)) {
          await executor.query(
            `DELETE FROM ${this.tables.documentRevisions} WHERE storage_id = $1 AND document_id = $2`,
            [this.storageId, id],
          );
        }
      }
    }
  }

  /** Resolve each copy to a base of its source's state before this batch, which may not change the source. */
  private async resolveCopies(
    executor: Executor,
    actions: ReadonlyMap<DocumentId, DocumentAction>,
  ) {
    for (const [id, action] of actions) {
      if (action.copy !== undefined && action.create !== undefined) {
        action.content = await this.copySource(
          executor,
          id,
          action.copy,
          action.create,
        );
      }
    }
  }

  /** The base a fork copy starts from: the source materialized at the cutoff, checked against the copied record. */
  private async copySource(
    executor: Executor,
    id: DocumentId,
    source: DocumentCopySource,
    create: DocumentCreate,
  ): Promise<DocumentContent> {
    try {
      const stored = await this.materializeDocument(
        executor,
        source.id,
        source.at,
      );
      if (stored === undefined) {
        throw new Error(`Fork source document ${source.id} cannot be read`);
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
          `Fork source document ${source.id} does not match the copied record`,
        );
      }
      return { kind: "base", version: stored.version, value: stored.value };
    } catch (error) {
      throw new Error(`Document copy ${id} was rejected`, { cause: error });
    }
  }
}
