import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { registerStorageConformance } from "@earendil-works/pi-durable/testing";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage";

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
