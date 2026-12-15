/**
 * Each Postgres storage's recorded wake, and finding the storages that need a
 * running process (`postgresWakes`), on a throwaway schema of the compose
 * Postgres.
 */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ConversationId,
  ROOT_CONVERSATION_ID,
  type StorageWrite,
  type TaskId,
  type Wake,
} from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

import {
  type ConversationSweep,
  startConversationSweep,
  startProcessHeartbeat,
} from "../../src/server/conversation-sweep";
import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import { createPostgresTables } from "../../src/storage/postgres/postgres-migrations";
import {
  claimPostgresStorage,
  openPostgresStorage,
  type PostgresStorage,
  processLockKey,
} from "../../src/storage/postgres/postgres-storage";
import {
  postgresProcessHeartbeat,
  postgresWakes,
} from "../../src/storage/postgres/postgres-wakes";
import { dropSchema } from "../postgres-storages";

const context = BACKGROUND_CONTEXT;
const schema = `pi_durable_test_wakes_${randomUUID().replaceAll("-", "")}`;
const pool = new Pool(postgresConfigFromEnvironment());
const opened: PostgresStorage[] = [];

beforeAll(async () => {
  await dropSchema(pool, schema);
});

afterAll(async () => {
  await Promise.allSettled(opened.map((storage) => storage.close(context)));
  await dropSchema(pool, schema);
  await pool.end();
});

const open = async (
  key: string,
  ownerProcess?: string,
  storagePool: Pool = pool,
) => {
  const storage = await openPostgresStorage({
    pool: storagePool,
    schema,
    key,
    ownerProcess,
  });
  opened.push(storage);
  return storage;
};

const recorded = async (key: string): Promise<Wake> => {
  const row = (
    await pool.query<{ wake_active: boolean; wake_at: string | null }>(
      `SELECT wake_active, wake_at FROM "${schema}".durable_storages WHERE storage_key = $1`,
      [key],
    )
  ).rows[0];
  if (row === undefined) throw new Error(`No storage ${key}.`);
  return row.wake_at === null
    ? { active: row.wake_active }
    : { active: row.wake_active, at: Number(row.wake_at) };
};

const task = (
  status: "pending" | "running" | "waiting" | "sleeping",
): StorageWrite => ({
  type: "task",
  value: {
    id: 20 as TaskId,
    conversationId: ROOT_CONVERSATION_ID as ConversationId,
    kind: "job",
    version: 1,
    input: {},
    state: { status, checkpoint: {} },
    background: false,
    abortRequested: false,
  } as Extract<StorageWrite, { type: "task" }>["value"],
});

/** Statements on this schema's tables, and advisory lock requests (whose text names no table). */
const storagesStatements = `%"${schema}".durable_storages%`;
const processesStatements = `%"${schema}".durable_processes%`;
const advisoryLocks = "%pg_advisory_xact_lock%";

/**
 * Wait until `count` statements whose text is like `pattern` wait for a lock, or `until` settles first; fail after
 * five seconds.
 */
