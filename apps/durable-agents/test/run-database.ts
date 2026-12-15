/**
 * A Postgres database of a run's own, for a manual run that starts servers on
 * the server and as the user the `DURABLE_AGENTS_POSTGRES_*` variables name,
 * so a server it starts, whose sweep resumes every due conversation, reaches
 * only the run's conversations. Creating it needs the `CREATEDB` privilege.
 */
import { randomUUID } from "node:crypto";

import { Client, type PoolConfig } from "pg";

import { postgresConfigFromEnvironment } from "../src/storage/postgres/postgres-config";
import { print } from "./browser-call/proof/server-process";

/** Postgres's code for a missing privilege. */
const insufficientPrivilege = "42501";

/**
 * Run `body` against a database created for this run, `<prefix>_<run id>`,
 * which server processes started from here inherit through
 * `DURABLE_AGENTS_POSTGRES_DATABASE`, then drop it, whether `body` succeeds or
 * not. A run killed before then leaves it, and
 * `DROP DATABASE <name> WITH (FORCE)` removes it: the run prints the name when
 * it starts. Without `CREATEDB`, it says so, sets a failing exit code, and
 * runs nothing.
 */
export const withRunDatabase = async (
  prefix: string,
  body: (poolConfig: PoolConfig) => Promise<void>,
) => {
  const ordinary = postgresConfigFromEnvironment();
  const database = `${prefix}_${randomUUID().replaceAll("-", "")}`;
  const admin = new Client(ordinary);
  await admin.connect();
  try {
    try {
      await admin.query(`CREATE DATABASE "${database}"`);
    } catch (error) {
      if ((error as { code?: unknown }).code !== insufficientPrivilege)
        throw error;
      print(
        `Postgres user ${String(ordinary.user)} may not create the run's database: it needs the CREATEDB privilege.`,
      );
      process.exitCode = 1;
      return;
    }
    print(`Database ${database}`);
    process.env.DURABLE_AGENTS_POSTGRES_DATABASE = database;
    try {
      await body({ ...ordinary, database });
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    }
  } finally {
    await admin.end();
  }
};
