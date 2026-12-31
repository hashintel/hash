/**
 * What a server does on its start with the turns a stopped server left, over HTTP and Postgres: no send or stop
 * reaches the second server unless a test says so. The file's database holds only the conversations made here, and
 * every test leaves them finished.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { AssistantEntry, LiveDoc } from "@earendil-works/pi-durable";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { maxRecoveringOpens } from "../../src/server/recover-conversations.ts";
import { unfinishedStorageKeys } from "../../src/storage/postgres/postgres-unfinished-storages.ts";
import {
  abort,
  aliceIn,
  crashAt,
  gatedPool,
  heldProvider,
  keyOf,
  mainEnvironment,
  observe,
  observedFrame,
  poolIsIdle,
  readStored,
  runtimePool,
  schema,
  scriptedProvider,
  send,
  serveErrors,
  settledFrame,
  setUpHashAgentFixture,
  startServer,
  storageRow,
  submit,
  testDatabase,
  textOf,
  waitFor,
  withServer,
} from "./hash-agent-fixture.ts";
import { interceptPool } from "./postgres-test-database.ts";

import type { HashAgentServer } from "../../src/server/server.ts";

/** The storage key of each `peek` and `acquire` of a server's registry that has not settled. */
const awaitedWriters = vi.hoisted(() => new Map<symbol, string>());
vi.mock(
  import("../../src/server/conversation-registry.ts"),
  async (importOriginal) => {
    const original = await importOriginal();
    return {
      ...original,
      createConversationRegistry: (options) => {
        const conversations = original.createConversationRegistry(options);
        const tracked =
          <T>(ask: (key: string) => Promise<T>) =>
          async (key: string) => {
            const call = Symbol(key);
            awaitedWriters.set(call, key);
            try {
              return await ask(key);
            } finally {
              awaitedWriters.delete(call);
            }
          };
        return Object.assign(conversations, {
          peek: tracked(conversations.peek),
          acquire: tracked(conversations.acquire),
        });
      },
    };
  },
);

setUpHashAgentFixture();

const unfinished = () => unfinishedStorageKeys(runtimePool(), schema);

let recoverErrors: { storageKey: string; error: unknown }[] = [];
beforeEach(() => {
  recoverErrors = [];
});
afterEach(async () => {
  const left = await unfinished();
  // What a failed test leaves is not the next one's to recover.
  await runtimePool().query(`UPDATE "${schema}".tasks SET status = 'terminal'`);
  if (left.length > 0) {
    throw new Error(`Left unfinished: ${left.join(", ")}`);
  }
});

/** What `main.ts` tells its server to recover. */
const recoverUnfinished = async () => ({
  storageKeys: await unfinished(),
  onError: (storageKey: string, error: unknown) => {
    recoverErrors.push({ storageKey, error });
  },
});

type StoredTaskRecord = {
  readonly restarts?: number;
  readonly state: {
    readonly status: string;
    readonly until?: number;
    readonly checkpoint?: { readonly phase?: string };
  };
};

/** The records of the unfinished tasks of `key`. */
const unfinishedTasks = async (key: string) =>
  (
    await runtimePool().query<{ id: string; record: string }>(
      `SELECT t.id, t.record FROM "${schema}".tasks t JOIN "${schema}".storages USING (storage_id)
        WHERE storage_key = $1 AND t.status <> 'terminal' ORDER BY t.id`,
      [key],
    )
  ).rows.map(({ id, record }) => ({
    id,
    record: JSON.parse(record) as StoredTaskRecord,
  }));

const submitted = async (
  server: HashAgentServer,
  conversationId: string,
  deliveryKey: string,
) => {
  const response = await submit(server, {
    ...aliceIn(conversationId),
    body: send(deliveryKey),
  });
  expect(response.status).toBe(200);
  return String(response.body.submissionId);
};

