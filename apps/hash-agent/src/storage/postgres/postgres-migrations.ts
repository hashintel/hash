/**
 * The app's PostgreSQL schema: one schema (`HASH_AGENT_POSTGRES_SCHEMA`) whose tables every Pi Durable storage shares,
 * each storage's rows scoped by its `storage_id`.
 *
 * DDL runs only in `migratePostgresSchema`, which the `migrate` script calls with the credentials it is invoked with;
 * runtime code never migrates. `verifyPostgresSchema` is the server's startup check (`main.ts`, before it listens): it
 * only reads the version, in a read-only transaction, and refuses a schema that is absent or at another version than
 * this build's.
 *
 * `schema_version` holds the version, in one row. The other tables follow Pi Durable's SQLite storage
 * (`dist/storage/sqlite/migrations.js` in `@earendil-works/pi-durable` 1.10.0), each row led by the `storage_id` it
 * belongs to. `conversations`, `entries`, `tasks`, `submissions` and `documents` hold each record whole, under a
 * primary key that finds it by ID, beside columns copied or derived from it as it is written; the record stays the
 * authority. The statements below say what each index is for.
 *
 * - `storages` is one row per storage: its key, the `storage_id` (its primary key) the other tables are scoped by, the
 *   `owner_token` of the storage open that may write it, and the ID and commit sequence counters. A commit locks this
 *   row to check the token, so the counters it advances share the lock rather than another row.
 * - The `conversation_id`, `actor_key` and `web_id` of `storages` say whose HASH conversation the storage holds: the ID
 *   the client names the conversation by, not the numeric Pi Durable ID the other tables call `conversation_id`, and
 *   the actor and web its `hash-agent.actor` document names. The commit that stores the root conversation writes them,
 *   once; they are null in a storage without a HASH root. The document stays the authority on who is admitted; the
 *   columns are for finding storages. The two agree for well-formed text without NUL. The server checks the
 *   conversation and web IDs for that and takes the actor's account ID from hash-api, a UUID, as it is: a lone
 *   surrogate in one would be stored as U+FFFD in the column alone, and a NUL would fail the commit.
 * - `record_ids` says which type of record holds each ID. IDs are unique across the types, and a commit looks up the
 *   IDs it claims here, by primary key, to refuse one that another record holds. A task or submission keeps its ID when
 *   it is written again.
 * - Records stay JSON text, checked with `IS JSON`: raw provider proposals, private thinking and prose may hold the
 *   `\u0000` and lone-surrogate escapes `JSON.stringify` writes, which `jsonb` refuses, and `pg` would parse a `json`
 *   column on read.
 * - Conversation IDs, actor keys, web IDs, request IDs, document kinds and document keys have no length limit here, and
 *   a B-tree entry holds at most about 2.7 kB, so the indexes over them key a 64-bit hash (`hashTextKey`); lookups
 *   compare the text itself as well. `storage_key` is indexed as it is, which bounds its length: this app passes a
 *   SHA-256 hash.
 * - `entries` adds to Pi Durable's columns `kind`, `by_task_id` (the task that wrote the entry) and four flags that say
 *   what its record holds (`postgres-entry-flags.ts`): `is_send`, `is_comment`, `has_version_load` and
 *   `is_ledger_commit`. They are booleans because a tool name is whatever the model sent, of any length. `commit_seq`
 *   is the commit's, not the record's. `kind` is plain text, where Pi Durable's SQLite storage keeps it in the record
 *   alone: an entry whose kind contains NUL fails to store, and a lone surrogate in one is stored as U+FFFD in the
 *   column while the record keeps it. No kind this app writes holds either.
 * - `tasks` adds `assistant_id`, the assistant entry a model-issued `pi.tool` task answers (`taskAssistantId`), and
 *   `submissions` adds `type` and `answer_id`, the answer a `done` input shares (`submissionAnswerId`).
 * - `document_revisions` holds what a document is rebuilt from, not records: whole values (a `base`) and operations on
 *   the revision before (a `delta`), each at the `seq` of the commit that wrote it, with the `version` of the
 *   document's definition. A document that keeps only its current state loses its older revisions at each new base and
 *   all of them when it is retired. The primary key finds the newest revision, and those after a base in order.
 * - Tool results are read by assistant entry, newest first (`completedToolResults`). Over a long range,
 *   `tasks_by_assistant` and `entries_by_task` together let PostgreSQL stop once it has a page; with either alone it
 *   still reads the whole range of the other table. Over a short range they gain little, and can make the read slower
 *   by a fraction of a millisecond.
 * - No index leads to these filters, which are applied to the rows another condition selects: `owner_conversation_id`
 *   of `conversations`; `kind` and the record's text of `entries`; `kind`, `abort_requested` and `background` of
 *   `tasks`; `type` of `submissions`; and, in a scan, `kind`, `created_at` and `retired_at` of `documents`.
 *
 * Derived from MIT-licensed Pi Durable; see `NOTICE.md` at the app root for its copyright and permission notice.
 */