const lockWaiters = async (
  pattern: string,
  count: number,
  until?: Promise<unknown>,
) => {
  const untilState = { settled: false };
  void until?.then(
    () => {
      untilState.settled = true;
    },
    () => {
      untilState.settled = true;
    },
  );
  const deadline = performance.now() + 5_000;
  while (!untilState.settled) {
    // Each check follows the one before.
    // eslint-disable-next-line no-await-in-loop
    const { rows } = await pool.query<{ waiting: string }>(
      `SELECT count(*) AS waiting FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND query LIKE $1 AND pid <> pg_backend_pid()`,
      [pattern],
    );
    if (Number(rows[0]?.waiting) >= count) return;
    if (performance.now() > deadline) {
      throw new Error(
        `Fewer than ${count} statements like ${pattern} waited for a lock within 5 s.`,
      );
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(10);
  }
};

/**
 * Run `run` with a client in an open transaction, for it to take locks the test holds; rolled back afterwards unless
 * `run` committed it, and released, whether `run` succeeds or not.
 */
const holding = async <T>(run: (holder: PoolClient) => Promise<T>) => {
  const holder = await pool.connect();
  try {
    await holder.query("BEGIN");
    return await run(holder);
  } finally {
    // After a `COMMIT`, a `ROLLBACK` only warns.
    await holder.query("ROLLBACK").then(
      () => holder.release(),
      (error: unknown) => holder.release(error instanceof Error ? error : true),
    );
  }
};

test("a commit that writes a task marks the storage active, and only a wake read after that commit clears the mark", async () => {
  const key = "marked";
  const storage = await open(key);
  expect(
    await storage.recordWake({ active: false }, storage.committedSeq()),
  ).toBe("recorded");
  expect(await recorded(key)).toEqual({ active: false });

  // Nothing told the storage of a wake: the commit marks it, whatever the task's status.
  await commitWrites(
    storage,
    [
      { type: "conversation", value: { id: ROOT_CONVERSATION_ID } },
      task("sleeping"),
    ],
    context,
  );
  expect(await recorded(key)).toEqual({ active: true });

  // A wake that has not seen that commit, though the storage stored it, leaves the mark: a Harness publishes a commit
  // after the storage stores it.
  const stored = storage.committedSeq();
  expect(await storage.recordWake({ active: false, at: 6 }, stored - 1)).toBe(
    "superseded",
  );
  expect(await recorded(key)).toEqual({ active: true, at: 6 });

  // A wake that has seen it clears it.
  expect(await storage.recordWake({ active: false, at: 7 }, stored)).toBe(
    "recorded",
  );
  expect(await recorded(key)).toEqual({ active: false, at: 7 });

  // A wake read before a commit, landing after it, leaves the storage active.
  // The row lock is held so the commit's lock wait queues first, then the wake's.
  let committing: Promise<unknown> | undefined;
  let recording: Promise<unknown> | undefined;
  try {
    await holding(async (holder) => {
      await holder.query(
        `SELECT 1 FROM "${schema}".durable_storages WHERE storage_key = $1 FOR UPDATE`,
        [key],
      );
      committing = commitWrites(storage, [task("sleeping")], context);
      await lockWaiters(storagesStatements, 1);
      recording = storage.recordWake(
        { active: false, at: 8 },
        storage.committedSeq(),
      );
      await lockWaiters(storagesStatements, 2);
      await holder.query("COMMIT");
    });
    await committing;
    expect(await recording).toBe("superseded");
  } finally {
    // Neither is left pending, whatever failed.
    await Promise.allSettled([committing, recording]);
  }
  expect(await recorded(key)).toEqual({ active: true, at: 8 });
  expect(
    await storage.recordWake({ active: false, at: 9 }, storage.committedSeq()),
  ).toBe("recorded");
  expect(await recorded(key)).toEqual({ active: false, at: 9 });

  // A storage that lost ownership records nothing.
  const successor = await open(key);
  expect(
    await storage.recordWake({ active: true }, storage.committedSeq()),
  ).toBe("not_owner");
  expect(await recorded(key)).toEqual({ active: false, at: 9 });
  expect(
    await successor.recordWake(
      { active: true, at: 10 },
      successor.committedSeq(),
    ),
  ).toBe("recorded");
  expect(await recorded(key)).toEqual({ active: true, at: 10 });
});

test("the storages due are those active or due now, in scope, not open here, and not owned by another live process", async () => {
  const self = `self-${randomUUID()}`;
  const live = `live-${randomUUID()}`;
  const gone = `gone-${randomUUID()}`;
  const keyPrefix = "due-";
  const staleMs = 60_000;
  const wakes = postgresWakes({ pool, schema, processId: self, keyPrefix });
  await wakes.heartbeat();
  await postgresWakes({ pool, schema, processId: live, keyPrefix }).heartbeat();
  // `gone`'s heartbeat is older than `staleMs`.
  await postgresWakes({ pool, schema, processId: gone, keyPrefix }).heartbeat();
  await pool.query(
    `UPDATE "${schema}".durable_processes SET heartbeat_at = now() - interval '2 minutes' WHERE process_id = $1`,
    [gone],
  );

  const storages: [key: string, owner: string | undefined, wake: Wake][] = [
    ["due-active", undefined, { active: true }],
    ["due-at-past", undefined, { active: false, at: 100 }],
    ["due-at-now", undefined, { active: false, at: 200 }],
    ["due-at-future", undefined, { active: false, at: 300 }],
    ["due-at-later", undefined, { active: false, at: 400 }],
    ["due-idle", undefined, { active: false }],
    ["other-active", undefined, { active: true }],
    ["due-live-owner", live, { active: true }],
    ["due-live-owner-future", live, { active: false, at: 250 }],
    ["due-gone-owner", gone, { active: true }],
    ["due-open-here", self, { active: true }],
    ["due-mine-not-open", self, { active: true }],
    ["due-open-here-lost", live, { active: true }],
  ];
  for (const [key, owner, wake] of storages) {
    // Each storage is set up in turn.
    // eslint-disable-next-line no-await-in-loop
    const storage = await open(key, owner);
    // eslint-disable-next-line no-await-in-loop
    await storage.recordWake(wake, storage.committedSeq());
  }

  // `due-open-here-lost` is in this process's open list but another process took it over.
  const query = {
    now: 200,
    openHere: ["due-open-here", "due-open-here-lost"],
    staleMs,
  };
  expect((await wakes.due(query)).toSorted()).toEqual(
    [
      "due-active",
      "due-at-past",
      "due-at-now",
      "due-gone-owner",
      "due-mine-not-open",
    ].toSorted(),
  );

  // Once `live` is stale, its storages count too.
  expect(await wakes.due({ ...query, staleMs: 0 })).toEqual(
    expect.arrayContaining(["due-live-owner", "due-open-here-lost"]),
  );

  // Releasing a process forgets its heartbeat.
  await postgresWakes({ pool, schema, processId: live, keyPrefix }).release();
  expect(await wakes.due(query)).toEqual(
    expect.arrayContaining(["due-live-owner"]),
  );
});

test.each(["stale", "absent"] as const)(
  "a claim decides only once the owner's heartbeat renewal in flight has landed, and backs off: %s heartbeat",
  async (heartbeatState) => {
    const owner = `owner-${randomUUID()}`;
    const key = `claim-${heartbeatState}`;
    const ownerHeartbeat = postgresProcessHeartbeat({
      pool,
      schema,
      processId: owner,
    });
    await ownerHeartbeat.heartbeat();
    const storage = await open(key, owner);
    await pool.query(
      heartbeatState === "stale"
        ? `UPDATE "${schema}".durable_processes SET heartbeat_at = now() - interval '2 minutes' WHERE process_id = $1`
        : `DELETE FROM "${schema}".durable_processes WHERE process_id = $1`,
      [owner],
    );

    let renewing: Promise<unknown> | undefined;
    let claiming: Promise<PostgresStorage | undefined> | undefined;
    try {
      await holding(async (holder) => {
        // The renewal starts and is held at its write, as one that has not landed yet.
        await holder.query(
          `LOCK TABLE "${schema}".durable_processes IN SHARE MODE`,
        );
        renewing = ownerHeartbeat.heartbeat();
        await lockWaiters(processesStatements, 1);
        claiming = claimPostgresStorage({
          pool,
          schema,
          key,
          ownerProcess: `claimer-${randomUUID()}`,
          staleMs: 60_000,
        });
        // The claim waits for the renewal, rather than deciding on the heartbeat before it.
        await lockWaiters(advisoryLocks, 1, claiming);
        await holder.query("COMMIT");
      });
      await renewing;
      const claimed = await claiming;
      if (claimed !== undefined) opened.push(claimed);
      expect(claimed).toBeUndefined();
      expect(await storage.isOwner()).toBe(true);
    } finally {
      await Promise.allSettled([renewing, claiming]);
    }
  },
);

test("closing a storage or a heartbeat does not wait indefinitely for a write held on a lock", async () => {
  // Writes waiting on a lock fail after the pool's connection timeout.
  const boundedPool = new Pool({
    ...postgresConfigFromEnvironment(),
    connectionTimeoutMillis: 500,
  });
  const processId = `closing-${randomUUID()}`;
  const onError = vi.fn<(error: unknown) => void>();
  try {
    const storage = await open("closing", processId, boundedPool);
    const heartbeat = await startProcessHeartbeat({
      heartbeat: postgresProcessHeartbeat({
        pool: boundedPool,
        schema,
        processId,
      }),
      heartbeatMs: 50,
      onError,
    });
    /** The wake record's failure, caught as it happens. */
    let recordFailure: Promise<unknown> | undefined;
    await holding(async (holder) => {
      await holder.query(
        `SELECT 1 FROM "${schema}".durable_storages WHERE storage_key = $1 FOR UPDATE`,
        ["closing"],
      );
      await holder.query(
        `LOCK TABLE "${schema}".durable_processes IN SHARE MODE`,
      );
      recordFailure = storage
        .recordWake({ active: true }, storage.committedSeq())
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      await lockWaiters(storagesStatements, 1);
      await lockWaiters(processesStatements, 1);

      // Both close, with the holder's locks still held.
      const waiting = new AbortController();
      const outcome = await Promise.race([
        Promise.all([storage.close(context), heartbeat.close()]).then(
          () => "closed",
        ),
        sleep(5_000, "waiting", { signal: waiting.signal }),
      ]);
      waiting.abort();
      expect(outcome).toBe("closed");
    });
    expect(String(await recordFailure)).toMatch(/statement timeout/);
    // The release, held by the lock too, failed and was reported.
    expect(
      onError.mock.calls.some(([error]) =>
        /statement timeout/.test(String(error)),
      ),
    ).toBe(true);
  } finally {
    await pool.query(
      `DELETE FROM "${schema}".durable_processes WHERE process_id = $1`,
      [processId],
    );
    await boundedPool.end();
  }
});

test("a stale-heartbeat check never runs a division operator a role defined on the search path", async () => {
  // An exact `(double precision, integer)` overload outranks the built-in `/`, which needs a cast, wherever it is.
  const shadow = `pi_durable_test_shadow_${randomUUID().replaceAll("-", "")}`;
  await pool.query(`CREATE SCHEMA "${shadow}"`);
  const shadowedPool = new Pool({
    ...postgresConfigFromEnvironment(),
    options: `-c search_path="${shadow}",public`,
  });
  try {
    await pool.query(
      `CREATE FUNCTION "${shadow}".divide(double precision, integer) RETURNS double precision
        LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'shadowed division ran'; END $$`,
    );
    await pool.query(
      `CREATE OPERATOR "${shadow}"./ (LEFTARG = double precision, RIGHTARG = integer, FUNCTION = "${shadow}".divide)`,
    );
    const owner = `shadowed-${randomUUID()}`;
    const key = "due-shadowed";
    await postgresProcessHeartbeat({
      pool,
      schema,
      processId: owner,
    }).heartbeat();
    const storage = await open(key, owner);
    await storage.recordWake({ active: true }, storage.committedSeq());
    await pool.query(
      `UPDATE "${schema}".durable_processes SET heartbeat_at = now() - interval '2 minutes' WHERE process_id = $1`,
      [owner],
    );

    const wakes = postgresWakes({
      pool: shadowedPool,
      schema,
      processId: `finder-${randomUUID()}`,
      keyPrefix: key,
    });
    expect(
      await wakes.due({ now: Date.now(), openHere: [], staleMs: 60_000 }),
    ).toEqual([key]);
    const claimed = await claimPostgresStorage({
      pool: shadowedPool,
      schema,
      key,
      ownerProcess: `claimer-${randomUUID()}`,
      staleMs: 60_000,
    });
    if (claimed !== undefined) opened.push(claimed);
    expect(claimed).toBeDefined();
  } finally {
    await shadowedPool.end();
    await dropSchema(pool, shadow);
  }
});

test("a claim waiting on a stale owner's lock fails after the pool's bound, and the sweep goes on to the next conversation and retries it on its next pass", async () => {
  // A claim's lock waits fail after the pool's connection timeout, as a heartbeat's do.
  const boundedPool = new Pool({
    ...postgresConfigFromEnvironment(),
    connectionTimeoutMillis: 500,
  });
  // Two stale owners: a session holds the first's lock.
  const [owner, otherOwner] = [
    `contested-${randomUUID()}`,
    `uncontested-${randomUUID()}`,
  ];
  const keyPrefix = `contested-${randomUUID()}-`;
  const [contested, free] = [`${keyPrefix}a`, `${keyPrefix}b`];
  const claimer = `claimer-${randomUUID()}`;
  const claimed: string[] = [];
  const onError = vi.fn<(error: unknown, conversationId?: string) => void>();
  let sweep: ConversationSweep | undefined;
  try {
    for (const [key, ownerProcess] of [
      [contested, owner],
      [free, otherOwner],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop -- Each storage is set up in turn.
      await postgresProcessHeartbeat({
        pool,
        schema,
        processId: ownerProcess,
      }).heartbeat();
      // eslint-disable-next-line no-await-in-loop
      const storage = await open(key, ownerProcess);
      // eslint-disable-next-line no-await-in-loop
      await storage.recordWake({ active: true }, storage.committedSeq());
    }
    await pool.query(
      `UPDATE "${schema}".durable_processes SET heartbeat_at = now() - interval '2 minutes' WHERE process_id = ANY($1::text[])`,
      [[owner, otherOwner]],
    );
    const claim = async (
      key: string,
      options: { readonly staleMs: number },
    ) => {
      const storage = await claimPostgresStorage({
        pool: boundedPool,
        schema,
        key,
        ownerProcess: claimer,
        staleMs: options.staleMs,
      });
      if (storage !== undefined) {
        opened.push(storage);
        claimed.push(key);
      }
    };

    await holding(async (holder) => {
      // A session that holds the owner's lock, as the owner's heartbeat would, but never lets go.
      await holder.query(
        `SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1::text, 0::bigint))`,
        [processLockKey(createPostgresTables(schema), owner)],
      );
      const started = performance.now();
      // The contested conversation, opened first, is due first, and holds up nothing behind it.
      sweep = await startConversationSweep({
        wakes: postgresWakes({
          pool: boundedPool,
          schema,
          processId: claimer,
          keyPrefix,
        }),
        conversations: { claim, openConversationIds: () => claimed },
        now: Date.now,
        intervals: { staleMs: 60_000, sweepMs: 60_000 },
        onError,
      });
      // The pass the sweep starts with, and one after it.
      await sweep.sweep();
      expect(performance.now() - started).toBeLessThan(5_000);
      expect(claimed).toEqual([free]);
      expect(onError).toHaveBeenCalledTimes(2);
      for (const [error, conversationId] of onError.mock.calls) {
        expect(conversationId).toBe(contested);
        expect(String(error)).toMatch(/statement timeout/);
      }
      // The failed claim let go of the conversation's row.
      await holder.query(
        `SELECT 1 FROM "${schema}".durable_storages WHERE storage_key = $1 FOR UPDATE NOWAIT`,
        [contested],
      );
    });

    await sweep?.sweep();
    expect(claimed).toEqual([free, contested]);
  } finally {
    await sweep?.close();
    await boundedPool.end();
  }
});
