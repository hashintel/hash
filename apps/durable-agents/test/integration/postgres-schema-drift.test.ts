/**
 * Our Postgres tables are Pi Durable's SQLite tables for the installed version, but for the differences listed in
 * `renderingDifferences`.
 *
 * Pi Durable's own Node SQLite storage creates a fresh database, and its shape is read from SQLite's catalog
 * (`sqlite_master`, `pragma_table_info`, `pragma_index_list`, `pragma_index_xinfo`). `migratePostgresSchema` creates a
 * fresh Postgres schema, read from Postgres's (`information_schema`, `pg_constraint`, `pg_index`). The SQLite shape,
 * with every listed difference applied, must equal the Postgres shape: a table, column, nullability, `CHECK` value or
 * index that one side gains or loses without the other fails the test. SQLite's catalog does not hold `CHECK`s or a
 * partial index's `WHERE`, so those two are read from the statement text `sqlite_master` keeps.
 *
 * The shapes are compared after each version, a SQLite database migrated through it against a Postgres schema given our
 * rendering of the same versions, so a change rendered in another version than upstream's fails; and the schema
 * `migratePostgresSchema` creates, host tables beside, is compared with the fully migrated SQLite database.
 */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  applySqliteMigrations,
  CURRENT_SQLITE_SCHEMA_VERSION,
  SQLITE_MIGRATIONS,
} from "@earendil-works/pi-durable/storage/sqlite";
import {
  openNodeSqliteDatabase,
  openNodeSqliteStorage,
} from "@earendil-works/pi-durable/storage/sqlite/node";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import { migratePostgresSchema } from "../../src/storage/postgres/postgres-storage";
import {
  createPostgresTables,
  durableMigrations,
} from "../../src/storage/postgres/postgres-storage/migrations";
import { dropSchema } from "../postgres-storages";

type Column = {
  readonly name: string;
  readonly type: string;
  readonly notNull: boolean;
};

type Table = {
  readonly columns: readonly Column[];
  readonly primaryKey: readonly string[];
  readonly uniques: readonly (readonly string[])[];
  /**
   * Each `CHECK` in a canonical form (`canonicalCheck`), sorted: Postgres changes a `CHECK` by dropping and adding it,
   * which puts it last, where SQLite rebuilds the table in declaration order.
   */
  readonly checks: readonly string[];
};

type Index = {
  readonly table: string;
  /** Key columns in order, each with ` DESC` when descending. */
  readonly columns: readonly string[];
  readonly unique: boolean;
  readonly predicate: string | null;
};

type Shape = {
  readonly tables: Readonly<Record<string, Table>>;
  readonly indexes: Readonly<Record<string, Index>>;
};

/**
 * Every way our Postgres rendering is allowed to differ from Pi Durable's SQLite schema, each with its reason. Nothing
 * else may differ.
 */