/* oxlint-disable eslint/no-await-in-loop -- A migration's statements run in order on one client in one transaction. */
import { assertSchemaName } from "./postgres-config.ts";

import type { SubmissionRecord } from "@earendil-works/pi-durable";
import type { ClientBase } from "pg";

export type PostgresTables = {
  readonly schema: string;
  readonly schemaVersion: string;
  readonly storages: string;
  readonly recordIds: string;
  readonly conversations: string;
  readonly entries: string;
  readonly tasks: string;
  readonly submissions: string;
  readonly documents: string;
  readonly documentRevisions: string;
};

/** The qualified names of the app's tables in `schema`, for interpolation into SQL. */
export const postgresTables = (schema: string): PostgresTables => {
  assertSchemaName(schema);
  const table = (name: string) => `"${schema}".${name}`;
  return {
    schema,
    schemaVersion: table("schema_version"),
    storages: table("storages"),
    recordIds: table("record_ids"),
    conversations: table("conversations"),
    entries: table("entries"),
    tasks: table("tasks"),
    submissions: table("submissions"),
    documents: table("documents"),
    documentRevisions: table("document_revisions"),
  };
};

/**
 * The bounded index key of a text column or expression: PostgreSQL's built-in, immutable 64-bit text hash, named in
 * `pg_catalog` so no function of that name on the search path is chosen instead. A query matches an index on it by
 * writing the same expression, and compares the text itself as well.
 */
export const hashTextKey = (expression: string) =>
  `pg_catalog.hashtextextended(${expression}, 0)`;

/** The kind of Pi's native tool tasks (`pi-durable/dist/harness/tool.js`). */
const piToolTaskKind = "pi.tool";

/**
 * The derived `assistant_id` of a task: for a model-issued Pi tool task (kind `pi.tool`, input `{ kind: "model",
 * assistant }`), the assistant entry whose tool call it runs, when that is a valid entry ID (a positive safe integer).
 * `null` for every other task, whatever its input holds: the input stays opaque, in the record alone.
 */
export const taskAssistantId = (record: {
  readonly kind: string;
  readonly input?: unknown;
}) => {
  const input = record.input;
  return record.kind === piToolTaskKind &&
    typeof input === "object" &&
    input !== null &&
    "kind" in input &&
    input.kind === "model" &&
    "assistant" in input &&
    Number.isSafeInteger(input.assistant) &&
    (input.assistant as number) > 0
    ? (input.assistant as number)
    : null;
};

/** The answer a submission is `done` with, its derived `answer_id`. */
export const submissionAnswerId = (record: SubmissionRecord) =>
  record.type === "input" && record.status === "done" ? record.answer : null;

type PostgresMigration = {
  readonly version: number;
  readonly statements: (tables: PostgresTables) => readonly string[];
};

