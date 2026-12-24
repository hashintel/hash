/**
 * The `migrate` script against a throwaway PostgreSQL database this file creates on the compose server, with a
 * throwaway runtime role granted only row access: the script run twice and concurrently, the runtime role reading the
 * version but refused DDL, and the startup check refusing an absent or mismatched schema without changing it. Both
 * are dropped afterwards; nothing else on the server is touched.
 */
/* oxlint-disable eslint/no-await-in-loop -- Each version is set, then checked, before the next. */
import { Client } from "pg";
import { beforeAll, describe, expect, test } from "vitest";

import {
  PostgresSchemaMismatch,
  postgresSchemaVersion,
  verifyPostgresSchema,
} from "../../src/storage/postgres/postgres-migrations.ts";
import {
  type TestDatabase,
  useTestDatabase,
} from "./postgres-test-database.ts";

const schema = "hash_agent";

/** Every object in `name` with its OID and definition, so a dropped, recreated or changed one shows. */
const catalog = async (client: Client, name: string) => {
  const relations = await client.query<{
    relname: string;
    relkind: string;
    oid: string;
  }>(
    `SELECT c.relname, c.relkind, c.oid::bigint AS oid
       FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 ORDER BY c.relname`,
    [name],
  );
  const columns = await client.query(
    `SELECT table_name, column_name, data_type, is_nullable, is_identity, column_default
       FROM information_schema.columns WHERE table_schema = $1 ORDER BY table_name, ordinal_position`,
    [name],
  );
  const indexes = await client.query(
    "SELECT indexname, indexdef FROM pg_catalog.pg_indexes WHERE schemaname = $1 ORDER BY indexname",
    [name],
  );
  const constraints = await client.query(
    `SELECT c.conrelid::regclass::text AS relation, c.conname, pg_catalog.pg_get_constraintdef(c.oid) AS definition
       FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_namespace n ON n.oid = c.connamespace
      WHERE n.nspname = $1 ORDER BY relation, c.conname`,
    [name],
  );
  return {
    relations: relations.rows,
    columns: columns.rows,
    indexes: indexes.rows,
    constraints: constraints.rows,
  };
};

const schemaExists = async (client: Client, name: string) =>
  (
    await client.query(
      "SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = $1",
      [name],
    )
  ).rowCount === 1;

const sqlState = (promise: Promise<unknown>) =>
  promise.then(
    () => "succeeded",
    (error: unknown) => (error as { code?: string }).code,
  );

const { testDatabase, ownerClient } = useTestDatabase({
  migrate: false,
  owner: true,
});
const runMigrate: TestDatabase["runMigrate"] = (variables) =>
  testDatabase().runMigrate(variables);
const asRuntime = () => testDatabase().connectAsRuntime();

describe("migrate", () => {
  test("creates the schema, then leaves a current one exactly as it is", async () => {
    const first = await runMigrate();
    expect(first.stderr).not.toContain("migrate failed");
    expect(first).toMatchObject({ code: 0 });
    expect(first.stdout).toContain(
      `Migrated schema "${schema}" from version 0 to ${postgresSchemaVersion}.`,
    );
    const created = await catalog(ownerClient(), schema);
    expect(created.relations.map(({ relname }) => relname)).toEqual(
      expect.arrayContaining([
        "schema_version",
        "storages",
        "record_ids",
        "conversations",
        "entries",
        "tasks",
        "submissions",
        "documents",
        "document_revisions",
      ]),
    );

    const second = await runMigrate();
    expect(second).toMatchObject({ code: 0 });
    expect(second.stdout).toContain(
      `Schema "${schema}" is already at version ${postgresSchemaVersion}.`,
    );
    expect(await catalog(ownerClient(), schema)).toEqual(created);
  });

  test("applies each migration once when runs overlap", async () => {
    const concurrent = "hash_agent_concurrent";
    const runs = await Promise.all([
      runMigrate({ schema: concurrent }),
      runMigrate({ schema: concurrent }),
    ]);
    expect(runs.map(({ code }) => code)).toEqual([0, 0]);
    expect(
      runs.filter(({ stdout }) => stdout.includes("Migrated schema")),
    ).toHaveLength(1);
    await expect(
      verifyPostgresSchema(ownerClient(), concurrent),
    ).resolves.toBeUndefined();
  });

  test("refuses a schema newer than this build without changing it", async () => {
    const ahead = "hash_agent_ahead";
    expect(await runMigrate({ schema: ahead })).toMatchObject({ code: 0 });
    await ownerClient().query(
      `UPDATE "${ahead}".schema_version SET version = $1`,
      [postgresSchemaVersion + 1],
    );
    const before = await catalog(ownerClient(), ahead);

    const run = await runMigrate({ schema: ahead });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain(
      `newer than version ${postgresSchemaVersion} this build migrates to`,
    );
    expect(await catalog(ownerClient(), ahead)).toEqual(before);
  });
});

