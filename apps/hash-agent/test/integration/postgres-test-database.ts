/**
 * A throwaway PostgreSQL database on the compose server, for one integration test file: a database and a login role
 * with a random suffix, so files running at once never share either, and the operations the tests need on them: the
 * `migrate` script as an operator runs it, the row grants a deployment gives the server's role, and connections as
 * the database's owner or as that role. `drop()` removes exactly what `createTestDatabase` created, also when setup
 * failed part-way, and never a database or role of the same name it did not create. Nothing else on the server is
 * touched, and the role's password stays in this process.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { Client, Pool, type PoolClient, type PoolConfig } from "pg";
import { afterAll, beforeAll } from "vitest";

import {
  createPostgresPoolConfig,
  loadPostgresConfig,
  postgresVariables,
} from "../../src/storage/postgres/postgres-config.ts";

const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));

/** The compose server's administrative connection, as the local configuration reaches it. */
const admin = loadPostgresConfig({
  ...process.env,
  [postgresVariables.database]: undefined,
  [postgresVariables.schema]: undefined,
});

/** How long `drop()` waits for a pool to end before dropping its database from under it. */
const poolEndWaitMs = 5_000;

export type MigrateRun = { code: number; stdout: string; stderr: string };

export type TestDatabase = {
  readonly name: string;
  readonly runtimeRole: string;
  readonly runtimePassword: string;
  /** A client of the server's administrative role, on this database unless another is named. */
  connect(overrides?: {
    database?: string;
    user?: string;
    password?: string;
  }): Promise<Client>;
  /** A client of the runtime role on this database. */
  connectAsRuntime(): Promise<Client>;
  /** The pool configuration of the runtime role on this database, as the server connects. */
  runtimePoolConfig(): PoolConfig;
  /** A pool of the runtime role on this database, ended by `drop()`. */
  runtimePool(): Pool;
  /** `yarn workspace @apps/hash-agent migrate`, as an operator runs it, against this database. */
  runMigrate(
    variables?: Partial<Record<keyof typeof postgresVariables, string>>,
  ): Promise<MigrateRun>;
  /** What a deployment grants the server's role in `schema`: rows, not the schema; the version is only read. */
  grantRuntime(schema: string): Promise<void>;
  /**
   * End the runtime pools, waiting a bounded time for clients a failed test left checked out, then drop the database,
   * closing whatever connections remain, and the role, throwing every failure together once all were attempted.
   */
  drop(): Promise<void>;
};

const connectAs = async (
  database: string,
  overrides: { database?: string; user?: string; password?: string } = {},
): Promise<Client> => {
  const client = new Client({
    ...createPostgresPoolConfig(admin),
    database: overrides.database ?? database,
    ...(overrides.user === undefined
      ? {}
      : { user: overrides.user, password: overrides.password }),
  });
  await client.connect();
  return client;
};

/**
 * Create the database and the runtime role, on PostgreSQL 18: the tables check JSON with `IS JSON`, and deployments
 * run 18. A failure drops what was created before it and rethrows.
 */
