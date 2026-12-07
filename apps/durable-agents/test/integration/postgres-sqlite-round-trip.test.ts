/**
 * One Postgres storage's rows are one Pi Durable SQLite database: copied as they are into a fresh SQLite database, they
 * read back through Pi Durable's own `SqliteStorage` exactly as the Postgres storage reads them.
 *
 * Storage A runs the shared workload (`../storage-workload.ts`: conversations owned and forked, entries with head
 * markers, tasks including a sleeping one, submissions, documents with base and delta revisions, a retirement and fork
 * copies) beside storage B, which holds the same IDs with other contents and rows of its own. A's rows, `WHERE
 * storage_id` is A's, are copied column for column into a SQLite database that Pi Durable created at the same schema
 * version, under its default table names and under the `pi_` prefix. Every read path is then compared between the two
 * storages, at every commit's seq as well as now, along with the next minted ID and the next commit's seq, and none of
 * B's rows is in the copy.
 */
/* oxlint-disable eslint/no-await-in-loop -- Tables are copied one at a time inside one SQLite transaction. */
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { CURRENT_SQLITE_SCHEMA_VERSION } from "@earendil-works/pi-durable/storage/sqlite";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage";
import { createPostgresTables } from "../../src/storage/postgres/postgres-storage/migrations";
import { dropSchema, quoteIdentifier } from "../postgres-storages";
import {
  entryRecord,
  readEverything,
  root,
  runWorkload,
} from "../storage-workload";

const context = BACKGROUND_CONTEXT;
const poolConfig = postgresConfigFromEnvironment();
const pool = new Pool({ ...poolConfig, max: 2 });
const schema = `pi_durable_test_${randomUUID().replaceAll("-", "")}`;
const directory = await mkdtemp(join(tmpdir(), "pi-durable-round-trip-"));

afterAll(async () => {
  await dropSchema(pool, schema);
  await pool.end();
  await rm(directory, { recursive: true, force: true });
});

/** Pi Durable's tables that hold a storage's rows; `durable_schema` holds only the schema version. */
const durableTables = [
  "durable_metadata",
  "record_ids",
  "conversations",
  "entries",
  "tasks",
  "submissions",
  "documents",
  "document_revisions",
];

/**
 * A Postgres value as SQLite stores it in a column of `type`: booleans as 0/1, `BIGINT`s (which `pg` reads as strings)
 * as integers, and `next_id` as the text SQLite keeps it as.
 */
const sqliteValue = (value: unknown, type: string): SQLInputValue => {
  if (value === null) {
    return null;
  }
  if (typeof value === "boolean") {
    return Number(value);
  }
  if (typeof value !== "string" && typeof value !== "number") {
    throw new Error(
      `Postgres returned an unexpected value: ${JSON.stringify(value)}`,
    );
  }
  return type === "INTEGER" ? BigInt(value) : String(value);
};

/**
 * Copy the rows of the storage `key` from Pi Durable's tables in the Postgres schema into `database`, a fresh Pi Durable
 * SQLite database whose tables carry `prefix`. The columns are SQLite's, read from its catalog; `durable_metadata`'s
 * `singleton` is SQLite's own key and stands in for `storage_id`.
 */