/** Conversations whose turn, a request the model has not answered, a server's `close()` interrupted. */
const interruptTurns = async (
  conversationIds: readonly string[],
  queued: readonly string[] = [],
) => {
  const holding = heldProvider();
  const server = await startServer(holding);
  try {
    for (const conversationId of conversationIds) {
      for (const deliveryKey of ["first", ...queued]) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Conversations and sends are stored in this order.
        await submitted(server, conversationId, deliveryKey);
      }
    }
    await waitFor(() => holding.started === conversationIds.length);
  } finally {
    await server.close();
  }
  expect(await unfinished()).toEqual(conversationIds.map((id) => keyOf(id)));
};

const answering = (answers: number, options: { held?: boolean } = {}) => {
  const scripted = scriptedProvider();
  scripted.script(
    Array.from({ length: answers }, (_unused, index) =>
      scripted.step(`Answer ${index + 1}.`, options),
    ),
  );
  return scripted;
};

const answeredWith = async (
  server: HashAgentServer,
  conversationId: string,
  count = 1,
) => {
  const { record } = await settledFrame(server, aliceIn(conversationId), count);
  expect(new Set(record.settlements.map(({ outcome }) => outcome))).toEqual(
    new Set(["completed"]),
  );
  return textOf(record.messages.at(-1)?.parts).text;
};

/** A pool that records each claim of a storage, and holds or fails those of the keys it is given. */
const claimingPool = () => {
  const { pool, setAround } = interceptPool(testDatabase().runtimePool());
  const claims: string[] = [];
  const held = new Map<string, PromiseWithResolvers<void>>();
  const holding = new Set<string>();
  const failing = new Set<string>();
  let mostHeld = 0;
  setAround(async (sql, run, _client, params) => {
    if (!sql.includes(".storages (storage_key, owner_token")) {
      return run();
    }
    const key = String(params[0]);
    claims.push(key);
    if (failing.has(key)) {
      throw new Error(`Injected: ${key}`);
    }
    if (holding.has(key)) {
      const gate = held.get(key) ?? Promise.withResolvers<void>();
      held.set(key, gate);
      mostHeld = Math.max(mostHeld, held.size);
      await gate.promise;
      held.delete(key);
    }
    return run();
  });
  return {
    pool,
    /** The key of every claim sent, in order. */
    claims,
    holding,
    failing,
    held: () => [...held.keys()],
    mostHeld: () => mostHeld,
    release: (key: string) => {
      held.get(key)?.resolve();
    },
    /** Holds nothing more, and lets go of what is held. */
    releaseAll: () => {
      holding.clear();
      for (const gate of held.values()) {
        gate.resolve();
      }
    },
    checkedOut: () => pool.totalCount - pool.idleCount,
  };
};

test("a turn cut off by its server's crash is finished by the next one, for a client that only watches", async () => {
  await crashAt("crashed", "pi.tool-result", {
    name: "activate_skill",
    arguments: { name: "eliciting" },
  });
  expect(await unfinished()).toEqual([keyOf("crashed")]);
  const scripted = answering(1, { held: true });
  await withServer(
    async (server) => {
      const watching = await observe(server, aliceIn("crashed"));
      expect((await watching.frameWhen(() => true, 0)).record.state).toBe(
        "running",
      );
      await scripted.release();
      const { record } = await watching.frameWhen(
        ({ state }) => state === "idle",
      );
      expect(textOf(record.messages.at(-1)?.parts).text).toBe("Answer 1.");
      expect(record.settlements).toEqual([
        {
          submissionId: record.sendReceipts.first?.submissionId,
          outcome: "completed",
        },
      ]);
      watching.leave();
    },
    { provider: scripted, recover: await recoverUnfinished() },
  );
  expect(scripted.requests).toHaveLength(1);
  expect(recoverErrors).toEqual([]);
});