const renderingDifferences = {
  /**
   * Every storage's rows share one set of tables, so `storage_id` leads every Pi Durable table's columns, primary key
   * and index. One storage's rows, without it, are one SQLite database's rows.
   */
  partitionColumn: { name: "storage_id", type: "bigint", notNull: true },
  /**
   * The migration-version table is per Postgres schema, as it is per SQLite database, so it is not partitioned. It is
   * chord's `applySqliteMigrations` table, rendered with Postgres `INTEGER`.
   */
  unpartitionedTables: ["durable_schema"],
  /**
   * SQLite's `durable_metadata` is one row keyed by `singleton = 1`; ours has one row per storage, keyed by
   * `storage_id`, so `singleton` and its `CHECK` go.
   */
  droppedColumns: { durable_metadata: ["singleton"] },
  /** SQLite's type names against Postgres's: integers are `BIGINT` (IDs and seqs reach past 2^31), text is `TEXT`. */
  typeNames: { INTEGER: "bigint", TEXT: "text" } as Readonly<
    Record<string, string>
  >,
  /** Columns rendered with another type than `typeNames` gives, with the reason for each. */
  columnTypes: {
    // SQLite keeps it as text only because `node:sqlite` cannot read unsafe integers; `pg` reads `BIGINT` as a string.
    "durable_metadata.next_id": "bigint",
    // SQLite's 0/1 integers, checked `IN (0, 1)`, are Postgres booleans.
    "tasks.abort_requested": "boolean",
    "tasks.background": "boolean",
    "documents.family": "boolean",
    // A content version, never an ID or seq.
    "document_revisions.version": "integer",
    // The version table keeps the shape of chord's, in Postgres `INTEGER`.
    "durable_schema.singleton": "integer",
    "durable_schema.version": "integer",
  } as Readonly<Record<string, string>>,
  /** `CHECK`s that a Postgres type already enforces: a boolean column needs no `IN (0, 1)`. */
  droppedChecks: [/^\w+ IN \(0, 1\)$/u],
  /**
   * `CHECK`s rendered in Postgres's own words. Records stay JSON text, as in SQLite, since `jsonb` would reject the
   * `\u0000` and lone-surrogate escapes that `JSON.stringify` writes; `IS JSON` checks the text's syntax as `json_valid`
   * does, and accepts both.
   */
  renderedChecks: [
    { sqlite: /^json_valid\((\w+)\)$/u, postgres: "$1 IS JSON" },
  ],
  /**
   * SQLite's tables are `STRICT`; Postgres has no counterpart, since its columns are always typed. The test asserts the
   * SQLite side is `STRICT` throughout, so this entry stays true.
   */
  strictTables: true,
  /**
   * SQLite's catalog reports an `INTEGER PRIMARY KEY` column as nullable, though as the rowid it can never be null;
   * Postgres reports every primary-key column `NOT NULL`.
   */
  primaryKeysNotNull: true,
  /** The host's own tables, which SQLite has no counterpart for. */
  hostTables: ["durable_host_schema", "durable_storages", "durable_processes"],
} as const;

/** `text` without the parentheses wrapping all of it. */
const stripParentheses = (text: string): string => {
  let stripped = text.trim();
  while (stripped.startsWith("(") && stripped.endsWith(")")) {
    const inner = stripped.slice(1, -1);
    let depth = 0;
    for (const character of inner) {
      depth += character === "(" ? 1 : character === ")" ? -1 : 0;
      if (depth < 0) {
        return stripped;
      }
    }
    stripped = inner.trim();
  }
  return stripped;
};

/**
 * A `CHECK` expression in one form for both databases: `column IN (value, ...)` for SQLite's `IN` and Postgres's
 * `= ANY (ARRAY[...])`, and anything else with its whitespace collapsed.
 */
const canonicalCheck = (expression: string) => {
  const stripped = stripParentheses(
    stripParentheses(expression.replace(/^CHECK\s*/u, "")),
  ).replaceAll(/\s+/gu, " ");
  const sqliteIn = /^(\w+) IN \((.*)\)$/u.exec(stripped);
  const postgresAny = /^\(?(\w+) = ANY \(ARRAY\[(.*)\]\)\)?$/u.exec(stripped);
  const match = sqliteIn ?? postgresAny;
  if (match?.[1] === undefined || match[2] === undefined) {
    return stripped;
  }
  const values = match[2]
    .split(",")
    .map((value) => value.trim().replace(/::text$/u, ""));
  return `${match[1]} IN (${values.join(", ")})`;
};

/** The parenthesised body of every `CHECK (...)` in a `CREATE TABLE` statement. */
const sqliteChecks = (sql: string) => {
  const checks: string[] = [];
  let at = sql.indexOf("CHECK");
  while (at !== -1) {
    const open = sql.indexOf("(", at);
    let depth = 0;
    let close = open;
    for (; close < sql.length; close++) {
      depth += sql[close] === "(" ? 1 : sql[close] === ")" ? -1 : 0;
      if (depth === 0) {
        break;
      }
    }
    checks.push(canonicalCheck(sql.slice(open, close + 1)));
    at = sql.indexOf("CHECK", close);
  }
  return checks;
};