const copyStorage = async (
  key: string,
  database: DatabaseSync,
  prefix: string,
) => {
  const tables = createPostgresTables(schema);
  const storage = await pool.query<{ storage_id: string }>(
    `SELECT storage_id FROM ${tables.durableStorages} WHERE storage_key = $1`,
    [key],
  );
  const storageId = storage.rows[0]?.storage_id;
  expect(storageId).toBeDefined();
  const counts: Record<string, number> = {};
  database.exec("BEGIN");
  try {
    for (const table of durableTables) {
      const target = `${prefix}${table}`;
      const columns = database
        .prepare("SELECT name, type FROM pragma_table_info(?) ORDER BY cid")
        .all(target) as { name: string; type: string }[];
      const selected = columns.map((column) =>
        table === "durable_metadata" && column.name === "singleton"
          ? "1 AS singleton"
          : quoteIdentifier(column.name),
      );
      const rows = await pool.query<Record<string, unknown>>(
        `SELECT ${selected.join(", ")} FROM "${schema}".${table} WHERE storage_id = $1`,
        [storageId],
      );
      // A fresh database holds only `durable_metadata`'s initial row, which the copy replaces.
      database.exec(`DELETE FROM ${target}`);
      const insert = database.prepare(
        `INSERT INTO ${target} (${columns.map((column) => column.name).join(", ")})
          VALUES (${columns.map(() => "?").join(", ")})`,
      );
      for (const row of rows.rows) {
        insert.run(
          ...columns.map((column) =>
            sqliteValue(row[column.name], column.type),
          ),
        );
      }
      counts[table] = rows.rows.length;
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  return counts;
};

/** Every row of every one of Pi Durable's tables in `database`, as JSON text. */
const sqliteRows = (database: DatabaseSync, prefix: string) =>
  durableTables.flatMap((table) =>
    database
      .prepare(`SELECT * FROM ${prefix}${table}`)
      .all()
      .map((row) => JSON.stringify(row)),
  );

describe("A Postgres storage's rows", () => {
  it("read back through Pi Durable's SQLite storage as they read in Postgres", async () => {
    const keyA = `a-${randomUUID()}`;
    const keyB = `b-${randomUUID()}`;
    const storageB = await openPostgresStorage({ pool, schema, key: keyB });
    const storageA = await openPostgresStorage({ pool, schema, key: keyA });
    const copies = [
      { prefix: "", path: join(directory, "durable.sqlite") },
      { prefix: "pi_", path: join(directory, "durable-pi.sqlite") },
    ];
    try {
      await runWorkload(storageB, "b", true);
      const seqs = await runWorkload(storageA, "a", false);
      const expected = await readEverything(storageA, seqs);
      expect(JSON.stringify(expected)).toContain('"a"');

      for (const { prefix, path } of copies) {
        // Pi Durable creates the database, at its current schema version, and its initial metadata row.
        await (
          await openNodeSqliteStorage(path, {
            prefix: prefix === "" ? undefined : prefix,
          })
        ).close(context);
        const database = new DatabaseSync(path);
        try {
          const version = database
            .prepare(`SELECT version FROM ${prefix}durable_schema`)
            .get();
          expect(version?.version).toBe(CURRENT_SQLITE_SCHEMA_VERSION);
          const counts = await copyStorage(keyA, database, prefix);
          // Every table held some of A's rows, so each table's copy was exercised.
          expect(Object.values(counts)).not.toContain(0);
          // None of B's rows came along: B's contents carry the label "b", and A's rows are all that was copied.
          const rows = sqliteRows(database, prefix);
          expect(rows.join("\n")).not.toMatch(/[".-]b\\"|b-only/u);
          expect(rows).toHaveLength(
            Object.values(counts).reduce((sum, count) => sum + count, 0),
          );
        } finally {
          database.close();
        }
      }

      // The next ID A would mint, from its stored metadata.
      const reopened = await openPostgresStorage({
        pool,
        schema,
        key: keyA,
        readOnly: true,
      });
      const nextId = await reopened.mintId();
      await reopened.close(context);

      const sqliteStorages = await Promise.all(
        copies.map(({ prefix, path }) =>
          openNodeSqliteStorage(path, {
            prefix: prefix === "" ? undefined : prefix,
          }),
        ),
      );
      try {
        for (const sqlite of sqliteStorages) {
          expect(await readEverything(sqlite, seqs)).toEqual(expected);
          expect(await sqlite.mintId()).toBe(nextId);
        }
        // The next commit takes the same seq on both sides.
        const takeover = await openPostgresStorage({ pool, schema, key: keyA });
        const nextSeq = await commitWrites(
          takeover,
          [entryRecord(90, root, "a")],
          context,
        );
        await takeover.close(context);
        for (const sqlite of sqliteStorages) {
          expect(
            await commitWrites(sqlite, [entryRecord(90, root, "a")], context),
          ).toBe(nextSeq);
        }
      } finally {
        await Promise.all(
          sqliteStorages.map((sqlite) => sqlite.close(context)),
        );
      }
    } finally {
      await Promise.all([storageA.close(context), storageB.close(context)]);
    }
  });
});