test("a turn a closing server interrupted is finished by the next one, and counts no restart", async () => {
  await interruptTurns(["closed"]);
  const interrupted = await unfinishedTasks(keyOf("closed"));
  expect(interrupted).toMatchObject([
    {
      record: {
        state: { status: "pending", checkpoint: { phase: "request" } },
      },
    },
  ]);
  expect(interrupted[0]?.record).not.toHaveProperty("restarts");

  const scripted = answering(1, { held: true });
  await withServer(
    async (server) => {
      const watching = await observe(server, aliceIn("closed"));
      expect((await watching.frameWhen(() => true, 0)).record.state).toBe(
        "running",
      );
      await waitFor(() => scripted.waiting === 1);
      const resumed = await unfinishedTasks(keyOf("closed"));
      expect(resumed).toHaveLength(1);
      expect(resumed[0]?.record).not.toHaveProperty("restarts");
      await scripted.release();
      const { record } = await watching.frameWhen(
        ({ state }) => state === "idle",
      );
      expect(textOf(record.messages.at(-1)?.parts).text).toBe("Answer 1.");
      expect(record.settlements).toMatchObject([{ outcome: "completed" }]);
      watching.leave();
    },
    { provider: scripted, recover: await recoverUnfinished() },
  );
  expect(scripted.requests).toHaveLength(1);
});

test("a turn recovered with nobody watching is finished, and its conversation then gives up its writer", async () => {
  await interruptTurns(["unwatched"]);
  const scripted = scriptedProvider();
  scripted.script([
    scripted.step("Answer 1.", { held: true }),
    scripted.step("Answered beside."),
  ]);
  await withServer(
    async (server) => {
      await waitFor(() => scripted.waiting === 1);
      // Finished and unused, the other conversation closes: the recovered one was looked at meanwhile, and kept.
      await submitted(server, "beside-unwatched", "first");
      expect(server.writers).toBe(2);
      await waitFor(() => server.writers === 1);
      expect(await unfinished()).toEqual([keyOf("unwatched")]);
      await scripted.release();
      await waitFor(() => server.writers === 0);
      expect(await unfinished()).toEqual([]);
      expect(await answeredWith(server, "unwatched")).toBe("Answer 1.");
    },
    {
      provider: scripted,
      recover: await recoverUnfinished(),
      idleSweepMs: 20,
    },
  );
  expect(scripted.requests).toHaveLength(2);
  expect(recoverErrors).toEqual([]);
});

test("a turn waiting to retry when its server closed is retried by the next one, not before its time", async () => {
  const gated = gatedPool();
  const failing = scriptedProvider();
  let attempts = 0;
  failing.script([
    () => {
      attempts += 1;
      return fauxAssistantMessage("", {
        stopReason: "error",
        errorMessage: "503 overloaded",
      });
    },
  ]);
  const server = await startServer(failing, { pool: gated.pool });
  try {
    // The commit that stores the wait is held until the server is closing, so this server never retries.
    const storing = gated.hold(".tasks", String.raw`\"phase\":\"retry\"`);
    await submitted(server, "retrying", "first");
    await storing;
    const closing = server.close();
    gated.release();
    await closing;
  } finally {
    gated.release();
    await server.close();
  }
  expect(attempts).toBe(1);
  const [waiting] = await unfinishedTasks(keyOf("retrying"));
  expect(waiting?.record.state).toMatchObject({
    status: "sleeping",
    until: expect.any(Number) as number,
  });

  const scripted = scriptedProvider();
  let requestedAt = 0;
  scripted.script([
    () => {
      requestedAt = Date.now();
      return fauxAssistantMessage("Retried.");
    },
  ]);
  await withServer(
    async (next) => {
      expect(await answeredWith(next, "retrying")).toBe("Retried.");
    },
    { provider: scripted, recover: await recoverUnfinished() },
  );
  expect(requestedAt).toBeGreaterThanOrEqual(
    waiting?.record.state.until ?? NaN,
  );
});

test("sends queued behind an interrupted turn are answered after it, in order", async () => {
  await interruptTurns(["queue"], ["second", "third"]);
  const scripted = answering(3);
  await withServer(
    async (server) => {
      expect(await answeredWith(server, "queue", 3)).toBe("Answer 3.");
    },
    { provider: scripted, recover: await recoverUnfinished() },
  );
  expect(
    scripted.requests.map(
      (messages) => messages.findLast(({ role }) => role === "user")?.content,
    ),
  ).toEqual(["Text of first", "Text of second", "Text of third"]);
});

