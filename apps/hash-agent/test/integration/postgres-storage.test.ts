/**
 * What `PostgresStorage` adds to Pi Durable's conformance suite (`postgres-storage-conformance.test.ts`), each against
 * the real schema on a throwaway database, connected as a role granted only row access: storages sharing the tables
 * with the same IDs never see each other's rows; the owner token fences a writer whose key a later open took, also
 * while its commit holds the row; a read-only open creates and claims nothing; an invalid read changes nothing; a scan
 * returns a page of any size; and a commit's batches are received only once durable, a refused batch keeping the ones
 * before it, a database failure rolling back all of them, a lost connection before `COMMIT` retried and an unknown
 * `COMMIT` outcome never retried.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type ConversationId,
  type DocumentId,
  type EntryId,
  ROOT_CONVERSATION_ID,
  type Seq,
  type StorageWrite,
  StorageRequestError,
  type SubmissionId,
  type TaskId,
} from "@earendil-works/pi-durable";
import { commitWrites } from "@earendil-works/pi-durable/testing";
import { describe, expect, test } from "vitest";

import {
  openPostgresStorage,
  PostgresStorageFenced,
  readPostgresSnapshot,
} from "../../src/storage/postgres/postgres-storage.ts";
import { useTestDatabase } from "./postgres-test-database.ts";

import type { JsonValue } from "@earendil-works/chord/json";
import type { Pool, PoolClient } from "pg";

const context = BACKGROUND_CONTEXT;
const schema = "hash_agent";
const root = ROOT_CONVERSATION_ID;
const { ownerClient, newRuntimePool: runtimePool } = useTestDatabase({
  migrate: true,
  owner: true,
});
let keys = 0;

/** Runs every statement of `pool`'s clients through `around`, which may delay, replace or fail it. */
type Around = (
  sql: string,
  run: () => Promise<unknown>,
  client: PoolClient,
) => Promise<unknown>;

/** A runtime pool whose statements go through the `around` it returns a setter for. */
const interceptedPool = () => {
  const pool = runtimePool();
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
        around(String(args[0]), () => query(...args), client);
    }
    return client;
  };
  // `pool.query` checks a client out with a callback.
  (pool as unknown as { connect: unknown }).connect = (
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
  return {
    pool,
    setAround: (next: Around) => {
      around = next;
    },
  };
};

const newKey = () => `storage-test-${keys++}`;

const open = (pool: Pool = runtimePool(), key = newKey()) =>
  openPostgresStorage({ pool, schema, key });

const id = <I>(value: number) => value as I;

const entry = (
  entryId: number,
  data?: unknown,
  conversationId: ConversationId = root,
): StorageWrite => ({
  type: "entry",
  value: {
    id: id<EntryId>(entryId),
    conversationId,
    kind: "message",
    ...(data === undefined ? {} : { data: data as never }),
  },
});

const rootWrite: StorageWrite = { type: "conversation", value: { id: root } };

const task = (taskId: number, kind: string): StorageWrite => ({
  type: "task",
  value: {
    id: id<TaskId<JsonValue>>(taskId),
    conversationId: root,
    kind,
    version: 1,
    input: null,
    state: { status: "pending", checkpoint: null },
    background: false,
    abortRequested: false,
  },
});

const submission = (submissionId: number, requestId: string): StorageWrite => ({
  type: "submission",
  value: {
    id: id<SubmissionId>(submissionId),
    conversationId: root,
    requestId,
    type: "input",
    status: "queued",
  },
});

const sessionDocument = (
  documentId: number,
  value: Record<string, never> | { owner: string },
): StorageWrite => ({
  type: "document.create",
  record: {
    id: id<DocumentId>(documentId),
    kind: "test.doc",
    scope: { kind: "session" },
  },
  content: { kind: "base", version: 1, value },
});

const rewindableRecord = (documentId: number, conversationId: ConversationId) =>
  ({
    id: id<DocumentId>(documentId),
    kind: "test.rewindable",
    scope: { kind: "conversation", conversationId },
    history: "rewindable",
    fork: "asOf",
  }) as const;

const rewindableDocument = (
  documentId: number,
  conversationId: ConversationId,
): StorageWrite => ({
  type: "document.create",
  record: rewindableRecord(documentId, conversationId),
  content: { kind: "base", version: 1, value: { count: 1 } },
});

/**
 * Text far wider than a B-tree entry may be (about 2.7 kB), of random letters, so compression cannot bring it under:
 * Pi Durable sets no length limit on request IDs, document kinds or keys.
 */
const wideText = () =>
  Array.from({ length: 12_000 }, () =>
    String.fromCodePoint(97 + Math.floor(Math.random() * 26)),
  ).join("");

