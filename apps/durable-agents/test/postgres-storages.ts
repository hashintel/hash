/**
 * Test and probe helpers over the Postgres storage tables: whether a storage exists, removing one storage's rows, and
 * dropping a throwaway schema. Each removes only what its caller names.
 */
import { conversationsSchema } from "../src/server/conversation-storage";
import { createPostgresTables } from "../src/storage/postgres/postgres-storage/migrations";

import type { Pool, PoolClient } from "pg";

type Queryable = Pick<Pool | PoolClient, "query">;

/** `name` as a quoted Postgres identifier. */
export const quoteIdentifier = (name: string) =>
  `"${name.replaceAll('"', '""')}"`;

/** Drop the schema `schema` and everything in it, if it exists. */
export const dropSchema = async (pool: Queryable, schema: string) => {
  await pool.query(`DROP SCHEMA IF EXISTS ${quoteIdentifier(schema)} CASCADE`);
};

/** Whether the storage `key` has a row in `schema`, the conversations' schema unless named. */
export const storageExists = async (
  pool: Queryable,
  key: string,
  schema: string = conversationsSchema,
) => {
  const tables = createPostgresTables(schema);
  const created = await pool.query<{ table: string | null }>(
    "SELECT to_regclass($1) AS table",
    [tables.durableStorages],
  );
  if (created.rows[0]?.table === null) {
    return false;
  }
  return (
    (
      await pool.query(
        `SELECT 1 FROM ${tables.durableStorages} WHERE storage_key = $1`,
        [key],
      )
    ).rowCount === 1
  );
};

/**
 * Remove the storage `key` from `schema`, the conversations' schema unless named: its rows in every Pi Durable table
 * and its `durable_storages` row, in one statement. A storage that was never opened, or a schema never created, leaves
 * nothing to remove.
 */
export const deleteStorage = async (
  pool: Queryable,
  key: string,
  schema: string = conversationsSchema,
) => {
  const {
    schema: _schema,
    durableSchema: _durableSchema,
    durableHostSchema: _durableHostSchema,
    durableStorages,
    durableProcesses: _durableProcesses,
    ...partitioned
  } = createPostgresTables(schema);
  const created = await pool.query<{ table: string | null }>(
    "SELECT to_regclass($1) AS table",
    [durableStorages],
  );
  if (created.rows[0]?.table === null) {
    return;
  }
  const deletes = Object.values(partitioned).map(
    (table, index) =>
      `deleted_${index} AS (DELETE FROM ${table} WHERE storage_id IN (SELECT storage_id FROM storage))`,
  );
  await pool.query(
    `WITH storage AS (DELETE FROM ${durableStorages} WHERE storage_key = $1 RETURNING storage_id),
      ${deletes.join(",\n      ")}
      SELECT 1`,
    [key],
  );
};