test("a stop its server stored but did not finish ends the turn aborted, asking the model nothing", async () => {
  const ignoring = heldProvider({ ignoresAbort: true });
  const server = await startServer(ignoring);
  try {
    await submitted(server, "stopped", "first");
    await waitFor(() => ignoring.started === 1);
    expect((await abort(server, aliceIn("stopped"))).body).toEqual({
      status: "stop-requested",
    });
    const closing = server.close();
    ignoring.release();
    await closing;
  } finally {
    ignoring.release();
    await server.close();
  }
  expect(await unfinished()).toEqual([keyOf("stopped")]);

  const scripted = answering(1);
  await withServer(
    async (next) => {
      const { record } = await settledFrame(next, aliceIn("stopped"), 1);
      expect(record.settlements).toMatchObject([{ outcome: "aborted" }]);
    },
    { provider: scripted, recover: await recoverUnfinished() },
  );
  expect(scripted.requests).toEqual([]);
});

test("a conversation with nothing unfinished is not opened", async () => {
  await withServer(
    async (server) => {
      await submitted(server, "finished", "first");
      await answeredWith(server, "finished");
    },
    { provider: answering(1) },
  );
  await interruptTurns(["beside-finished"]);
  const finished = await storageRow(keyOf("finished"));
  const interrupted = await storageRow(keyOf("beside-finished"));
  await withServer(
    async (server) => {
      await answeredWith(server, "beside-finished");
      expect(await storageRow(keyOf("beside-finished"))).not.toEqual(
        interrupted,
      );
      expect(await storageRow(keyOf("finished"))).toEqual(finished);
    },
    { provider: answering(1), recover: await recoverUnfinished() },
  );
});

/** `src/main.ts` as a process, its output so far, and how it ended. */
const runMain = () => {
  const child = spawn(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      fileURLToPath(new URL("../../src/main.ts", import.meta.url)),
    ],
    { env: mainEnvironment() },
  );
  const output = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk: Buffer) => {
    output.stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output.stderr += chunk.toString();
  });
  return {
    child,
    output,
    exited: once(child, "close") as Promise<[number | null]>,
  };
};

test("the server process recovers what it finds unfinished: a turn whose model it does not know fails without a request", async () => {
  await interruptTurns(["process"]);
  await withServer(async (server) => {
    expect((await observedFrame(server, aliceIn("process"))).record.state).toBe(
      "running",
    );
  });

  const { child, output, exited } = runMain();
  try {
    await waitFor(() => output.stdout.includes("hash-agent.listening"));
    const { url } = JSON.parse(output.stdout.split("\n")[0] ?? "") as {
      url: string;
    };
    const { record } = await settledFrame(
      { url } as HashAgentServer,
      aliceIn("process"),
      1,
    );
    expect(record.settlements).toMatchObject([{ outcome: "failed" }]);
  } finally {
    child.kill("SIGTERM");
    await exited;
  }
  expect(output.stdout).toContain("hash-agent.stopped");
  expect(output.stderr).not.toContain("hash-agent.recover-failed");
  // The turn ended where Pi looks its model up, before it makes a request; an attempt would have left its entry.
  expect(
    await readStored(keyOf("process"), async (snapshot, rootId) => ({
      reason: (await snapshot.doc(LiveDoc, rootId)).runFailure?.reason,
      attempts: (
        await runtimePool().query(
          `SELECT 1 FROM "${schema}".entries JOIN "${schema}".storages USING (storage_id)
            WHERE storage_key = $1 AND kind = $2`,
          [keyOf("process"), AssistantEntry.kind],
        )
      ).rowCount,
    })),
  ).toEqual({ reason: "no_model", attempts: 0 });
});

test("the server process does not listen when it cannot read what is unfinished", async () => {
  const owner = await testDatabase().connect();
  const role = testDatabase().runtimeRole;
  try {
    await owner.query(`REVOKE SELECT ON "${schema}".tasks FROM "${role}"`);
    const { child, output, exited } = runMain();
    try {
      await waitFor(() => child.exitCode !== null);
    } finally {
      child.kill("SIGKILL");
      await exited;
    }
    expect(child.exitCode).toBe(1);
    expect(output.stderr).toContain("hash-agent.start-failed");
    expect(output.stderr).toContain("permission denied for table tasks");
    expect(output.stdout).toBe("");
  } finally {
    await owner.query(`GRANT SELECT ON "${schema}".tasks TO "${role}"`);
    await owner.end();
  }
});