/** Every row a storage holds in every table, so a test can tell that nothing changed. */
const partitionRows = async (storageKey: string) => {
  const client = ownerClient();
  const storage = await client.query<{
    storage_id: string;
    owner_token: string;
    next_id: string;
    next_seq: string;
  }>(
    `SELECT storage_id, owner_token, next_id, next_seq FROM "${schema}".storages WHERE storage_key = $1`,
    [storageKey],
  );
  const storageId = storage.rows[0]?.storage_id;
  const tableNames = [
    "record_ids",
    "conversations",
    "entries",
    "tasks",
    "submissions",
    "documents",
    "document_revisions",
  ] as const;
  const tables: Record<string, unknown[]> = {};
  for (const table of tableNames) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- One pg client runs one query at a time.
    const { rows } = await client.query(
      `SELECT * FROM "${schema}".${table} WHERE storage_id = $1 ORDER BY 2, 3`,
      [storageId ?? null],
    );
    tables[table] = rows;
  }
  return { storage: storage.rows, tables };
};

/** Sessions of the test database waiting on a lock while claiming a storage row. */
const lockWaiters = async () =>
  Number(
    (
      await ownerClient().query<{ count: string }>(
        `SELECT count(*) FROM pg_catalog.pg_stat_activity
          WHERE datname = pg_catalog.current_database() AND wait_event_type = 'Lock'
            AND query LIKE 'INSERT INTO %storages%'`,
      )
    ).rows[0]?.count,
  );