describe("the runtime role", () => {
  beforeAll(async () => {
    // What a deployment grants the server's role: rows, not the schema. The version is only read.
    await testDatabase().grantRuntime(schema);
  });

  test("verifies the schema and writes rows", async () => {
    const runtime = await asRuntime();
    try {
      await expect(
        verifyPostgresSchema(runtime, schema),
      ).resolves.toBeUndefined();
      const { rows } = await runtime.query<{ storage_id: string }>(
        `INSERT INTO "${schema}".storages (storage_key, owner_token, next_id, next_seq)
         VALUES ($1, $2, 2, 1) RETURNING storage_id`,
        ["runtime", "token"],
      );
      expect(rows).toHaveLength(1);
    } finally {
      await runtime.end();
    }
  });

  test("cannot create or alter the schema, by hand or through migrate", async () => {
    const before = await catalog(ownerClient(), schema);
    const runtime = await asRuntime();
    try {
      const insufficientPrivilege = "42501";
      expect(
        await sqlState(runtime.query(`CREATE SCHEMA hash_agent_rogue`)),
      ).toBe(insufficientPrivilege);
      expect(
        await sqlState(
          runtime.query(`CREATE TABLE "${schema}".rogue (id int)`),
        ),
      ).toBe(insufficientPrivilege);
      expect(
        await sqlState(
          runtime.query(
            `ALTER TABLE "${schema}".storages ADD COLUMN rogue int`,
          ),
        ),
      ).toBe(insufficientPrivilege);
      expect(
        await sqlState(
          runtime.query(`UPDATE "${schema}".schema_version SET version = 0`),
        ),
      ).toBe(insufficientPrivilege);
    } finally {
      await runtime.end();
    }

    const run = await runMigrate({
      user: testDatabase().runtimeRole,
      password: testDatabase().runtimePassword,
    });
    expect(run.code).not.toBe(0);
    expect(run.stderr).toContain(
      "hash-agent migrate failed: permission denied",
    );
    expect(await catalog(ownerClient(), schema)).toEqual(before);
  });
});

describe("the startup check", () => {
  test("refuses an absent schema and creates nothing", async () => {
    // As the database ownerClient(), which could create the schema: the check must not.
    const absent = "hash_agent_absent";
    const failure = await verifyPostgresSchema(ownerClient(), absent).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(PostgresSchemaMismatch);
    expect(failure).toMatchObject({ schema: absent, found: undefined });
    expect(String(failure)).toContain(
      "run `yarn workspace @apps/hash-agent migrate`",
    );
    expect(await schemaExists(ownerClient(), absent)).toBe(false);
  });

  test("refuses a schema at another version and changes nothing", async () => {
    const mismatched = "hash_agent_mismatched";
    expect(await runMigrate({ schema: mismatched })).toMatchObject({ code: 0 });
    for (const version of [
      postgresSchemaVersion - 1,
      postgresSchemaVersion + 1,
    ]) {
      await ownerClient().query(
        `UPDATE "${mismatched}".schema_version SET version = $1`,
        [version],
      );
      const before = await catalog(ownerClient(), mismatched);
      const failure = await verifyPostgresSchema(
        ownerClient(),
        mismatched,
      ).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(PostgresSchemaMismatch);
      expect(failure).toMatchObject({ found: version });
      expect(String(failure)).toMatch(
        version < postgresSchemaVersion ? /behind.*migrate/u : /ahead/u,
      );
      expect(await catalog(ownerClient(), mismatched)).toEqual(before);
    }
  });
});

describe("the tables", () => {
  test("scope every record by storage and keep JSON text that jsonb would refuse", async () => {
    const insert = (storageId: number, id: number, record: string) =>
      ownerClient().query(
        `INSERT INTO "${schema}".conversations (storage_id, id, record) VALUES ($1, $2, $3)`,
        [storageId, id, record],
      );
    // `JSON.stringify` writes NUL and lone surrogates as escapes, which `IS JSON` accepts and `jsonb` refuses.
    const escaped = JSON.stringify({ text: "\u0000\ud800" });
    await insert(1, 1, escaped);
    await insert(2, 1, escaped);
    expect(await sqlState(insert(1, 1, "{}"))).toBe("23505");
    expect(await sqlState(insert(1, 2, "{not json"))).toBe("23514");
    const { rows } = await ownerClient().query<{ record: string }>(
      `SELECT record FROM "${schema}".conversations WHERE storage_id = 2 AND id = 1`,
    );
    expect(rows[0]?.record).toBe(escaped);
  });
});