export const createTestDatabase = async (): Promise<TestDatabase> => {
  const suffix = randomBytes(6).toString("hex");
  const name = `hash_agent_test_${suffix}`;
  const runtimeRole = `hash_agent_test_runtime_${suffix}`;
  const runtimePassword = randomBytes(18).toString("hex");
  const created = { database: false, role: false };
  const pools: Pool[] = [];

  const drop = async () => {
    const failures: unknown[] = [];
    const attempt = async (step: () => Promise<unknown>) => {
      try {
        await step();
      } catch (error) {
        failures.push(error);
      }
    };
    await Promise.all(
      pools
        .splice(0)
        .map((pool) =>
          attempt(() => Promise.race([pool.end(), sleep(poolEndWaitMs)])),
        ),
    );
    if (created.database || created.role) {
      await attempt(async () => {
        const server = await connectAs("postgres");
        try {
          if (created.database) {
            await attempt(async () => {
              await server.query(`DROP DATABASE "${name}" WITH (FORCE)`);
              created.database = false;
            });
          }
          if (created.role) {
            await attempt(async () => {
              await server.query(`DROP ROLE "${runtimeRole}"`);
              created.role = false;
            });
          }
        } finally {
          await server.end();
        }
      });
    }
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        "Cleaning up the test database failed.",
      );
    }
  };

  try {
    const server = await connectAs("postgres");
    try {
      const { rows } = await server.query<{ server_version_num: string }>(
        "SHOW server_version_num",
      );
      const version = Number(rows[0]?.server_version_num);
      if (!(version >= 180_000)) {
        throw new Error(`These tests need PostgreSQL 18, not ${version}.`);
      }
      await server.query(`CREATE DATABASE "${name}"`);
      created.database = true;
      await server.query(
        `CREATE ROLE "${runtimeRole}" LOGIN PASSWORD '${runtimePassword}'`,
      );
      created.role = true;
    } finally {
      await server.end();
    }
  } catch (error) {
    await drop().catch(() => {
      // Preserve the setup failure.
    });
    throw error;
  }

  const runtimePoolConfig = (): PoolConfig => ({
    ...createPostgresPoolConfig(admin),
    database: name,
    user: runtimeRole,
    password: runtimePassword,
  });

  return {
    name,
    runtimeRole,
    runtimePassword,
    connect: (overrides) => connectAs(name, overrides),
    connectAsRuntime: () =>
      connectAs(name, { user: runtimeRole, password: runtimePassword }),
    runtimePoolConfig,
    runtimePool: () => {
      const pool = new Pool(runtimePoolConfig());
      // An idle client's connection error removes it from the pool; the next query surfaces a lasting failure.
      pool.on("error", () => {});
      pools.push(pool);
      return pool;
    },
    runMigrate: async (variables = {}) => {
      const environment: NodeJS.ProcessEnv = { ...process.env };
      for (const variable of Object.values(postgresVariables)) {
        delete environment[variable];
      }
      environment[postgresVariables.host] = admin.host;
      environment[postgresVariables.port] = String(admin.port);
      environment[postgresVariables.user] = admin.user;
      if (admin.auth.mode === "password") {
        environment[postgresVariables.password] = admin.auth.password;
      }
      environment[postgresVariables.database] = name;
      for (const [key, value] of Object.entries(variables)) {
        environment[postgresVariables[key as keyof typeof postgresVariables]] =
          value;
      }
      try {
        const { stdout, stderr } = await promisify(execFile)(
          "yarn",
          ["workspace", "@apps/hash-agent", "migrate"],
          { cwd: repositoryRoot, env: environment },
        );
        return { code: 0, stdout, stderr };
      } catch (error) {
        const failed = error as {
          code?: number;
          stdout: string;
          stderr: string;
        };
        return {
          code: failed.code ?? 1,
          stdout: failed.stdout,
          stderr: failed.stderr,
        };
      }
    },
    grantRuntime: async (schema) => {
      const owner = await connectAs(name);
      try {
        await owner.query(
          `GRANT USAGE ON SCHEMA "${schema}" TO "${runtimeRole}"`,
        );
        await owner.query(
          `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${schema}" TO "${runtimeRole}"`,
        );
        await owner.query(
          `REVOKE INSERT, UPDATE, DELETE ON "${schema}".schema_version FROM "${runtimeRole}"`,
        );
      } finally {
        await owner.end();
      }
    },
    drop,
  };
};

/** Register `beforeAll`/`afterAll` hooks for a throwaway test database, optionally migrated and with an owner client. */
export const useTestDatabase = ({
  migrate = true,
  owner: withOwner = false,
  schema = "hash_agent",
}: {
  readonly migrate?: boolean;
  readonly owner?: boolean;
  readonly schema?: string;
} = {}) => {
  let database: TestDatabase | undefined;
  let owner: Client | undefined;
  let pool: Pool | undefined;
  beforeAll(async () => {
    database = await createTestDatabase();
    if (migrate) {
      const migrated = await database.runMigrate();
      if (migrated.code !== 0) {
        throw new Error(`migrate failed: ${migrated.stderr}`);
      }
      await database.grantRuntime(schema);
    }
    if (withOwner) {
      owner = await database.connect();
    }
  });
  afterAll(async () => {
    try {
      await owner?.end();
    } finally {
      await database?.drop();
    }
  });
  const testDatabase = () => {
    if (database === undefined) {
      throw new Error("The test database was not created.");
    }
    return database;
  };
  return {
    testDatabase,
    ownerClient: () => {
      if (owner === undefined) {
        throw new Error("The owner connection was not opened.");
      }
      return owner;
    },
    runtimePool: () => {
      pool ??= testDatabase().runtimePool();
      return pool;
    },
    newRuntimePool: () => testDatabase().runtimePool(),
  };
};

/** Runs every statement of `pool`'s clients through `around`, which may delay, replace or fail it. */
type Around = (
  sql: string,
  run: () => Promise<unknown>,
  client: PoolClient,
  /** The statement's parameters, none when it has none. */
  params: readonly unknown[],
) => Promise<unknown>;

/** `pool`, with its statements going through the `around` it returns a setter for. */
export const interceptPool = (pool: Pool) => {
  let around: Around = (_sql, run) => run();
  const patched = new WeakSet<PoolClient>();
  const connect = pool.connect.bind(pool) as () => Promise<PoolClient>;
  const connectPatched = async () => {
    const client = await connect();
    if (!patched.has(client)) {
      patched.add(client);
      const query = client.query.bind(client) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      (client as unknown as { query: unknown }).query = (...args: unknown[]) =>
        around(
          String(args[0]),
          () => query(...args),
          client,
          Array.isArray(args[1]) ? args[1] : [],
        );
    }
    return client;
  };
  // `pool.query` checks a client out with a callback.
  const connectIntercepted = (
    callback?: (error: unknown, client?: PoolClient) => void,
  ) => {
    if (callback === undefined) {
      return connectPatched();
    }
    void (async () => {
      let client: PoolClient;
      try {
        client = await connectPatched();
      } catch (error) {
        callback(error);
        return;
      }
      callback(undefined, client);
    })();
    return undefined;
  };
  Object.assign(pool, { connect: connectIntercepted });
  return {
    pool,
    setAround: (next: Around) => {
      around = next;
    },
  };
};