/** The schema's history, in order. Never change a migration once released; add the next one. */
const migrations: readonly PostgresMigration[] = [
  {
    version: 1,
    statements: (tables) => [
      `CREATE TABLE ${tables.storages} (
        storage_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        storage_key TEXT NOT NULL UNIQUE,
        owner_token TEXT NOT NULL,
        next_id BIGINT NOT NULL CHECK (next_id > 0),
        next_seq BIGINT NOT NULL CHECK (next_seq > 0),
        conversation_id TEXT,
        actor_key TEXT,
        web_id TEXT,
        CHECK (num_nulls(conversation_id, actor_key, web_id) IN (0, 3))
      )`,
      // The storages of one HASH conversation ID, whoever its actor is.
      `CREATE INDEX storages_by_conversation_hash ON ${tables.storages} ((${hashTextKey("conversation_id")}))`,
      // The storages of one actor in one web.
      `CREATE INDEX storages_by_actor_web_hash
        ON ${tables.storages} ((${hashTextKey("actor_key")}), (${hashTextKey("web_id")}))`,
      `CREATE TABLE ${tables.recordIds} (
        storage_id BIGINT NOT NULL,
        id BIGINT NOT NULL,
        record_type TEXT NOT NULL CHECK (record_type IN ('conversation', 'entry', 'task', 'submission', 'document')),
        PRIMARY KEY (storage_id, id)
      )`,
      `CREATE TABLE ${tables.conversations} (
        storage_id BIGINT NOT NULL,
        id BIGINT NOT NULL,
        owner_conversation_id BIGINT,
        owner_task_id BIGINT,
        record TEXT NOT NULL CHECK (record IS JSON),
        PRIMARY KEY (storage_id, id)
      )`,
      // `scanConversations` by owner task.
      `CREATE INDEX conversations_by_owner_task ON ${tables.conversations} (storage_id, owner_task_id, id)`,
      `CREATE TABLE ${tables.entries} (
        storage_id BIGINT NOT NULL,
        id BIGINT NOT NULL,
        conversation_id BIGINT NOT NULL,
        head BIGINT,
        commit_seq BIGINT NOT NULL,
        kind TEXT NOT NULL,
        by_task_id BIGINT,
        is_send BOOLEAN NOT NULL DEFAULT false,
        is_comment BOOLEAN NOT NULL DEFAULT false,
        has_version_load BOOLEAN NOT NULL DEFAULT false,
        is_ledger_commit BOOLEAN NOT NULL DEFAULT false,
        record TEXT NOT NULL CHECK (record IS JSON),
        PRIMARY KEY (storage_id, id)
      )`,
      // A conversation's entries in ID order: `scanEntries` and the snapshot reads.
      `CREATE INDEX entries_by_conversation ON ${tables.entries} (storage_id, conversation_id, id)`,
      // The newest entry with a `head`, at or before an ID: `findLatestHeadMarker` and `latestHeadMarker`.
      `CREATE INDEX entry_heads_by_conversation ON ${tables.entries} (storage_id, conversation_id, id)
        WHERE head IS NOT NULL`,
      // Placed sends: the newest, or the newest spoken one (`NOT is_comment`), optionally before an ID; those in an ID range;
      // the nearest one before or after an ID.
      `CREATE INDEX entries_sends ON ${tables.entries} (storage_id, conversation_id, id) WHERE is_send`,
      // The newest send with a `versionLoad`, optionally before an ID. Through `entries_sends`, a conversation without one
      // would read every send.
      `CREATE INDEX entries_version_loads ON ${tables.entries} (storage_id, conversation_id, id)
        WHERE has_version_load`,
      // Tasks' non-error `ledger_commit` results in ID order, for the Ledger fold.
      `CREATE INDEX entries_ledger_commits ON ${tables.entries} (storage_id, conversation_id, id)
        WHERE is_ledger_commit`,
      // The result of each tool task that `tasks_by_assistant` finds: `completedToolResults`.
      `CREATE INDEX entries_by_task ON ${tables.entries} (storage_id, by_task_id) WHERE by_task_id IS NOT NULL`,
      `CREATE TABLE ${tables.tasks} (
        storage_id BIGINT NOT NULL,
        id BIGINT NOT NULL,
        conversation_id BIGINT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL
          CHECK (status IN ('pending', 'running', 'waiting', 'sleeping', 'completing', 'terminal')),
        abort_requested BOOLEAN NOT NULL,
        background BOOLEAN NOT NULL,
        assistant_id BIGINT,
        record TEXT NOT NULL CHECK (record IS JSON),
        PRIMARY KEY (storage_id, id)
      )`,
      // `scanTasks` by status.
      `CREATE INDEX tasks_by_status ON ${tables.tasks} (storage_id, status, id)`,
      // `scanTasks` by conversation.
      `CREATE INDEX tasks_by_conversation ON ${tables.tasks} (storage_id, conversation_id, id)`,
      // Tasks that are not `terminal`: one conversation's (`liveTasks`), or every storage's, to find the work a stopped
      // server left.
      `CREATE INDEX tasks_unfinished ON ${tables.tasks} (storage_id, conversation_id, id)
        WHERE status <> 'terminal'`,
      // Model-issued tool tasks by assistant entry, newest first: `completedToolResults`.
      `CREATE INDEX tasks_by_assistant ON ${tables.tasks} (storage_id, assistant_id DESC, id DESC)
        WHERE assistant_id IS NOT NULL`,
      `CREATE TABLE ${tables.submissions} (
        storage_id BIGINT NOT NULL,
        id BIGINT NOT NULL,
        conversation_id BIGINT NOT NULL,
        request_id TEXT,
        type TEXT NOT NULL CHECK (type IN ('input', 'write', 'continue')),
        status TEXT NOT NULL CHECK (status IN ('queued', 'placed', 'done', 'unanswered')),
        answer_id BIGINT,
        record TEXT NOT NULL CHECK (record IS JSON),
        PRIMARY KEY (storage_id, id)
      )`,
      // `submissionByRequest`.
      `CREATE INDEX submissions_by_request_hash
        ON ${tables.submissions} (storage_id, conversation_id, (${hashTextKey("request_id")}))`,
      // A conversation's submissions in ID order: `scanSubmissions`, `terminalSubmissionCutoff` and the snapshot reads.
      `CREATE INDEX submissions_by_conversation ON ${tables.submissions} (storage_id, conversation_id, id)`,
      // `scanSubmissions` by status.
      `CREATE INDEX submissions_by_status ON ${tables.submissions} (storage_id, status, id)`,
      // The `done` submissions that share an answer: `doneSubmissionsAnswering`.
      `CREATE INDEX submissions_by_answer ON ${tables.submissions} (storage_id, conversation_id, answer_id)
        WHERE answer_id IS NOT NULL`,
      `CREATE TABLE ${tables.documents} (
        storage_id BIGINT NOT NULL,
        id BIGINT NOT NULL,
        kind TEXT NOT NULL,
        family BOOLEAN NOT NULL,
        key_value TEXT NOT NULL,
        scope_kind TEXT NOT NULL CHECK (scope_kind IN ('session', 'conversation', 'task')),
        owner_id BIGINT NOT NULL,
        created_at BIGINT NOT NULL,
        retired_at BIGINT,
        record TEXT NOT NULL CHECK (record IS JSON),
        PRIMARY KEY (storage_id, id)
      )`,
      // A document by its address, current or as of a commit.
      `CREATE INDEX documents_by_address_hash ON ${tables.documents}
        (storage_id, (${hashTextKey("kind")}), scope_kind, owner_id, family, (${hashTextKey("key_value")}), created_at DESC)`,
      // `scanDocuments`.
      `CREATE INDEX documents_by_scope ON ${tables.documents} (storage_id, scope_kind, owner_id, id)`,
      `CREATE TABLE ${tables.documentRevisions} (
        storage_id BIGINT NOT NULL,
        document_id BIGINT NOT NULL,
        seq BIGINT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('base', 'delta')),
        version BIGINT NOT NULL,
        content TEXT NOT NULL CHECK (content IS JSON),
        PRIMARY KEY (storage_id, document_id, seq)
      )`,
      // The newest base revision as of a commit, which a document is rebuilt from.
      `CREATE INDEX document_bases ON ${tables.documentRevisions} (storage_id, document_id, seq)
        WHERE kind = 'base'`,
    ],
  },
];