/** Wait, in short and growing steps up to about 10 s, until `check` holds. */
const eventually = async (check: () => Promise<boolean>) => {
  for (const delayMs of [20, 50, 100, 200, 400, 800, 1_600, 3_200, 3_200]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential backoff poll until condition holds.
    if (await check()) {
      return;
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential backoff delay between polls.
    await sleep(delayMs);
  }
  expect(await check()).toBe(true);
};

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

describe("partitions", () => {
  test("storages with the same IDs, request IDs and addresses never see each other's rows", async () => {
    const pool = runtimePool();
    const [first, second] = await Promise.all([open(pool), open(pool)]);
    await Promise.all(
      (
        [
          [first, "first"],
          [second, "second"],
        ] as const
      ).map(([storage, name]) =>
        commitWrites(
          storage,
          [
            rootWrite,
            entry(2, { name }),
            task(3, "test.task"),
            submission(4, "request"),
            sessionDocument(5, { owner: name }),
          ],
          context,
        ),
      ),
    );
    // An ID one storage holds is free in the other.
    await Promise.all([
      commitWrites(first, [entry(6, { only: "first" })], context),
      commitWrites(second, [task(6, "test.task")], context),
    ]);
    await commitWrites(first, [entry(100)], context);
    expect(await second.mintId()).toBe(7);

    await Promise.all(
      (
        [
          [first, "first", second],
          [second, "second", first],
        ] as const
      ).map(async ([storage, name, other]) => {
        const [
          readEntry,
          entriesPage,
          tasksPage,
          submissionsPage,
          byRequest,
          foundDoc,
          docValue,
          docsPage,
          conversationsPage,
        ] = await Promise.all([
          storage.entry(id<EntryId>(2), context),
          storage.scanEntries({ conversationId: root }, 10, undefined, context),
          storage.scanTasks({ kind: "test.task" }, 10, undefined, context),
          storage.scanSubmissions({}, 10, undefined, context),
          storage.submissionByRequest(root, "request", context),
          storage.findDocument(
            { kind: "test.doc", scope: { kind: "session" } },
            "current",
            context,
          ),
          storage.document(id<DocumentId>(5), "current", context),
          storage.scanDocuments(
            { scope: { kind: "session" }, at: "current" },
            10,
            undefined,
            context,
          ),
          storage.scanConversations({}, 10, undefined, context),
        ]);
        expect(readEntry?.entry.data).toEqual({ name });
        expect(entriesPage.items.map((item) => item.id)).toEqual(
          storage === first ? [100, 6, 2] : [2],
        );
        expect(tasksPage.items.map((item) => item.id)).toEqual(
          storage === first ? [3] : [3, 6],
        );
        expect(submissionsPage.items).toHaveLength(1);
        expect(byRequest?.id).toBe(4);
        expect(foundDoc?.id).toBe(5);
        expect(docValue?.value).toEqual({ owner: name });
        expect(docsPage.items).toHaveLength(1);
        expect(conversationsPage.items).toEqual([{ id: root }]);
        expect(other).not.toBe(storage);
      }),
    );
    expect(await first.task(id<TaskId>(6), context)).toBeUndefined();
    expect(await second.entry(id<EntryId>(6), context)).toBeUndefined();
    await Promise.all([first.close(context), second.close(context)]);
  });
});

describe("records", () => {
  test("keep JSON values with escaped NUL and lone surrogates exactly, and indexed identities as plain text", async () => {
    const storage = await open();
    const awkward = {
      text: 'nul \u0000, lone \ud800 and \udfff, pair \ud83d\ude00, quote " and backslash \\',
      "\u0000key": ["\ud800"],
    };
    const kind = "hash-agent.task/ü 😀";
    const requestId = 'delivery "key" \\ 😀';
    await commitWrites(
      storage,
      [rootWrite, entry(2, awkward), task(3, kind), submission(4, requestId)],
      context,
    );
    const read = await storage.entry(id<EntryId>(2), context);
    expect(read?.entry.data).toEqual(awkward);
    expect((read?.entry.data as { text?: string } | undefined)?.text).toBe(
      awkward.text,
    );
    expect((await storage.task(id<TaskId>(3), context))?.kind).toBe(kind);
    expect(
      (await storage.scanTasks({ kind }, 10, undefined, context)).items.map(
        (item) => item.id,
      ),
    ).toEqual([3]);
    expect(
      (await storage.submissionByRequest(root, requestId, context))?.id,
    ).toBe(4);

    // A record is JSON text holding escapes; an identity is the string itself, not a JSON encoding of it.
    const rows = await ownerClient().query<{
      record: string;
      kind: string;
      request_id: string;
    }>(
      `SELECT entries.record, tasks.kind, submissions.request_id
         FROM "${schema}".storages
         JOIN "${schema}".entries ON entries.storage_id = storages.storage_id
         JOIN "${schema}".tasks ON tasks.storage_id = storages.storage_id
         JOIN "${schema}".submissions ON submissions.storage_id = storages.storage_id
        WHERE storages.storage_key = $1`,
      [storage.key],
    );
    expect(rows.rows[0]?.record).toContain("\\u0000");
    expect(rows.rows[0]?.record).toContain("\\ud800");
    expect(rows.rows[0]?.kind).toBe(kind);
    expect(rows.rows[0]?.request_id).toBe(requestId);
    await storage.close(context);
  });
});

describe("ownership", () => {
  test("a later open fences the earlier writer, which then cannot write or mint", async () => {
    const pool = runtimePool();
    const key = newKey();
    const stale = await open(pool, key);
    await commitWrites(stale, [rootWrite], context);
    const staleId = await stale.mintId();

    const current = await open(pool, key);
    // Until a commit finds the fence, a mint is only a local candidate; it can never be stored.
    const candidate = await stale.mintId();
    expect(candidate).toBe(staleId + 1);
    const before = await partitionRows(key);
    const received: number[] = [];
    const fenced = await failure(
      stale.commit(
        [[entry(staleId), entry(candidate)]],
        (index) => received.push(index),
        context,
      ),
    );
    expect(fenced).toBeInstanceOf(PostgresStorageFenced);
    expect(fenced).toMatchObject({ storageKey: key });
    expect(received).toEqual([]);
    expect(await partitionRows(key)).toEqual(before);
    await expect(stale.mintId()).rejects.toBeInstanceOf(PostgresStorageFenced);
    await expect(
      commitWrites(stale, [entry(50)], context),
    ).rejects.toBeInstanceOf(PostgresStorageFenced);

    // The new owner continues from what was stored, and writes.
    const currentId = await current.mintId();
    await commitWrites(current, [entry(currentId)], context);
    expect(
      (await current.entry(id<EntryId>(currentId), context))?.entry.id,
    ).toBe(currentId);
    await Promise.all([stale.close(context), current.close(context)]);
  });

  test("an open waits on the row a commit holds, which is durable before the claim even when its reply comes later", async () => {
    const { pool, setAround } = interceptedPool();
    const key = newKey();
    const stale = await open(pool, key);
    await commitWrites(stale, [rootWrite], context);
    const before = (await partitionRows(key)).storage[0];
    expect(before).toBeDefined();

    const commitReached = deferred();
    const sendCommit = deferred();
    const commitReplied = deferred();
    const deliverReply = deferred();
    setAround(async (sql, run) => {
      if (sql !== "COMMIT") {
        return run();
      }
      // The transaction holds the storage row's lock until its `COMMIT` reaches the server.
      commitReached.resolve();
      await sendCommit.promise;
      const result = await run();
      // The server committed; its reply reaches the storage only later.
      commitReplied.resolve();
      await deliverReply.promise;
      return result;
    });
    const received: number[] = [];
    const committing = stale.commit(
      [[entry(2, "racing")]],
      (index) => received.push(index),
      context,
    );
    await commitReached.promise;

    const opening = open(runtimePool(), key);
    // The claim waits on the row lock in the database, and has changed nothing.
    await eventually(async () => (await lockWaiters()) === 1);
    expect((await partitionRows(key)).storage[0]).toEqual(before);

    sendCommit.resolve();
    await commitReplied.promise;
    // The open completes while the earlier commit's reply is still withheld.
    const current = await opening;
    expect(received).toEqual([]);
    // One row version holds both: the claim was applied on top of the committed commit's sequence.
    const afterClaim = (await partitionRows(key)).storage[0];
    expect(afterClaim).toMatchObject({
      next_seq: String(Number(before?.next_seq) + 1),
    });
    expect(afterClaim?.owner_token).not.toBe(before?.owner_token);
    expect((await current.entry(id<EntryId>(2), context))?.entry.data).toBe(
      "racing",
    );

    deliverReply.resolve();
    expect(await committing).toEqual({ kind: "stored", stored: 1 });
    expect(received).toEqual([0]);
    setAround((_sql, run) => run());
    await expect(
      commitWrites(stale, [entry(3)], context),
    ).rejects.toBeInstanceOf(PostgresStorageFenced);
    await Promise.all([stale.close(context), current.close(context)]);
  });

  test("records whose JSON text holds an escaped NUL or lone surrogate are filtered, ordered and read by their derived columns, never decoded by PostgreSQL", async () => {
    const pool = runtimePool();
    const key = newKey();
    const writer = await open(pool, key);
    // `JSON.stringify` writes these as `\u0000` and `\udc00`: `IS JSON` accepts them, PostgreSQL's `json` operators
    // refuse them (22P05, 22P02).
    const odd = "a\u0000b\udc00c";
    const toolResult = (
      entryId: number,
      taskId: number,
      details: JsonValue | undefined,
    ): StorageWrite => ({
      type: "entry",
      value: {
        id: id<EntryId>(entryId),
        conversationId: root,
        kind: "pi.tool-result",
        byTaskId: id<TaskId>(taskId),
        data: { diagnostics: [{ code: "blocked", message: odd }] },
        model: [
          {
            role: "toolResult",
            toolCallId: `call-${odd}`,
            toolName: "activate_skill",
            content: [{ type: "text", text: odd }],
            ...(details === undefined ? {} : { details }),
            isError: true,
            timestamp: 0,
          },
        ],
      },
    });
    const done = (
      submissionId: number,
      extra: {
        readonly requestId: string;
        readonly trace?: { traceparent: string };
      },
    ): StorageWrite => ({
      type: "submission",
      value: {
        id: id<SubmissionId>(submissionId),
        conversationId: root,
        type: "input",
        status: "done",
        entry: id<EntryId>(2),
        answer: id<EntryId>(9),
        ...extra,
      },
    });
    await commitWrites(
      writer,
      [
        rootWrite,
        entry(2, { text: odd }),
        task(4, "pi.tool"),
        toolResult(5, 4, { name: odd }),
        toolResult(6, 3, undefined),
        task(7, "pi.tool"),
        toolResult(8, 7, { name: "plain" }),
        entry(9, odd),
        done(10, { requestId: `request-\udc00` }),
        done(11, { requestId: "request-11", trace: { traceparent: odd } }),
        {
          type: "submission",
          value: {
            id: id<SubmissionId>(13),
            conversationId: root,
            requestId: "request-13",
            type: "input",
            status: "done",
            entry: id<EntryId>(2),
            answer: id<EntryId>(31),
          },
        },
        submission(14, "request-14"),
      ],
      context,
    );

    // The owned read finds the submissions sharing an answer by its derived `answer_id`, handles queued/absent, and fences stale writers.
    const answered = await writer.ownedSubmissionByRequest(
      root,
      "request-11",
      context,
    );
    expect(answered?.submission).toMatchObject({
      id: 11,
      status: "done",
      trace: { traceparent: odd },
    });
    expect(
      answered?.sharingAnswer.map(({ id: answeredId }) => answeredId),
    ).toEqual([10, 11]);
    expect(
      await writer.ownedSubmissionByRequest(root, "request-14", context),
    ).toMatchObject({
      submission: { id: 14, status: "queued" },
      sharingAnswer: [],
    });
    expect(
      await writer.ownedSubmissionByRequest(root, "request-absent", context),
    ).toBeUndefined();

    const read = await readPostgresSnapshot(
      { pool, schema, key },
      async (snapshot) => {
        const entries = await snapshot.entries([
          id<EntryId>(2),
          id<EntryId>(5),
          id<EntryId>(9),
        ]);
        const results = await snapshot.ledgerEntries(root, ["pi.tool-result"]);
        const tasks = await snapshot.tasks([id<TaskId>(4), id<TaskId>(7)]);
        return {
          entries: [...entries.values()],
          results: results.map(({ entry: found }) => found),
          taskIds: [...tasks.keys()].toSorted((left, right) => left - right),
          sharing: await snapshot.doneSubmissionsAnswering(root, [
            id<EntryId>(9),
          ]),
        };
      },
    );
    expect(read.kind).toBe("present");
    const value = read.kind === "present" ? read.value : undefined;
    expect(
      value?.entries
        .toSorted((left, right) => left.id - right.id)
        .map(({ id: entryId, kind, data }) => ({ id: entryId, kind, data })),
    ).toEqual([
      { id: 2, kind: "message", data: { text: odd } },
      {
        id: 5,
        kind: "pi.tool-result",
        data: { diagnostics: [{ code: "blocked", message: odd }] },
      },
      { id: 9, kind: "message", data: odd },
    ]);
    expect(value?.results.map(({ id: entryId }) => entryId)).toEqual([5, 6, 8]);
    expect(value?.taskIds).toEqual([4, 7]);
    expect(value?.sharing.map(({ id: sharingId }) => sharingId)).toEqual([
      10, 11,
    ]);

    const current = await open(pool, key);
    const before = await partitionRows(key);
    await expect(
      writer.ownedSubmissionByRequest(root, "request-11", context),
    ).rejects.toBeInstanceOf(PostgresStorageFenced);
    await expect(writer.mintId()).rejects.toBeInstanceOf(PostgresStorageFenced);
    await expect(
      commitWrites(writer, [entry(40)], context),
    ).rejects.toBeInstanceOf(PostgresStorageFenced);
    expect(await partitionRows(key)).toEqual(before);
    await Promise.all([writer.close(context), current.close(context)]);
  });

  test("only a model-issued Pi tool task with a valid entry ID derives an assistant reference: any other task's input stays opaque and is stored as it is", async () => {
    const pool = runtimePool();
    const key = newKey();
    const writer = await open(pool, key);
    const taskWith = (taskId: number, kind: string, input: JsonValue) => {
      const write = task(taskId, kind);
      return write.type === "task"
        ? { ...write, value: { ...write.value, input } }
        : write;
    };
    const writes: StorageWrite[] = [
      rootWrite,
      // A custom task whose input happens to look like a tool task's.
      taskWith(2, "custom", { kind: "model", assistant: 1.5 }),
      taskWith(3, "custom", { kind: "model", assistant: 2 ** 70 }),
      taskWith(4, "custom", { kind: "model", assistant: 7 }),
      // Pi tool tasks: only a positive safe integer names an entry.
      taskWith(5, "pi.tool", { kind: "model", assistant: 1.5 }),
      taskWith(6, "pi.tool", { kind: "model", assistant: 2 ** 70 }),
      taskWith(7, "pi.tool", { kind: "model", assistant: -3 }),
      taskWith(8, "pi.tool", { kind: "model", assistant: 9, callId: "c" }),
    ];
    await commitWrites(writer, writes, context);
    const { rows } = await ownerClient().query<{
      id: string;
      assistant_id: string | null;
      record: string;
    }>(
      `SELECT t.id, t.assistant_id, t.record FROM "${schema}".tasks t JOIN "${schema}".storages USING (storage_id)
        WHERE storage_key = $1 ORDER BY t.id`,
      [key],
    );
    expect(
      rows.map(({ id: taskId, assistant_id }) => [taskId, assistant_id]),
    ).toEqual([
      ["2", null],
      ["3", null],
      ["4", null],
      ["5", null],
      ["6", null],
      ["7", null],
      ["8", "9"],
    ]);
    for (const [index, row] of rows.entries()) {
      const write = writes[index + 1];
      expect(JSON.parse(row.record)).toMatchObject({
        input: write?.type === "task" ? write.value.input : undefined,
      });
    }
    await writer.close(context);
  });
});

describe("reads", () => {
  test("an invalid request rejects StorageRequestError, changes nothing and leaves the storage usable", async () => {
    const storage = await open();
    const latest: StorageWrite = {
      type: "document.create",
      record: {
        id: id<DocumentId>(3),
        kind: "test.latest",
        scope: { kind: "conversation", conversationId: root },
        history: "latest",
        fork: "current",
      },
      content: { kind: "base", version: 1, value: {} },
    };
    const seq = await commitWrites(
      storage,
      [rootWrite, entry(2), latest],
      context,
    );
    const before = await partitionRows(storage.key);
    const invalid = [
      () => storage.entry(id<ConversationId>(999), id<EntryId>(2), context),
      () =>
        storage.findLatestHeadMarker(
          id<ConversationId>(999),
          undefined,
          context,
        ),
      () =>
        storage.scanEntries(
          { conversationId: id<ConversationId>(999) },
          10,
          undefined,
          context,
        ),
      () =>
        storage.scanEntries(
          { conversationId: root },
          10,
          { after: "two" },
          context,
        ),
      () =>
        storage.scanTasks(
          { order: "ascending" },
          10,
          { after: 1, order: "descending" },
          context,
        ),
      () =>
        storage.scanSubmissions(
          { order: "sideways" as never },
          10,
          undefined,
          context,
        ),
      () =>
        storage.scanDocuments(
          { scope: { kind: "session" }, at: "current" },
          10,
          { after: 1.5 },
          context,
        ),
      () => storage.document(id<DocumentId>(3), seq, context),
    ];
    const invalidResults = await Promise.all(
      invalid.map(
        async (read, index) => [index, await failure(read())] as const,
      ),
    );
    for (const [index, error] of invalidResults) {
      expect([index, error]).toEqual([index, expect.any(StorageRequestError)]);
    }
    expect(await partitionRows(storage.key)).toEqual(before);
    await commitWrites(storage, [entry(4)], context);
    expect((await storage.entry(id<EntryId>(4), context))?.entry.id).toBe(4);
    await storage.close(context);
  });

  test("a page of over 150,000 entries across a fork, in either order, keeps ID order, inclusive bounds and its cursor", async () => {
    const storage = await open();
    const fork = id<ConversationId>(200_001);
    // The fork point, the fork and a parent entry after the fork point, which the fork does not inherit.
    const seq = await commitWrites(
      storage,
      [
        rootWrite,
        entry(200_000),
        {
          type: "conversation",
          value: {
            id: fork,
            parent: { conversationId: root, at: id<EntryId>(200_000) },
          },
        },
        entry(400_000),
      ],
      context,
    );
    // Ten parent entries before the fork point and 150,000 of the fork's own, which one statement of the scan returns
    // together, inserted directly as two statements rather than committed one by one.
    const storageId = (
      await ownerClient().query<{ storage_id: string }>(
        `SELECT storage_id FROM "${schema}".storages WHERE storage_key = $1`,
        [storage.key],
      )
    ).rows[0]?.storage_id;
    expect(storageId).toBeDefined();
    const insertGenerated = (
      conversationId: ConversationId,
      first: number,
      last: number,
    ) =>
      ownerClient().query(
        `WITH generated AS (SELECT generate_series($2::bigint, $3::bigint) AS id),
          claimed AS (INSERT INTO "${schema}".record_ids (storage_id, id, record_type)
            SELECT $1, id, 'entry' FROM generated)
        INSERT INTO "${schema}".entries (storage_id, id, conversation_id, head, commit_seq, record, kind)
          SELECT $1, id, $4, NULL, $5,
            json_build_object('id', id, 'conversationId', $4::bigint, 'kind', 'message')::text, 'message'
          FROM generated`,
        [storageId, first, last, conversationId, seq],
      );
    await insertGenerated(root, 2, 11);
    await insertGenerated(fork, 200_002, 350_001);
    const visible = 150_011;

    await Promise.all(
      (
        [
          ["ascending", 2, 350_001],
          ["descending", 350_001, 2],
        ] as const
      ).map(async ([order, firstId, lastId]) => {
        const ids = (items: readonly { id: number }[]) => {
          let ordered = true;
          for (let index = 1; index < items.length; index++) {
            const step =
              (items[index]?.id ?? NaN) - (items[index - 1]?.id ?? NaN);
            ordered &&= order === "ascending" ? step > 0 : step < 0;
          }
          return {
            ordered,
            count: items.length,
            first: items[0]?.id,
            last: items.at(-1)?.id,
          };
        };

        const [bounded, head] = await Promise.all([
          storage.scanEntries(
            {
              conversationId: fork,
              order,
              minEntryId: id<EntryId>(2),
              maxEntryId: id<EntryId>(350_001),
            },
            visible,
            undefined,
            context,
          ),
          storage.scanEntries(
            { conversationId: fork, order },
            visible - 1,
            undefined,
            context,
          ),
        ]);
        expect(ids(bounded.items)).toEqual({
          ordered: true,
          count: visible,
          first: firstId,
          last: lastId,
        });
        expect(bounded.next).toBeUndefined();
        expect(bounded.items.some((item) => item.id === 200_000)).toBe(true);
        expect(bounded.items.some((item) => item.id === 400_000)).toBe(false);

        expect(ids(head.items)).toEqual({
          ordered: true,
          count: visible - 1,
          first: firstId,
          last: order === "ascending" ? 350_000 : 3,
        });
        expect(head.next).toEqual({ after: head.items.at(-1)?.id, order });
        const tail = await storage.scanEntries(
          { conversationId: fork, order },
          visible,
          head.next,
          context,
        );
        expect(tail.items.map((item) => item.id)).toEqual([lastId]);
        expect(tail.next).toBeUndefined();
      }),
    );
    await storage.close(context);
  });
});

describe("commits", () => {
  test("receive each durable batch once, in order, after COMMIT; a refused batch keeps the ones before it", async () => {
    const { pool, setAround } = interceptedPool();
    const storage = await open(pool);
    await commitWrites(storage, [rootWrite], context);
    let committed = false;
    setAround(async (sql, run) => {
      const result = await run();
      if (sql === "COMMIT") {
        committed = true;
      }
      return result;
    });
    const received: {
      index: number;
      seq: Seq;
      visible: boolean;
      committed: boolean;
    }[] = [];
    const visibility: Promise<void>[] = [];
    const result = await storage.commit(
      [[entry(2)], [entry(3)], [rootWrite], [entry(4)]],
      (index, seq) => {
        const receipt = { index, seq, visible: false, committed };
        received.push(receipt);
        visibility.push(
          (async () => {
            const entryId = id<EntryId>(index + 2);
            const seen = await readPostgresSnapshot(
              { pool: runtimePool(), schema, key: storage.key },
              async (snapshot) =>
                (await snapshot.entries([entryId])).has(entryId),
            );
            receipt.visible = seen.kind === "present" && seen.value;
          })(),
        );
      },
      context,
    );
    await Promise.all(visibility);
    expect(result).toMatchObject({ kind: "refused", stored: 2 });
    expect(String((result as { refused: unknown }).refused)).toContain(
      `ID ${root} already belongs to conversation`,
    );
    expect(received.map(({ index }) => index)).toEqual([0, 1]);
    expect(
      received.every((receipt) => receipt.committed && receipt.visible),
    ).toBe(true);
    expect(received[1]!.seq).toBeGreaterThan(received[0]!.seq);
    expect(await storage.entry(id<EntryId>(4), context)).toBeUndefined();
    await storage.close(context);
  });

  test("a database failure rolls every batch back and receives nothing", async () => {
    const { pool, setAround } = interceptedPool();
    const storage = await open(pool);
    await commitWrites(storage, [rootWrite], context);
    const before = await partitionRows(storage.key);
    let entryInserts = 0;
    setAround((sql, run, client) =>
      sql.includes(".entries (") && ++entryInserts === 2
        ? // A real error of the database, in the transaction, on the second batch's write.
          client.query("SELECT 1 / 0")
        : run(),
    );
    const received: number[] = [];
    const failed = await failure(
      storage.commit(
        [[entry(2)], [entry(3)]],
        (index) => received.push(index),
        context,
      ),
    );
    setAround((_sql, run) => run());
    expect(failed).toMatchObject({ code: "22012" });
    expect(received).toEqual([]);
    expect(await partitionRows(storage.key)).toEqual(before);
    await commitWrites(storage, [entry(2)], context);
    await storage.close(context);
  });

  test("a connection lost before COMMIT is retried; the batches are stored and received once", async () => {
    const { pool, setAround } = interceptedPool();
    const storage = await open(pool);
    await commitWrites(storage, [rootWrite], context);
    let terminated = 0;
    setAround(async (sql, run, client) => {
      if (sql.includes(".entries (") && terminated === 0) {
        terminated++;
        await ownerClient().query(
          "SELECT pg_catalog.pg_terminate_backend($1)",
          [(client as unknown as { processID: number }).processID],
        );
      }
      return run();
    });
    const received: number[] = [];
    const result = await storage.commit(
      [[entry(2)], [entry(3)]],
      (index) => received.push(index),
      context,
    );
    setAround((_sql, run) => run());
    expect(terminated).toBe(1);
    expect(result).toEqual({ kind: "stored", stored: 2 });
    expect(received).toEqual([0, 1]);
    const { tables } = await partitionRows(storage.key);
    expect(tables.entries).toHaveLength(2);
    await storage.close(context);
  });

  test("a COMMIT whose reply is lost rejects, receives nothing and is not sent again", async () => {
    const { pool, setAround } = interceptedPool();
    const storage = await open(pool);
    await commitWrites(storage, [rootWrite], context);
    let commits = 0;
    setAround(async (sql, run) => {
      const result = await run();
      if (sql === "COMMIT") {
        commits++;
        // The server committed; the reply never arrives.
        throw Object.assign(new Error("read ECONNRESET"), {
          code: "ECONNRESET",
        });
      }
      return result;
    });
    const received: number[] = [];
    const failed = await failure(
      storage.commit([[entry(2)]], (index) => received.push(index), context),
    );
    setAround((_sql, run) => run());
    expect(failed).toMatchObject({ code: "ECONNRESET" });
    expect(commits).toBe(1);
    expect(received).toEqual([]);
    // The outcome was unknown to the caller; it did commit, which a reopened Session reads.
    expect((await storage.entry(id<EntryId>(2), context))?.entry.id).toBe(2);
    await storage.close(context);
  });

  test("close leaves the caller's pool open", async () => {
    const pool = runtimePool();
    const storage = await open(pool);
    await storage.close(context);
    await expect(storage.conversation(root, context)).rejects.toThrow("closed");
    expect((await pool.query("SELECT 1 AS one")).rows).toEqual([{ one: 1 }]);
  });
});

describe("commit bookkeeping", () => {
  test("a serialization failure while reading a copy's source is retried as the database's failure, not refused", async () => {
    const { pool, setAround } = interceptedPool();
    const storage = await open(pool);
    const source = rewindableDocument(3, root);
    const seq = await commitWrites(
      storage,
      [rootWrite, entry(2), source],
      context,
    );
    let failed = 0;
    setAround((sql, run) => {
      if (sql.includes("kind = 'base'") && failed === 0) {
        failed++;
        return Promise.reject(
          Object.assign(new Error("could not serialize access"), {
            code: "40001",
          }),
        );
      }
      return run();
    });
    const received: number[] = [];
    const result = await storage.commit(
      [
        [
          {
            type: "conversation",
            value: {
              id: id<ConversationId>(4),
              parent: { conversationId: root, at: id<EntryId>(2) },
            },
          },
          {
            type: "document.copy",
            record: rewindableRecord(5, id<ConversationId>(4)),
            source: { id: id<DocumentId>(3), at: seq },
          },
        ],
      ],
      (index) => received.push(index),
      context,
    );
    setAround((_sql, run) => run());
    expect(failed).toBe(1);
    expect(result).toEqual({ kind: "stored", stored: 1 });
    expect(received).toEqual([0]);
    expect(
      (await storage.document(id<DocumentId>(5), "current", context))?.value,
    ).toEqual({ count: 1 });
    await storage.close(context);
  });

  test("a mint never returns an ID a commit stored, also from its receipt and after an unknown outcome", async () => {
    const { pool, setAround } = interceptedPool();
    const storage = await open(pool);
    await commitWrites(storage, [rootWrite], context);
    let minted: Promise<number> | undefined;
    await storage.commit(
      [[entry(100)]],
      () => {
        minted = storage.mintId();
      },
      context,
    );
    expect(await minted).toBe(101);

    setAround(async (sql, run) => {
      const result = await run();
      if (sql === "COMMIT") {
        throw Object.assign(new Error("read ECONNRESET"), {
          code: "ECONNRESET",
        });
      }
      return result;
    });
    await expect(
      storage.commit([[entry(200)]], () => {}, context),
    ).rejects.toMatchObject({ code: "ECONNRESET" });
    setAround((_sql, run) => run());
    expect(await storage.mintId()).toBe(201);
    await storage.close(context);
  });

  test("a descending scan without a cursor starts at the largest ID", async () => {
    const storage = await open();
    const last = Number.MAX_SAFE_INTEGER;
    await commitWrites(
      storage,
      [rootWrite, task(2, "test.task"), task(last, "test.task")],
      context,
    );
    expect(
      (
        await storage.scanTasks({ order: "descending" }, 1, undefined, context)
      ).items.map((item) => item.id),
    ).toEqual([last]);
    expect(
      (
        await storage.scanTasks({ order: "descending" }, 5, undefined, context)
      ).items.map((item) => item.id),
    ).toEqual([last, 2]);
    await storage.close(context);
  });
});

describe("identities and versions", () => {
  test("wide request IDs, document kinds and keys are stored and found exactly", async () => {
    const storage = await open();
    const requestId = wideText();
    const kind = wideText();
    const key = wideText();
    const nearKey = `${key.slice(0, -1)}${key.endsWith("a") ? "b" : "a"}`;
    const family = (documentId: number, documentKey: string): StorageWrite => ({
      type: "document.create",
      record: {
        id: id<DocumentId>(documentId),
        kind,
        key: documentKey,
        scope: { kind: "session" },
      },
      content: { kind: "base", version: 1, value: { key: documentKey.length } },
    });
    await commitWrites(
      storage,
      [
        rootWrite,
        task(2, kind),
        submission(3, requestId),
        family(4, key),
        family(5, nearKey),
      ],
      context,
    );
    expect(
      (await storage.submissionByRequest(root, requestId, context))?.id,
    ).toBe(3);
    expect(
      await storage.submissionByRequest(root, `${requestId}x`, context),
    ).toBeUndefined();
    expect(
      (await storage.scanTasks({ kind }, 10, undefined, context)).items.map(
        (item) => item.id,
      ),
    ).toEqual([2]);
    const foundDocuments = await Promise.all(
      (
        [
          [key, 4],
          [nearKey, 5],
        ] as const
      ).map(async ([documentKey, documentId]) => ({
        documentId,
        found: (
          await storage.findDocument(
            { kind, key: documentKey, scope: { kind: "session" } },
            "current",
            context,
          )
        )?.id,
      })),
    );
    for (const { documentId, found } of foundDocuments) {
      expect(found).toBe(documentId);
    }
    // A second current incarnation of the same wide address is refused.
    await expect(
      commitWrites(storage, [family(6, key)], context),
    ).rejects.toThrow("already has a current incarnation");
    await storage.close(context);
  });

  test("a document version beyond 32 bits is stored, changed and read as a number", async () => {
    const storage = await open();
    const version = 2 ** 31 + 5;
    const create: StorageWrite = {
      type: "document.create",
      record: {
        id: id<DocumentId>(2),
        kind: "test.doc",
        scope: { kind: "session" },
      },
      content: { kind: "base", version, value: { count: 1 } },
    };
    await commitWrites(storage, [rootWrite, create], context);
    await commitWrites(
      storage,
      [
        {
          type: "document.change",
          id: id<DocumentId>(2),
          content: { kind: "delta", version, ops: [["s", ["count"], 2]] },
        },
      ],
      context,
    );
    expect(
      await storage.document(id<DocumentId>(2), "current", context),
    ).toMatchObject({ version, value: { count: 2 }, deltasSinceBase: 1 });
    await expect(
      commitWrites(
        storage,
        [
          {
            type: "document.change",
            id: id<DocumentId>(2),
            content: { kind: "delta", version: version + 1, ops: [] },
          },
        ],
        context,
      ),
    ).rejects.toThrow("version transition requires a base");
    await storage.close(context);
  });
});