type SqliteRow = Record<string, unknown>;

const readSqliteShape = (database: DatabaseSync) => {
  const rows = (sql: string, ...params: string[]) =>
    database.prepare(sql).all(...params) as SqliteRow[];
  const tables: Record<string, Table> = {};
  const indexes: Record<string, Index> = {};
  const strict: Record<string, boolean> = {};
  for (const table of rows(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  )) {
    const name = String(table.name);
    const columns = rows(
      "SELECT * FROM pragma_table_info(?) ORDER BY cid",
      name,
    );
    strict[name] =
      rows("SELECT strict FROM pragma_table_list(?)", name)[0]?.strict === 1;
    const uniques: string[][] = [];
    for (const index of rows("SELECT * FROM pragma_index_list(?)", name)) {
      const indexName = String(index.name);
      const keys = rows(
        "SELECT * FROM pragma_index_xinfo(?) WHERE key = 1 ORDER BY seqno",
        indexName,
      ).map((key) => `${String(key.name)}${key.desc === 1 ? " DESC" : ""}`);
      if (index.origin === "u") {
        uniques.push(keys);
      } else if (index.origin === "c") {
        const sql = String(
          rows("SELECT sql FROM sqlite_master WHERE name = ?", indexName)[0]
            ?.sql,
        );
        const where = sql.split(/\bWHERE\b/u)[1];
        indexes[indexName] = {
          table: name,
          columns: keys,
          unique: index.unique === 1,
          predicate: where === undefined ? null : stripParentheses(where),
        };
      }
    }
    tables[name] = {
      columns: columns.map((column) => ({
        name: String(column.name),
        type: String(column.type),
        notNull: column.notnull === 1,
      })),
      primaryKey: columns
        .filter((column) => Number(column.pk) > 0)
        .sort((left, right) => Number(left.pk) - Number(right.pk))
        .map((column) => String(column.name)),
      uniques,
      checks: sqliteChecks(String(table.sql)).toSorted(),
    };
  }
  const version = rows("SELECT version FROM durable_schema")[0]?.version;
  return { shape: { tables, indexes } satisfies Shape, strict, version };
};

const readPostgresShape = async (pool: Pool, schema: string) => {
  const columns = await pool.query<{
    table: string;
    name: string;
    type: string;
    nullable: "YES" | "NO";
  }>(
    `SELECT table_name AS table, column_name AS name, data_type AS type, is_nullable AS nullable
      FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position`,
    [schema],
  );
  const constraints = await pool.query<{
    table: string;
    type: string;
    definition: string;
    columns: string[];
  }>(
    `SELECT t.relname AS table, c.contype AS type, pg_get_constraintdef(c.oid) AS definition,
        ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(attnum, n)
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ORDER BY k.n) AS columns
      FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = $1 ORDER BY t.relname, c.oid`,
    [schema],
  );
  const indexes = await pool.query<{
    name: string;
    table: string;
    unique: boolean;
    predicate: string | null;
    columns: string[];
  }>(
    `SELECT i.relname AS name, t.relname AS table, ix.indisunique AS unique,
        pg_get_expr(ix.indpred, ix.indrelid) AS predicate,
        ARRAY(SELECT a.attname::text || CASE WHEN (ix.indoption[k.n - 1] & 1) = 1 THEN ' DESC' ELSE '' END
          FROM unnest(ix.indkey) WITH ORDINALITY k(attnum, n)
          JOIN pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = k.attnum ORDER BY k.n) AS columns
      FROM pg_index ix JOIN pg_class i ON i.oid = ix.indexrelid JOIN pg_class t ON t.oid = ix.indrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = $1 AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = ix.indexrelid)`,
    [schema],
  );
  const tables: Record<string, Table> = {};
  for (const column of columns.rows) {
    const ofTable = constraints.rows.filter(
      (constraint) => constraint.table === column.table,
    );
    const table = tables[column.table] ?? {
      columns: [],
      primaryKey:
        ofTable.find((constraint) => constraint.type === "p")?.columns ?? [],
      uniques: ofTable
        .filter((constraint) => constraint.type === "u")
        .map((constraint) => constraint.columns),
      checks: ofTable
        .filter((constraint) => constraint.type === "c")
        .map((constraint) => canonicalCheck(constraint.definition))
        .toSorted(),
    };
    tables[column.table] = {
      ...table,
      columns: [
        ...table.columns,
        {
          name: column.name,
          type: column.type,
          notNull: column.nullable === "NO",
        },
      ],
    };
  }
  return {
    tables,
    indexes: Object.fromEntries(
      indexes.rows.map((index) => [
        index.name,
        {
          table: index.table,
          columns: index.columns,
          unique: index.unique,
          predicate:
            index.predicate === null ? null : stripParentheses(index.predicate),
        },
      ]),
    ),
  } satisfies Shape;
};

