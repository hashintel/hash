import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ConversationId,
  ROOT_CONVERSATION_ID,
  type StorageWrite,
  type TaskId,
} from "@earendil-works/pi-durable";
import {
  commitWrites,
  registerStorageConformance,
} from "@earendil-works/pi-durable/testing";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import {
  migratePostgresSchema,
  openPostgresStorage,
} from "../../src/storage/postgres/postgres-storage";

const poolConfig = postgresConfigFromEnvironment();
const admin = new Pool({ ...poolConfig, max: 1 });

// Every case opens a fresh storage in one schema the file shares, so each runs beside the earlier cases' rows, with
// the same IDs; the schema is dropped once the file is done.
const schema = `pi_durable_test_${randomUUID().replaceAll("-", "")}`;

afterAll(async () => {
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
});

registerStorageConformance(
  { describe, expect, it },
  "PostgresStorage",
  async (use) => {
    const storage = await openPostgresStorage({
      pool: poolConfig,
      schema,
      key: randomUUID(),
    });
    try {
      await use(storage);
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  },
);

describe("PostgresStorage.isOwner", () => {
  it("throws when the storage row is missing", async () => {
    const key = randomUUID();
    const storage = await openPostgresStorage({
      pool: poolConfig,
      schema,
      key,
    });
    try {
      expect(await storage.isOwner()).toBe(true);
      await admin.query(
        `DELETE FROM "${schema}".durable_storages WHERE storage_key = $1`,
        [key],
      );
      await expect(storage.isOwner()).rejects.toThrow(
        `Durable Postgres storage ${JSON.stringify(key)} in ${schema} is missing`,
      );
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  });
});

describe("openPostgresStorage with readOnly", () => {
  const storageRow = async (key: string) =>
    (
      await admin.query<{ row: unknown }>(
        `SELECT to_jsonb(storages) AS row FROM "${schema}".durable_storages storages WHERE storage_key = $1`,
        [key],
      )
    ).rows[0]?.row;

  it("refuses a storage that does not exist, and creates none", async () => {
    const key = randomUUID();
    await expect(
      openPostgresStorage({ pool: poolConfig, schema, key, readOnly: true }),
    ).rejects.toThrow(
      `Durable Postgres storage ${JSON.stringify(key)} is missing`,
    );
    expect(await storageRow(key)).toBeUndefined();
  });

  it("reads a storage without writing its row: no owner, process or wake changes", async () => {
    const key = randomUUID();
    const owner = await openPostgresStorage({
      pool: poolConfig,
      schema,
      key,
      ownerProcess: randomUUID(),
    });
    try {
      const before = await storageRow(key);
      const metadata = async () =>
        (
          await admin.query<{ row: unknown }>(
            `SELECT to_jsonb(metadata) AS row FROM "${schema}".durable_metadata metadata
              JOIN "${schema}".durable_storages storages USING (storage_id) WHERE storage_key = $1`,
            [key],
          )
        ).rows[0]?.row;
      const metadataBefore = await metadata();
      const reader = await openPostgresStorage({
        pool: poolConfig,
        schema,
        key,
        readOnly: true,
      });
      try {
        expect(await reader.isOwner()).toBe(false);
      } finally {
        await reader.close(BACKGROUND_CONTEXT);
      }
      expect(await storageRow(key)).toEqual(before);
      expect(await metadata()).toEqual(metadataBefore);
      expect(await owner.isOwner()).toBe(true);
    } finally {
      await owner.close(BACKGROUND_CONTEXT);
    }
  });
});

describe("PostgresStorage's JSON checks", () => {
  it("store the escapes `JSON.stringify` writes, and refuse text that is not JSON", async () => {
    const key = randomUUID();
    const storage = await openPostgresStorage({
      pool: poolConfig,
      schema,
      key,
    });
    try {
      const text = "nul \u0000, lone surrogates \ud800 \udc00";
      const task = {
        id: 20 as TaskId,
        conversationId: ROOT_CONVERSATION_ID as ConversationId,
        kind: "job",
        version: 1,
        input: { text },
        state: { status: "pending", checkpoint: {} },
        background: false,
        abortRequested: false,
      } as Extract<StorageWrite, { type: "task" }>["value"];
      await commitWrites(
        storage,
        [
          { type: "conversation", value: { id: ROOT_CONVERSATION_ID } },
          { type: "task", value: task },
        ],
        BACKGROUND_CONTEXT,
      );
      expect((await storage.task(task.id, BACKGROUND_CONTEXT))?.input).toEqual({
        text,
      });

      await expect(
        admin.query(
          `INSERT INTO "${schema}".conversations (storage_id, id, record)
            SELECT storage_id, 99, '{"id": 99' FROM "${schema}".durable_storages WHERE storage_key = $1`,
          [key],
        ),
      ).rejects.toThrow(/check constraint/u);
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  });
});

describe("migratePostgresSchema", () => {
  it("refuses a version table without its version row", async () => {
    const versionless = `${schema}_versionless`;
    // A pool of its own for each migration: a pool migrates a schema once.
    const migrate = async () => {
      const pool = new Pool({ ...poolConfig, max: 1 });
      try {
        await migratePostgresSchema({ pool, schema: versionless });
      } finally {
        await pool.end();
      }
    };
    try {
      await migrate();
      await admin.query(`DELETE FROM "${versionless}".durable_host_schema`);
      await expect(migrate()).rejects.toThrow(
        `"${versionless}".durable_host_schema has no version row`,
      );
    } finally {
      await admin.query(`DROP SCHEMA IF EXISTS "${versionless}" CASCADE`);
    }
  });
});