test("more conversations than the pool has connections are opened a few at a time, without waiting for their turns, while another is served", async () => {
  const pooled = claimingPool();
  const ids = Array.from(
    { length: pooled.pool.options.max + 2 },
    (_unused, index) => `many-${index}`,
  );
  await interruptTurns(ids);
  for (const id of ids) {
    pooled.holding.add(keyOf(id));
  }
  const scripted = answering(ids.length + 1, { held: true });
  const server = await startServer(scripted, {
    pool: pooled.pool,
    recover: await recoverUnfinished(),
  });
  try {
    await waitFor(() => pooled.held().length >= maxRecoveringOpens);
    await submitted(server, "elsewhere", "first");
    for (const id of ids) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- Lets the opens go one at a time, in order.
      await waitFor(() => pooled.held().includes(keyOf(id)));
      pooled.release(keyOf(id));
    }
    // Every conversation reached the model, and none has been answered.
    await waitFor(() => scripted.waiting === ids.length + 1);
    expect(pooled.mostHeld()).toBe(maxRecoveringOpens);
    expect(pooled.claims.toSorted()).toEqual(
      [...ids, "elsewhere"].map((id) => keyOf(id)).toSorted(),
    );
    scripted.unblock();
    await Promise.all(
      [...ids, "elsewhere"].map((id) => answeredWith(server, id)),
    );
  } finally {
    pooled.releaseAll();
    scripted.unblock();
    await server.close();
  }
  expect(recoverErrors).toEqual([]);
  expect(serveErrors).toEqual([]);
  expect(pooled.checkedOut()).toBe(0);
});

test("a conversation that fails to open is told once with its key, and the others are finished", async () => {
  const failing = Array.from(
    { length: maxRecoveringOpens },
    (_unused, index) => `failing-${index}`,
  );
  await interruptTurns([...failing, "after-failing"]);
  const pooled = claimingPool();
  for (const id of failing) {
    pooled.failing.add(keyOf(id));
  }
  const server = await startServer(answering(1 + failing.length), {
    pool: pooled.pool,
    recover: await recoverUnfinished(),
  });
  try {
    await answeredWith(server, "after-failing");
    // Opened at the same time, they fail in any order.
    expect(
      recoverErrors.toSorted((left, right) =>
        left.storageKey.localeCompare(right.storageKey),
      ),
    ).toEqual(
      failing
        .map((id) => keyOf(id))
        .toSorted((left, right) => left.localeCompare(right))
        .map((storageKey) => ({
          storageKey,
          error: new Error(`Injected: ${storageKey}`),
        })),
    );
    expect(pooled.claims).toHaveLength(failing.length + 1);

    // Its next send opens it.
    pooled.failing.clear();
    await Promise.all(
      failing.map(async (id) => {
        await submitted(server, id, "first");
        await answeredWith(server, id);
      }),
    );
    expect(recoverErrors).toHaveLength(failing.length);
  } finally {
    await server.close();
  }
  expect(serveErrors).toEqual([]);
  expect(pooled.checkedOut()).toBe(0);
});

