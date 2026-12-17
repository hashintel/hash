/**
 * Two storages sharing one set of Postgres tables, with the same IDs, never see each other's rows.
 *
 * Storage B is filled first with a workload that covers every table: conversations (owned and forked), entries with
 * head markers, tasks, submissions, documents of every scope with revisions, retirements and fork copies. Storage A
 * then runs the same workload, so every ID collides, with different contents (and B holds more rows besides). Every read
 * path on A is compared with the same reads on a reference storage that ran A's workload alone in a schema of its own:
 * a statement missing its `storage_id` predicate returns or counts B's rows, and the two differ. A fork copy on A whose
 * source only B holds is refused, as B's own copy of it is not. B's rows are compared byte for byte before and after
 * everything A does, takeover included.
 */
/* oxlint-disable eslint/no-await-in-loop -- Snapshots read their tables one at a time. */
import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import {
  openPostgresStorage,
  type PostgresStorage,
} from "../../src/storage/postgres/postgres-storage";
import {
  copyOfBOnlyDocument,
  entryId,
  entryRecord,
  readEverything,
  root,
  runWorkload,
} from "../storage-workload";
const context = BACKGROUND_CONTEXT;
const poolConfig = postgresConfigFromEnvironment();
const admin = new Pool({ ...poolConfig, max: 1 });

const newSchema = () => `pi_durable_test_${randomUUID().replaceAll("-", "")}`;
const shared = newSchema();
const reference = newSchema();

afterAll(async () => {
  await admin.query(
    `DROP SCHEMA IF EXISTS "${shared}", "${reference}" CASCADE`,
  );
  await admin.end();
});
const tables = [
  "durable_metadata",
  "record_ids",
  "conversations",
  "entries",
  "tasks",
  "submissions",
  "documents",
  "document_revisions",
];

/** A storage's rows in every table, as text: its `durable_storages` row and each partitioned table's rows. */
const snapshot = async (schema: string, key: string) => {
  const rows: Record<string, string[]> = {};
  const storage = await admin.query<{ row: string; storage_id: string }>(
    `SELECT row_to_json(s)::text AS row, storage_id FROM "${schema}".durable_storages s WHERE storage_key = $1`,
    [key],
  );
  rows.durable_storages = storage.rows.map((row) => row.row);
  const storageId = storage.rows[0]?.storage_id;
  for (const table of tables) {
    rows[table] = (
      await admin.query<{ row: string }>(
        `SELECT row_to_json(t)::text AS row FROM "${schema}".${table} t WHERE storage_id = $1 ORDER BY 1`,
        [storageId],
      )
    ).rows.map((row) => row.row);
  }
  return rows;
};

describe("Postgres storages sharing one set of tables", () => {
  it("never see each other's rows, on any read or write path", async () => {
    const keyA = `a-${randomUUID()}`;
    const keyB = `b-${randomUUID()}`;
    const storageB = await openPostgresStorage({
      pool: poolConfig,
      schema: shared,
      key: keyB,
    });
    const opened: PostgresStorage[] = [storageB];
    try {
      const seqsB = await runWorkload(storageB, "b", true);
      const beforeB = await snapshot(shared, keyB);
      expect(beforeB.entries).toHaveLength(9);
      expect(beforeB.document_revisions?.length).toBeGreaterThan(0);

      const expected = await openPostgresStorage({
        pool: poolConfig,
        schema: reference,
        key: keyA,
      });
      opened.push(expected);
      const storageA = await openPostgresStorage({
        pool: poolConfig,
        schema: shared,
        key: keyA,
      });
      opened.push(storageA);

      // Empty A reads nothing of B's, at B's own seqs too.
      expect(await readEverything(storageA, seqsB)).toEqual(
        await readEverything(expected, seqsB),
      );

      // The same IDs commit on A: ID claims, document addresses, delta bases and fork copies are A's own.
      const seqsA = await runWorkload(storageA, "a", false);
      const seqsExpected = await runWorkload(expected, "a", false);
      expect(seqsA).toEqual(seqsExpected);
      expect(await storageA.mintId()).toBe(await expected.mintId());

      const readsA = await readEverything(storageA, [...seqsA, ...seqsB]);
      expect(readsA).toEqual(
        await readEverything(expected, [...seqsA, ...seqsB]),
      );
      expect(JSON.stringify(readsA)).not.toContain('"b"');
      expect(JSON.stringify(readsA)).toContain('"a"');

      // A's rows are the reference storage's rows, but for the `storage_id` each schema gave it.
      const partitionRows = async (schema: string) => {
        const { durable_storages: _storage, ...rows } = await snapshot(
          schema,
          keyA,
        );
        return Object.fromEntries(
          Object.entries(rows).map(([table, tableRows]) => [
            table,
            tableRows.map((row) => row.replace(/^\{"storage_id":\d+,/u, "{")),
          ]),
        );
      };
      expect(await partitionRows(shared)).toEqual(
        await partitionRows(reference),
      );

      // A copy whose source only B holds is refused on A, as on the reference storage, and changes neither partition.
      const refusal = async (storage: PostgresStorage) => {
        try {
          await commitWrites(storage, [copyOfBOnlyDocument], context);
          return "stored";
        } catch (error) {
          // The refusal, and why: the source this storage could not read.
          return error instanceof Error && error.cause instanceof Error
            ? `${error.message}: ${error.cause.message}`
            : String(error);
        }
      };
      const beforeCopyA = await snapshot(shared, keyA);
      const refusedA = await refusal(storageA);
      expect(refusedA).toBe(
        "Document copy 70 was rejected: Fork source document 66 cannot be read",
      );
      expect(refusedA).toBe(await refusal(expected));
      expect(await snapshot(shared, keyA)).toEqual(beforeCopyA);
      expect(await snapshot(shared, keyB)).toEqual(beforeB);

      // Taking A over fences A's earlier opener and leaves B's owner alone.
      const takeover = await openPostgresStorage({
        pool: poolConfig,
        schema: shared,
        key: keyA,
      });
      opened.push(takeover);
      expect(await storageA.isOwner()).toBe(false);
      expect(await takeover.isOwner()).toBe(true);
      expect(await storageB.isOwner()).toBe(true);
      await expect(
        commitWrites(storageA, [entryRecord(90, root, "a")], context),
      ).rejects.toThrow("is owned by a storage opened later");
      await commitWrites(takeover, [entryRecord(90, root, "a")], context);
      const readOnly = await openPostgresStorage({
        pool: poolConfig,
        schema: shared,
        key: keyA,
        readOnly: true,
      });
      opened.push(readOnly);
      expect(await takeover.isOwner()).toBe(true);
      expect((await readOnly.entry(entryId(90), context))?.entry.kind).toBe(
        "message.a",
      );

      expect(await snapshot(shared, keyB)).toEqual(beforeB);
      expect(await storageB.isOwner()).toBe(true);

      // The same copy on B, which holds its source, is stored: A's refusal was for the source alone.
      expect(await refusal(storageB)).toBe("stored");
    } finally {
      await Promise.all(opened.map((storage) => storage.close(context)));
    }
  });
});