/** The Postgres shape that `renderingDifferences` allows for the SQLite shape `sqlite`. */
const renderInPostgres = (sqlite: Shape): Shape => {
  const differences = renderingDifferences;
  const partition = differences.partitionColumn.name;
  const partitioned = (table: string) =>
    !(differences.unpartitionedTables as readonly string[]).includes(table);
  const tables = Object.fromEntries(
    Object.entries(sqlite.tables).map(([name, table]) => {
      const dropped: readonly string[] =
        (differences.droppedColumns as Record<string, readonly string[]>)[
          name
        ] ?? [];
      const lead = (keys: readonly string[]) =>
        partitioned(name) ? [partition, ...keys] : keys;
      const columns = table.columns
        .filter((column) => !dropped.includes(column.name))
        .map((column) => ({
          name: column.name,
          type:
            differences.columnTypes[`${name}.${column.name}`] ??
            differences.typeNames[column.type] ??
            `unmapped SQLite type ${column.type}`,
          notNull: column.notNull || table.primaryKey.includes(column.name),
        }));
      const keptChecks = table.checks
        .filter(
          (check) =>
            !differences.droppedChecks.some((pattern) => pattern.test(check)) &&
            !dropped.some((column) => check.startsWith(`${column} `)),
        )
        .map((check) =>
          differences.renderedChecks.reduce(
            (rendered, { sqlite, postgres }) =>
              rendered.replace(sqlite, postgres),
            check,
          ),
        )
        .toSorted();
      return [
        name,
        {
          columns: partitioned(name)
            ? [differences.partitionColumn, ...columns]
            : columns,
          primaryKey: lead(
            table.primaryKey.filter((column) => !dropped.includes(column)),
          ),
          uniques: table.uniques.map(lead),
          checks: keptChecks,
        },
      ];
    }),
  );
  const indexes = Object.fromEntries(
    Object.entries(sqlite.indexes).map(([name, index]) => [
      name,
      {
        ...index,
        columns: partitioned(index.table)
          ? [partition, ...index.columns]
          : index.columns,
      },
    ]),
  );
  return { tables, indexes };
};

/** `shape` without `tables` and their indexes. */
const without = (shape: Shape, tables: readonly string[]): Shape => ({
  tables: Object.fromEntries(
    Object.entries(shape.tables).filter(([name]) => !tables.includes(name)),
  ),
  indexes: Object.fromEntries(
    Object.entries(shape.indexes).filter(
      ([, index]) => !tables.includes(index.table),
    ),
  ),
});

/** `shape` without the host's own tables and their indexes. */
const withoutHostTables = (shape: Shape): Shape =>
  without(shape, renderingDifferences.hostTables);

const poolConfig = postgresConfigFromEnvironment();
const pool = new Pool({ ...poolConfig, max: 1 });
const schema = `pi_durable_test_${randomUUID().replaceAll("-", "")}`;
/** Where our rendering of Pi Durable's versions is applied one version at a time, without the host's track. */
const steppedSchema = `${schema}_stepped`;
const directory = await mkdtemp(join(tmpdir(), "pi-durable-drift-"));

