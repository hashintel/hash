/**
 * Postgres rendering of Pi Durable's SQLite schema (`dist/storage/sqlite/migrations.js` in 1.6.1), rendered by hand
 * version for version, in one Postgres schema shared by many storages.
 *
 * - **Pi Durable's track** (`durableMigrations`, versioned in `durable_schema` as SQLite versions it): the same nine
 *   tables, columns, `CHECK`s and indexes, plus one partition column, `storage_id`, which leads every primary key and
 *   index. `durable_metadata` is keyed by `storage_id` in place of SQLite's `singleton`, so one storage's rows across the
 *   tables are exactly one Pi Durable SQLite database's rows. The partition column is part of how each upstream version
 *   is rendered rather than a later migration, since every index an upstream version creates must lead with it.
 * - **The host's track** (`hostMigrations`, versioned in `durable_host_schema`): what SQLite has no counterpart for,
 *   starting with `durable_storages`, which maps each storage key to its `storage_id` and holds the owner fence, and
 *   then each storage's wake state and owning process, with `durable_processes` holding each process's heartbeat.
 *
 * Where the rendering differs from SQLite: `BOOLEAN` for SQLite's 0/1 integers, `BIGINT` for its integers (`next_id`
 * included, which SQLite keeps as text only because `node:sqlite` cannot read unsafe integers), no `STRICT`, and `IS JSON`
 * for SQLite's `json_valid`. Records stay JSON text rather than `json` or `jsonb`: `jsonb` rejects the `\u0000` and
 * lone-surrogate escapes that `JSON.stringify` writes, which the conformance suite stores, and `pg` would parse a `json`
 * column on read; `IS JSON` checks the text's syntax and accepts both escapes. These differences are the only ones
 * `test/integration/postgres-schema-drift.test.ts` allows, and it compares the catalogs after each version, so a new Pi
 * Durable migration, or one rendered as another version than upstream's, fails it until it is rendered here.
 *
 * Ported from MIT-licensed Pi Durable; see `NOTICE.md` at the app root for its copyright and permission notice.
 */

export type PostgresTables = {
  readonly schema: string;
  readonly durableSchema: string;
  readonly durableHostSchema: string;
  readonly durableStorages: string;
  readonly durableProcesses: string;
  readonly durableMetadata: string;
  readonly recordIds: string;
  readonly conversations: string;
  readonly entries: string;
  readonly tasks: string;
  readonly submissions: string;
  readonly documents: string;
  readonly documentRevisions: string;
};

export type PostgresMigration = {
  readonly version: number;
  readonly statements: readonly string[];
};

/** Schema names are interpolated into SQL, so only plain lowercase identifiers are accepted. */
const schemaNamePattern = /^[a-z_][a-z0-9_]{0,62}$/u;

export const createPostgresTables = (schema: string): PostgresTables => {
  if (!schemaNamePattern.test(schema)) {
    throw new Error(
      `Postgres schema name must match ${schemaNamePattern.source}: ${schema}`,
    );
  }
  const table = (name: string) => `"${schema}".${name}`;
  return {
    schema,
    durableSchema: table("durable_schema"),
    durableHostSchema: table("durable_host_schema"),
    durableStorages: table("durable_storages"),
    durableProcesses: table("durable_processes"),
    durableMetadata: table("durable_metadata"),
    recordIds: table("record_ids"),
    conversations: table("conversations"),
    entries: table("entries"),
    tasks: table("tasks"),
    submissions: table("submissions"),
    documents: table("documents"),
    documentRevisions: table("document_revisions"),
  };
};

