/**
 * `yarn workspace @apps/hash-agent migrate`: create or upgrade the app's PostgreSQL schema, the only place the app
 * runs DDL. It connects with the `HASH_AGENT_POSTGRES_*` configuration it is invoked with (`postgres-config.ts`), so a
 * deployment runs it with credentials allowed to change the schema, and the server with credentials that only read
 * and write rows. Exits nonzero when any step fails. The DDL runs in one transaction, so a failure before its commit
 * changes nothing; the version check after the commit, or a connection lost while committing, can fail a run whose
 * migration did commit. Rerunning is safe either way: a schema already current is left as it is.
 */
import { Client } from "pg";

import {
  createPostgresPoolConfig,
  loadPostgresConfig,
} from "./storage/postgres/postgres-config.ts";
import {
  migratePostgresSchema,
  verifyPostgresSchema,
} from "./storage/postgres/postgres-migrations.ts";

const migrate = async (): Promise<void> => {
  const config = loadPostgresConfig();
  const client = new Client(createPostgresPoolConfig(config));
  await client.connect();
  try {
    const { schema, from, to } = await migratePostgresSchema(
      client,
      config.schema,
    );
    await verifyPostgresSchema(client, schema);
    process.stdout.write(
      from === to
        ? `Schema "${schema}" is already at version ${to}.\n`
        : `Migrated schema "${schema}" from version ${from} to ${to}.\n`,
    );
  } finally {
    await client.end();
  }
};

try {
  await migrate();
} catch (error) {
  process.stderr.write(
    `hash-agent migrate failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
