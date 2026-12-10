import { createPostgresTables } from "./postgres-migrations";
/**
 * The storages in a Postgres schema that need a running process, for a process that does not have them open: those
 * whose recorded wake (`PostgresStorage.recordWake()`) is active or due, and whose owning process is gone.
 *
 * A process opening storages names itself (`openPostgresStorage`'s `ownerProcess`) and keeps a heartbeat row in
 * `durable_processes`. Another process passes over a storage whose owner's heartbeat is fresh, since opening it would
 * take ownership from a process that is still running it, and picks it up once that heartbeat is stale or gone.
 */
import {
  boundedWriteTimeout,
  inTransaction,
  migratePostgresSchema,
  processLockKey,
} from "./postgres-storage";

import type { Pool } from "pg";

export type PostgresWakesOptions = {
  readonly pool: Pool;
  readonly schema: string;
  /** This process, as its storages' `ownerProcess` names it. */
  readonly processId: string;
  /** Only storages whose key starts with this; `""` for every storage in the schema. */
  readonly keyPrefix: string;
};

/**
 * A process's heartbeat row in `durable_processes`, which vouches for the storages it owns while it is fresh.
 *
 * Each write takes the process's advisory lock (`processLockKey`), which a claim of one of its storages holds while it
 * decides, so a renewal or release lands wholly before or after that decision. A write waiting on a lock fails after
 * the pool's connection timeout (`boundedWriteTimeout`), so closing a process does not wait on it indefinitely.
 */
export const postgresProcessHeartbeat = (
  options: Pick<PostgresWakesOptions, "pool" | "schema" | "processId">,
) => {
  const { pool, schema, processId } = options;
  const tables = createPostgresTables(schema);
  return {
    /** Record that this process is alive, by the database's clock once its lock is held. */
    heartbeat: async () => {
      await migratePostgresSchema({ pool, schema });
      await inTransaction(pool, "BEGIN", async (client) => {
        await client.query(
          `SELECT pg_catalog.set_config('statement_timeout'::text, $1::text, true)`,
          [boundedWriteTimeout(pool)],
        );
        await client.query(
          `SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1::text, 0::bigint))`,
          [processLockKey(tables, processId)],
        );
        await client.query(
          `INSERT INTO ${tables.durableProcesses} (process_id, heartbeat_at) VALUES ($1, pg_catalog.clock_timestamp())
              ON CONFLICT (process_id) DO UPDATE SET heartbeat_at = excluded.heartbeat_at`,
          [processId],
        );
      });
    },

    /** Forget this process's heartbeat, once it has closed its storages, so others need not wait for it to go stale. */
    release: async () => {
      await inTransaction(pool, "BEGIN", async (client) => {
        await client.query(
          `SELECT pg_catalog.set_config('statement_timeout'::text, $1::text, true)`,
          [boundedWriteTimeout(pool)],
        );
        await client.query(
          `SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1::text, 0::bigint))`,
          [processLockKey(tables, processId)],
        );
        await client.query(
          `DELETE FROM ${tables.durableProcesses} WHERE process_id = $1`,
          [processId],
        );
      });
    },
  };
};

export const postgresWakes = (options: PostgresWakesOptions) => {
  const { pool, schema, processId, keyPrefix } = options;
  const tables = createPostgresTables(schema);

  return {
    ...postgresProcessHeartbeat({ pool, schema, processId }),

    /**
     * Keys of the storages that need a process now (active, or a wake at or before `now` on the Harness clock), in
     * scope, leaving out `openHere`, the keys this process has open, and those another live process owns: a heartbeat
     * within `staleMs`.
     */
    due: async (query: {
      readonly now: number;
      readonly openHere: readonly string[];
      readonly staleMs: number;
    }): Promise<string[]> => {
      await migratePostgresSchema({ pool, schema });
      const { rows } = await pool.query<{ storage_key: string }>(
        `SELECT storages.storage_key FROM ${tables.durableStorages} AS storages
          WHERE (storages.wake_active OR storages.wake_at <= $5)
            AND pg_catalog.starts_with(storages.storage_key, $1::text)
            AND NOT (storages.owner_process IS NOT DISTINCT FROM $2 AND storages.storage_key = ANY($3::text[]))
            AND (
              storages.owner_process IS NULL
              OR storages.owner_process = $2
              OR NOT EXISTS (
                SELECT 1 FROM ${tables.durableProcesses} AS processes
                WHERE processes.process_id = storages.owner_process
                  AND processes.heartbeat_at > pg_catalog.now() - pg_catalog.make_interval(secs => $4::double precision / 1000)
              )
            )
          ORDER BY storages.storage_id`,
        [keyPrefix, processId, query.openHere, query.staleMs, query.now],
      );
      return rows.map((row) => row.storage_key);
    },
  };
};

export type PostgresWakes = ReturnType<typeof postgresWakes>;