/** Pi Durable's SQLite migrations, one Postgres migration per upstream version, partitioned by `storage_id`. */
export const durableMigrations = (
  tables: PostgresTables,
): readonly PostgresMigration[] => [
  {
    version: 1,
    statements: [
      `CREATE TABLE ${tables.durableMetadata} (
        storage_id BIGINT PRIMARY KEY,
        next_id BIGINT NOT NULL,
        next_seq BIGINT NOT NULL
      )`,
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
      `CREATE INDEX conversations_by_owner_conversation ON ${tables.conversations} (storage_id, owner_conversation_id, id)`,
      `CREATE INDEX conversations_by_owner_task ON ${tables.conversations} (storage_id, owner_task_id, id)`,
      `CREATE TABLE ${tables.entries} (
        storage_id BIGINT NOT NULL,
        id BIGINT NOT NULL,
        conversation_id BIGINT NOT NULL,
        head BIGINT,
        commit_seq BIGINT NOT NULL,
        record TEXT NOT NULL CHECK (record IS JSON),
        PRIMARY KEY (storage_id, id)
      )`,
      `CREATE INDEX entries_by_conversation ON ${tables.entries} (storage_id, conversation_id, id DESC)`,
      `CREATE INDEX entry_heads_by_conversation ON ${tables.entries} (storage_id, conversation_id, id DESC) WHERE head IS NOT NULL`,
      `CREATE TABLE ${tables.tasks} (
        storage_id BIGINT NOT NULL,
        id BIGINT NOT NULL,
        conversation_id BIGINT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL CONSTRAINT tasks_status_check
          CHECK (status IN ('pending', 'running', 'waiting', 'completing', 'terminal')),
        abort_requested BOOLEAN NOT NULL,
        background BOOLEAN NOT NULL,
        record TEXT NOT NULL CHECK (record IS JSON),
        PRIMARY KEY (storage_id, id)
      )`,
      `CREATE INDEX tasks_by_status ON ${tables.tasks} (storage_id, status, id)`,
      `CREATE INDEX tasks_by_conversation ON ${tables.tasks} (storage_id, conversation_id, id)`,
      `CREATE INDEX tasks_by_kind ON ${tables.tasks} (storage_id, kind, id)`,
      `CREATE INDEX tasks_by_abort_requested ON ${tables.tasks} (storage_id, abort_requested, id)`,
      `CREATE INDEX tasks_by_background ON ${tables.tasks} (storage_id, background, id)`,
      `CREATE TABLE ${tables.submissions} (
        storage_id BIGINT NOT NULL,
        id BIGINT NOT NULL,
        conversation_id BIGINT NOT NULL,
        request_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('queued', 'placed', 'done', 'unanswered')),
        record TEXT NOT NULL CHECK (record IS JSON),
        PRIMARY KEY (storage_id, id)
      )`,
      `CREATE INDEX submissions_by_request ON ${tables.submissions} (storage_id, conversation_id, request_id)`,
      `CREATE INDEX submissions_by_conversation ON ${tables.submissions} (storage_id, conversation_id, id)`,
      `CREATE INDEX submissions_by_status ON ${tables.submissions} (storage_id, status, id)`,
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
      `CREATE INDEX documents_by_address
        ON ${tables.documents} (storage_id, kind, scope_kind, owner_id, family, key_value, created_at DESC, retired_at)`,
      `CREATE INDEX documents_by_scope ON ${tables.documents} (storage_id, scope_kind, owner_id, id)`,
      `CREATE INDEX documents_by_scope_kind ON ${tables.documents} (storage_id, scope_kind, owner_id, kind, id)`,
      `CREATE TABLE ${tables.documentRevisions} (
        storage_id BIGINT NOT NULL,
        document_id BIGINT NOT NULL,
        seq BIGINT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('base', 'delta')),
        version INTEGER NOT NULL,
        content TEXT NOT NULL CHECK (content IS JSON),
        PRIMARY KEY (storage_id, document_id, seq)
      )`,
      `CREATE INDEX document_revisions_by_kind ON ${tables.documentRevisions} (storage_id, document_id, kind, seq DESC)`,
    ],
  },
  {
    // SQLite rebuilds the table to change its CHECK; Postgres changes the constraint in place.
    version: 2,
    statements: [
      `ALTER TABLE ${tables.tasks} DROP CONSTRAINT tasks_status_check`,
      `ALTER TABLE ${tables.tasks} ADD CONSTRAINT tasks_status_check
        CHECK (status IN ('pending', 'running', 'waiting', 'sleeping', 'completing', 'terminal'))`,
    ],
  },
];

/** The host's own tables, which Pi Durable's SQLite schema has no counterpart for. */
export const hostMigrations = (
  tables: PostgresTables,
): readonly PostgresMigration[] => [
  {
    // One row per storage: its key, the `storage_id` that partitions Pi Durable's tables, and the token of the
    // storage that owns it. Opening a storage takes ownership; a commit locks this row and checks the token.
    version: 1,
    statements: [
      `CREATE TABLE ${tables.durableStorages} (
        storage_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        storage_key TEXT NOT NULL UNIQUE,
        owner_token TEXT
      )`,
    ],
  },
  {
    // When each storage next needs a running process, so a process that has none of them open can find the ones to
    // resume: `wake_active` while work can run now, `wake_at` (Harness clock, epoch ms) for the earliest sleep. The
    // owning Harness writes them (`onWake`), and a commit that writes a task marks the storage active in its own
    // transaction (version 3). `owner_process` names the process that owns the storage, whose heartbeat in
    // `durable_processes` says whether it is still alive. Storages opened before this version are marked active when
    // they hold a pending or running task.
    version: 2,
    statements: [
      `ALTER TABLE ${tables.durableStorages}
        ADD COLUMN wake_active BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN wake_at BIGINT,
        ADD COLUMN owner_process TEXT`,
      `CREATE INDEX durable_storages_awake ON ${tables.durableStorages} (storage_id) WHERE wake_active`,
      `CREATE INDEX durable_storages_by_wake_at ON ${tables.durableStorages} (wake_at) WHERE wake_at IS NOT NULL`,
      `CREATE TABLE ${tables.durableProcesses} (
        process_id TEXT PRIMARY KEY,
        heartbeat_at TIMESTAMPTZ NOT NULL
      )`,
      `UPDATE ${tables.durableStorages} AS storages SET wake_active = true
        WHERE EXISTS (
          SELECT 1 FROM ${tables.tasks} AS tasks
          WHERE tasks.storage_id = storages.storage_id AND tasks.status IN ('pending', 'running')
        )`,
    ],
  },
  {
    // The seq of the last commit that marked the storage active. A commit that writes a task (a signal delivered, an
    // abort requested, a task created or ended) marks it, since any of them can make work due; a recorded wake clears
    // the mark only once the process recording it has seen that commit. Storages with any live task are marked, as
    // their last commit would have marked them; their next owner records what they actually wait for.
    version: 3,
    statements: [
      `ALTER TABLE ${tables.durableStorages} ADD COLUMN wake_seq BIGINT NOT NULL DEFAULT 0`,
      `UPDATE ${tables.durableStorages} AS storages SET wake_active = true
        WHERE EXISTS (
          SELECT 1 FROM ${tables.tasks} AS tasks
          WHERE tasks.storage_id = storages.storage_id AND tasks.status <> 'terminal'
        )`,
    ],
  },
];