/** The schema version this build reads and writes. */
export const postgresSchemaVersion = migrations.at(-1)?.version ?? 0;

/**
 * How long `migratePostgresSchema` waits for any one lock, the migration lock or a table's, before it fails: long
 * enough for a concurrent migration to finish, short enough that a lock held for another reason fails visibly.
 */
const lockTimeoutMs = 30_000;

const sqlState = (error: unknown): string | undefined =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  typeof error.code === "string"
    ? error.code
    : undefined;

/** PostgreSQL's SQLSTATEs for a missing schema and a missing table. */
const undefinedSchemaOrTable = new Set(["3F000", "42P01"]);
/** PostgreSQL's SQLSTATE for a lock wait that ran past `lock_timeout`. */
const lockNotAvailable = "55P03";

const inTransaction = async <T>(
  client: ClientBase,
  begin: string,
  run: () => Promise<T>,
): Promise<T> => {
  await client.query(begin);
  try {
    const result = await run();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Preserve the failure that ended the transaction.
    }
    throw error;
  }
};

const readVersion = async (
  client: ClientBase,
  tables: PostgresTables,
): Promise<number | undefined> => {
  const { rows } = await client.query<{ version: number }>(
    `SELECT version FROM ${tables.schemaVersion} WHERE singleton`,
  );
  return rows[0]?.version;
};