afterAll(async () => {
  await dropSchema(pool, schema);
  await dropSchema(pool, steppedSchema);
  await pool.end();
  await rm(directory, { recursive: true, force: true });
});

/** The shape of a SQLite database that Pi Durable's own migrations took through `version`. */
const sqliteShapeAt = async (version: number) => {
  const path = join(directory, `durable-v${version}.sqlite`);
  const database = await openNodeSqliteDatabase(path);
  try {
    await applySqliteMigrations(
      database,
      SQLITE_MIGRATIONS.filter((migration) => migration.version <= version),
    );
  } finally {
    await database.close();
  }
  const reader = new DatabaseSync(path, { readOnly: true });
  try {
    return readSqliteShape(reader);
  } finally {
    reader.close();
  }
};

describe("Our Postgres rendering of Pi Durable's SQLite schema", () => {
  it("renders every migration version Pi Durable has", () => {
    const ours = durableMigrations(createPostgresTables(schema)).map(
      (migration) => migration.version,
    );
    expect(ours).toEqual(
      SQLITE_MIGRATIONS.map((migration) => migration.version),
    );
    expect(ours.at(-1)).toBe(CURRENT_SQLITE_SCHEMA_VERSION);
  });

  it("matches Pi Durable's SQLite tables after each version, but for the listed differences", async () => {
    // The version table is chord's in SQLite and `migratePostgresSchema`'s here; the last test compares it.
    const versionTable = ["durable_schema"];
    const tables = createPostgresTables(steppedSchema);
    await pool.query(`CREATE SCHEMA "${steppedSchema}"`);
    const versions: number[] = [];
    for (const migration of durableMigrations(tables)) {
      // Each version is applied, and compared, after the one before.
      for (const statement of migration.statements) {
        // eslint-disable-next-line no-await-in-loop
        await pool.query(statement);
      }
      // eslint-disable-next-line no-await-in-loop
      const sqlite = await sqliteShapeAt(migration.version);
      // eslint-disable-next-line no-await-in-loop
      const postgres = await readPostgresShape(pool, steppedSchema);
      expect(sqlite.version).toBe(migration.version);
      // The comparison would pass vacuously if either catalog read nothing.
      expect(Object.keys(postgres.tables)).not.toHaveLength(0);
      expect(postgres).toEqual(
        without(renderInPostgres(sqlite.shape), versionTable),
      );
      versions.push(migration.version);
    }
    expect(versions).toEqual(
      SQLITE_MIGRATIONS.map((migration) => migration.version),
    );
  });

  it("matches a fresh Pi Durable SQLite database's tables, but for the listed differences", async () => {
    const path = join(directory, "durable.sqlite");
    const storage = await openNodeSqliteStorage(path);
    await storage.close(BACKGROUND_CONTEXT);
    const database = new DatabaseSync(path, { readOnly: true });
    const sqlite = (() => {
      try {
        return readSqliteShape(database);
      } finally {
        database.close();
      }
    })();

    await migratePostgresSchema({ pool, schema });
    const postgres = await readPostgresShape(pool, schema);
    const postgresVersion = await pool.query<{ version: number }>(
      `SELECT version FROM ${createPostgresTables(schema).durableSchema}`,
    );

    expect(sqlite.version).toBe(CURRENT_SQLITE_SCHEMA_VERSION);
    expect(postgresVersion.rows[0]?.version).toBe(
      CURRENT_SQLITE_SCHEMA_VERSION,
    );
    expect(Object.values(sqlite.strict)).not.toContain(false);
    // The comparison would pass vacuously if either catalog read nothing.
    expect(Object.keys(sqlite.shape.tables)).toHaveLength(9);
    expect(Object.keys(sqlite.shape.indexes)).toHaveLength(16);
    expect(Object.keys(postgres.tables)).toEqual(
      expect.arrayContaining([...renderingDifferences.hostTables]),
    );

    expect(withoutHostTables(postgres)).toEqual(renderInPostgres(sqlite.shape));
  });
});