test.each([
  {
    request: "a send",
    id: "raced-send",
    make: (server: HashAgentServer) =>
      submit(server, { ...aliceIn("raced-send"), body: send("second") }),
    answer: { status: 200, body: { clientDeliveryKey: "second" } },
    outcomes: ["completed", "completed"],
  },
  {
    request: "a stop",
    id: "raced-stop",
    make: (server: HashAgentServer) => abort(server, aliceIn("raced-stop")),
    answer: { status: 200, body: { status: "stop-requested" } },
    outcomes: ["aborted"],
  },
])(
  "$request that arrives while its conversation is being recovered shares that open",
  async ({ id, make, answer, outcomes }) => {
    await interruptTurns([id]);
    const pooled = claimingPool();
    pooled.holding.add(keyOf(id));
    const scripted = answering(2, { held: true });
    const server = await startServer(scripted, {
      pool: pooled.pool,
      recover: await recoverUnfinished(),
    });
    try {
      await waitFor(() => pooled.held().length === 1);
      const requested = make(server);
      // The recovery and the request both wait for a writer. A call that has its answer settles before the next turn.
      await waitFor(async () => {
        await setImmediate();
        return (
          [...awaitedWriters.values()].filter((key) => key === keyOf(id))
            .length === 2
        );
      });
      pooled.releaseAll();
      expect(await requested).toMatchObject(answer);
      scripted.unblock();
      const { record } = await settledFrame(
        server,
        aliceIn(id),
        outcomes.length,
      );
      expect(record.settlements.map(({ outcome }) => outcome)).toEqual(
        outcomes,
      );
      expect(pooled.claims).toEqual([keyOf(id)]);
    } finally {
      pooled.releaseAll();
      scripted.unblock();
      await server.close();
    }
    expect(recoverErrors).toEqual([]);
    expect(serveErrors).toEqual([]);
    expect(pooled.checkedOut()).toBe(0);
  },
);

test("a close during recovery waits for the opens under way and starts no other; the next server finishes everything", async () => {
  const ids = Array.from(
    { length: maxRecoveringOpens + 2 },
    (_unused, index) => `closing-${index}`,
  );
  await interruptTurns(ids);
  const pooled = claimingPool();
  for (const id of ids) {
    pooled.holding.add(keyOf(id));
  }
  const underWay = ids.slice(0, maxRecoveringOpens).map((id) => keyOf(id));
  const server = await startServer(answering(ids.length), {
    pool: pooled.pool,
    recover: await recoverUnfinished(),
  });
  const [last = "", ...others] = underWay;
  try {
    await waitFor(() => pooled.held().length === maxRecoveringOpens);
    let closed = false;
    const closing = server.close().then(() => {
      closed = true;
    });
    for (const key of others) {
      pooled.release(key);
    }
    await waitFor(() => pooled.checkedOut() === 1);
    expect(pooled.held()).toEqual([last]);
    expect(closed).toBe(false);
    pooled.release(last);
    await closing;
    expect(pooled.checkedOut()).toBe(0);
    expect(pooled.claims.toSorted()).toEqual(underWay.toSorted());
  } finally {
    pooled.releaseAll();
    await server.close();
  }
  expect(recoverErrors).toEqual([]);
  expect(await unfinished()).toEqual(ids.map((id) => keyOf(id)));

  await withServer(
    async (next) => {
      await Promise.all(ids.map((id) => answeredWith(next, id)));
    },
    { provider: answering(ids.length), recover: await recoverUnfinished() },
  );
  expect(poolIsIdle()).toBe(true);
});

test("work cut off for the fifth time in a row ends failed on the next start, asking the model nothing", async () => {
  await interruptTurns(["cut-off"]);
  const [task] = await unfinishedTasks(keyOf("cut-off"));
  // As a server killed in this phase leaves it, the fifth to be.
  const { rowCount } = await runtimePool().query(
    `UPDATE "${schema}".tasks t SET status = 'running', record = $3 FROM "${schema}".storages s
      WHERE s.storage_id = t.storage_id AND s.storage_key = $1 AND t.id = $2`,
    [
      keyOf("cut-off"),
      task?.id,
      JSON.stringify({
        ...task?.record,
        restarts: 4,
        state: { ...task?.record.state, status: "running" },
      }),
    ],
  );
  expect(rowCount).toBe(1);

  const scripted = answering(1);
  await withServer(
    async (server) => {
      const { record } = await settledFrame(server, aliceIn("cut-off"), 1);
      expect(record.settlements).toMatchObject([{ outcome: "failed" }]);
    },
    { provider: scripted, recover: await recoverUnfinished() },
  );
  expect(scripted.requests).toEqual([]);
  expect(
    await readStored(
      keyOf("cut-off"),
      async (snapshot, rootId) =>
        (await snapshot.doc(LiveDoc, rootId)).runFailure?.reason,
    ),
  ).toBe("restart_limit");
  expect(await unfinished()).toEqual([]);
});