type MigrationResult = {
  readonly schema: string;
  readonly from: number;
  readonly to: number;
};

/**
 * Create the app's schema, or bring it to `postgresSchemaVersion`, in one transaction on `client`, under a
 * transaction-scoped advisory lock so concurrent runs apply each migration once. A schema already current is left as
 * it is; a schema newer than this build is refused. Runs as `client`'s role, which must be allowed to create the
 * schema and its tables.
 */
export const migratePostgresSchema = async (
  client: ClientBase,
  schema: string,
): Promise<MigrationResult> => {
  const tables = postgresTables(schema);
  return inTransaction(client, "BEGIN", async () => {
    await client.query(
      "SELECT pg_catalog.set_config('lock_timeout'::text, $1::text, true)",
      [`${lockTimeoutMs}ms`],
    );
    try {
      await client.query(
        "SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1::text, 0::bigint))",
        [`hash-agent.migrate:${schema}`],
      );
    } catch (error) {
      if (sqlState(error) === lockNotAvailable) {
        throw new Error(
          `Another session held the migration lock of schema "${schema}" for more than ${lockTimeoutMs} ms.`,
          { cause: error },
        );
      }
      throw error;
    }

    await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${tables.schemaVersion} (
        singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
        version INTEGER NOT NULL CHECK (version >= 0)
      )`,
    );
    await client.query(
      `INSERT INTO ${tables.schemaVersion} (version) VALUES (0) ON CONFLICT DO NOTHING`,
    );
    const from = (await readVersion(client, tables)) ?? 0;
    if (from > postgresSchemaVersion) {
      throw new Error(
        `Schema "${schema}" is at version ${from}, newer than version ${postgresSchemaVersion} this build migrates to.`,
      );
    }
    let to = from;
    for (const migration of migrations) {
      if (migration.version <= from) {
        continue;
      }
      for (const statement of migration.statements(tables)) {
        await client.query(statement);
      }
      await client.query(
        `UPDATE ${tables.schemaVersion} SET version = $1 WHERE singleton`,
        [migration.version],
      );
      to = migration.version;
    }
    // The version the schema is at now: the last migration applied, or `from` when none was.
    return { schema, from, to };
  });
};

/** Why the app cannot run against a schema: absent, behind this build, or ahead of it. */
export class PostgresSchemaMismatch extends Error {
  readonly schema: string;
  readonly found: number | undefined;

  constructor(schema: string, found: number | undefined, cause?: unknown) {
    const migrate =
      "run `yarn workspace @apps/hash-agent migrate` with migrator credentials";
    super(
      found === undefined
        ? `Schema "${schema}" has no hash-agent schema version; ${migrate}.`
        : found < postgresSchemaVersion
          ? `Schema "${schema}" is at version ${found}, behind version ${postgresSchemaVersion} this build needs; ${migrate}.`
          : `Schema "${schema}" is at version ${found}, ahead of version ${postgresSchemaVersion} this build supports; deploy a build that supports it.`,
      cause === undefined ? undefined : { cause },
    );
    this.name = "PostgresSchemaMismatch";
    this.schema = schema;
    this.found = found;
  }
}

/**
 * Check that `schema` is at exactly the version this build needs, reading only, in a read-only transaction: the
 * server's startup check, which needs no privilege beyond reading `schema_version`. Throws `PostgresSchemaMismatch`
 * when the schema is absent or at another version; any other failure (a connection, a privilege) as it is.
 */
export const verifyPostgresSchema = async (
  client: ClientBase,
  schema: string,
): Promise<void> => {
  const tables = postgresTables(schema);
  let found: number | undefined;
  try {
    found = await inTransaction(client, "BEGIN READ ONLY", () =>
      readVersion(client, tables),
    );
  } catch (error) {
    if (undefinedSchemaOrTable.has(sqlState(error) ?? "")) {
      throw new PostgresSchemaMismatch(schema, undefined, error);
    }
    throw error;
  }
  if (found !== postgresSchemaVersion) {
    throw new PostgresSchemaMismatch(schema, found);
  }
};
